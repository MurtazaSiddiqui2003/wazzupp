const express = require('express');
const { v2: cloudinary } = require('cloudinary');
const multer = require('multer');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
require('../models/Message'); // Register Message before populating latestMessage.
const Message = require('../models/Message');
const User = require('../models/User');
const protect = require('../middleware/auth');

const router = express.Router();


const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    callback(allowed.includes(file.mimetype) ? null : new Error('Choose a JPG, PNG, WEBP, or GIF image.'), allowed.includes(file.mimetype));
  },
});

cloudinary.config({
  cloud_name: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
  api_key: (process.env.CLOUDINARY_API_KEY || '').trim(),
  api_secret: (process.env.CLOUDINARY_API_SECRET || '').trim(),
  secure: true,
});

// Upload an image only after verifying that the signed-in user belongs to the chat.
router.post('/:conversationId/images', protect, (req, res, next) => {
  imageUpload.single('file')(req, res, (error) => {
    if (error) return res.status(400).json({ success: false, message: error.message || 'Invalid image file.' });
    next();
  });
}, async (req, res) => {
  try {
    const { conversationId } = req.params;
    if (!mongoose.isValidObjectId(conversationId)) {
      return res.status(400).json({ success: false, message: 'Invalid conversation.' });
    }
    if (!req.file) return res.status(400).json({ success: false, message: 'Choose an image to send.' });
    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
      return res.status(503).json({ success: false, message: 'Image uploads are not configured yet.' });
    }

    const conversation = await Conversation.findOne({ _id: conversationId, members: req.user._id });
    if (!conversation) return res.status(404).json({ success: false, message: 'Conversation not found.' });

    const uploaded = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream({
        folder: `wazzupp/messages/${conversationId}`,
        resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
      }, (error, result) => error ? reject(error) : resolve(result));
      stream.end(req.file.buffer);
    });

    const caption = String(req.body.caption || '').trim().slice(0, 5000);
    const message = await Message.create({
      conversation: conversation._id,
      sender: req.user._id,
      content: caption,
      attachments: [{
        mediaType: 'image',
        url: uploaded.secure_url,
        publicId: uploaded.public_id,
        width: uploaded.width,
        height: uploaded.height,
        format: uploaded.format,
        bytes: uploaded.bytes,
      }],
      readBy: [{ user: req.user._id }],
    });

    conversation.latestMessage = message._id;
    conversation.updatedAt = new Date();
    for (const memberId of conversation.members) {
      if (memberId.toString() === req.user._id.toString()) continue;
      const unread = conversation.unreadCounts.find((entry) => entry.user.toString() === memberId.toString());
      if (unread) unread.count += 1;
      else conversation.unreadCounts.push({ user: memberId, count: 1 });
    }
    await conversation.save();

    const populatedMessage = await Message.findById(message._id)
      .populate('sender', 'username displayName avatar')
      .lean();
    const io = req.app.get('io');
    if (io) {
      io.to(`conversation:${conversationId}`).emit('message:new', populatedMessage);
      for (const memberId of conversation.members) {
        io.to(`user:${memberId.toString()}`).emit('notification:new', { conversationId, message: populatedMessage });
      }
    }
    return res.status(201).json({ success: true, message: populatedMessage });
  } catch (error) {
    console.error('Send image message error:', error);
    return res.status(500).json({ success: false, message: error?.error?.message || 'Unable to send this image right now.' });
  }
});

// List the signed-in user's conversations, newest activity first.
router.get('/', protect, async (req, res) => {
  try {
    const conversations = await Conversation.find({ members: req.user._id })
      .sort({ updatedAt: -1 })
      .populate('members', 'username displayName avatar status isOnline lastSeen')
      .populate({
        path: 'latestMessage',
        populate: { path: 'sender', select: 'username displayName avatar' },
      })
      .lean();

    const visibleConversations = conversations.map((conversation) => ({
      ...conversation,
      unreadCount: conversation.unreadCounts?.find((entry) => entry.user.toString() === req.user._id.toString())?.count || 0,
      otherMember: conversation.members.find(
        (member) => member._id.toString() !== req.user._id.toString()
      ) || null,
    }));

    return res.json({ success: true, conversations: visibleConversations });
  } catch (error) {
    console.error('List conversations error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load your chats right now.' });
  }
});

// Open or create a private one-to-one conversation.
router.post('/private/:userId', protect, async (req, res) => {
  try {
    const { userId } = req.params;
    if (!mongoose.isValidObjectId(userId) || userId === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: 'Choose a valid person to chat with.' });
    }

    const otherUser = await User.findById(userId).select('_id');
    if (!otherUser) {
      return res.status(404).json({ success: false, message: 'That account could not be found.' });
    }

    const members = [req.user._id, otherUser._id];
    let conversation = await Conversation.findOne({
      isGroup: false,
      members: { $all: members, $size: 2 },
    });

    if (!conversation) {
      conversation = await Conversation.create({ members, isGroup: false });
    }

    conversation = await Conversation.findById(conversation._id)
      .populate('members', 'username displayName avatar status isOnline lastSeen')
      .populate('latestMessage');

    return res.json({ success: true, conversation });
  } catch (error) {
    console.error('Open private conversation error:', error);
    return res.status(500).json({ success: false, message: 'Unable to open this conversation right now.' });
  }
});

// Mark incoming messages as read for the current member.
router.patch('/:conversationId/read', protect, async (req, res) => {
  try {
    const { conversationId } = req.params;
    if (!mongoose.isValidObjectId(conversationId)) return res.status(400).json({ success: false, message: 'Invalid conversation.' });
    const conversation = await Conversation.findOne({ _id: conversationId, members: req.user._id });
    if (!conversation) return res.status(404).json({ success: false, message: 'Conversation not found.' });

    const result = await Message.updateMany(
      { conversation: conversationId, sender: { $ne: req.user._id }, 'readBy.user': { $ne: req.user._id } },
      { $addToSet: { readBy: { user: req.user._id, readAt: new Date() } } }
    );
    const entry = conversation.unreadCounts.find((item) => item.user.toString() === req.user._id.toString());
    if (entry) entry.count = 0;
    else conversation.unreadCounts.push({ user: req.user._id, count: 0 });
    await conversation.save();

    const io = req.app.get('io');
    if (io) io.to(`conversation:${conversationId}`).emit('conversation:read', { conversationId, userId: req.user._id.toString() });
    return res.json({ success: true, modifiedCount: result.modifiedCount });
  } catch (error) {
    console.error('Mark messages read error:', error);
    return res.status(500).json({ success: false, message: 'Unable to mark messages as read.' });
  }
});

// Load the latest 50 messages. Only conversation members may read them.
router.get('/:conversationId/messages', protect, async (req, res) => {
  try {
    const { conversationId } = req.params;
    if (!mongoose.isValidObjectId(conversationId)) {
      return res.status(400).json({ success: false, message: 'Invalid conversation.' });
    }

    const conversation = await Conversation.findOne({
      _id: conversationId,
      members: req.user._id,
    }).select('_id');

    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found.' });
    }

    const messages = await Message.find({ conversation: conversationId })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('sender', 'username displayName avatar')
      .lean();

    return res.json({ success: true, messages: messages.reverse() });
  } catch (error) {
    console.error('Load messages error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load messages right now.' });
  }
});

// Save a message, then deliver it to every connected member in real time.
router.post('/:conversationId/messages', protect, async (req, res) => {
  try {
    const { conversationId } = req.params;
    const content = String(req.body.content || '').trim();

    if (!mongoose.isValidObjectId(conversationId)) {
      return res.status(400).json({ success: false, message: 'Invalid conversation.' });
    }
    if (!content || content.length > 5000) {
      return res.status(400).json({ success: false, message: 'Messages must be between 1 and 5000 characters.' });
    }

    const conversation = await Conversation.findOne({
      _id: conversationId,
      members: req.user._id,
    });

    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Conversation not found.' });
    }

    const message = await Message.create({
      conversation: conversation._id,
      sender: req.user._id,
      content,
      readBy: [{ user: req.user._id }],
    });

    conversation.latestMessage = message._id;
    conversation.updatedAt = new Date();
    for (const memberId of conversation.members) {
      if (memberId.toString() === req.user._id.toString()) continue;
      const unread = conversation.unreadCounts.find((entry) => entry.user.toString() === memberId.toString());
      if (unread) unread.count += 1;
      else conversation.unreadCounts.push({ user: memberId, count: 1 });
    }
    await conversation.save();

    const populatedMessage = await Message.findById(message._id)
      .populate('sender', 'username displayName avatar')
      .lean();

    const io = req.app.get('io');
    if (io) {
      io.to(`conversation:${conversationId}`).emit('message:new', populatedMessage);
      for (const memberId of conversation.members) io.to(`user:${memberId.toString()}`).emit('notification:new', { conversationId, message: populatedMessage });
    }

    return res.status(201).json({ success: true, message: populatedMessage });
  } catch (error) {
    console.error('Send message error:', error);
    return res.status(500).json({ success: false, message: 'Unable to send this message right now.' });
  }
});

module.exports = router;
