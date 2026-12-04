const express = require('express');
const mongoose = require('mongoose');
const { v2: cloudinary } = require('cloudinary');
const multer = require('multer');
const User = require('../models/User');
const ContactNickname = require('../models/ContactNickname');
const protect = require('../middleware/auth');

const router = express.Router();

// Search public profile fields only. Never expose email or phone numbers.
router.get('/search', protect, async (req, res) => {
  try {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) return res.json({ success: true, users: [] });

    const escaped = query.replace(/[|\\{}()[\]^$+*?.-]/g, '\\$&');
    const pattern = new RegExp(escaped, 'i');
    const users = await User.find({
      _id: { $ne: req.user._id },
      $or: [{ username: pattern }, { displayName: pattern }],
    })
      .select('username displayName avatar status isOnline lastSeen')
      .sort({ isOnline: -1, username: 1 })
      .limit(20)
      .lean();

    res.json({ success: true, users: users.map((user) => ({ ...user, displayName: user.displayName || user.username })) });
  } catch (error) {
    console.error('User search error:', error);
    res.status(500).json({ success: false, message: 'Unable to search users right now.' });
  }
});


const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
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

// Upload the avatar through the authenticated server so the API secret never
// participates in browser-side signing or leaves the backend.
router.post('/avatar/upload', protect, (req, res, next) => {
  avatarUpload.single('file')(req, res, (error) => {
    if (error) return res.status(400).json({ success: false, message: error.message || 'Invalid image file.' });
    next();
  });
}, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'Choose an image to upload.' });
    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
      return res.status(503).json({ success: false, message: 'Image uploads are not configured yet.' });
    }

    const folder = `wazzupp/avatars/${req.user._id}`;
    const uploaded = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream({
        folder,
        resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
      }, (error, result) => error ? reject(error) : resolve(result));
      stream.end(req.file.buffer);
    });

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { avatar: uploaded.secure_url } },
      { new: true, runValidators: true }
    ).select('username displayName avatar status isOnline lastSeen email');

    return res.json({ success: true, user });
  } catch (error) {
    console.error('Cloudinary avatar upload error:', error);
    const message = error?.error?.message || error.message || 'Unable to upload your profile picture.';
    return res.status(502).json({ success: false, message });
  }
});

// Legacy signature endpoint retained temporarily for compatibility.
router.post('/avatar/sign', protect, async (req, res) => {
  try {
    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
    if (!cloudName || !apiKey || !apiSecret) {
      return res.status(503).json({ success: false, message: 'Image uploads are not configured yet. Please try again later.' });
    }
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = `wazzupp/avatars/${req.user._id}`;
    const payload = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha256').update(payload).digest('hex');
    return res.json({ success: true, cloudName, apiKey, timestamp, folder, signature });
  } catch (error) {
    console.error('Avatar signature error:', error);
    return res.status(500).json({ success: false, message: 'Unable to prepare your image upload.' });
  }
});

// Save only an image uploaded into this account's signed avatar folder.
router.patch('/avatar', protect, async (req, res) => {
  try {
    const { secure_url: secureUrl, public_id: publicId } = req.body || {};
    const expectedFolder = `wazzupp/avatars/${req.user._id}/`;
    let validUrl = false;
    try {
      const parsed = new URL(String(secureUrl || ''));
      validUrl = parsed.protocol === 'https:' && parsed.hostname === 'res.cloudinary.com';
    } catch (_error) {}
    if (!validUrl || typeof publicId !== 'string' || !publicId.startsWith(expectedFolder)) {
      return res.status(400).json({ success: false, message: 'Please upload a valid profile picture.' });
    }
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { avatar: secureUrl } },
      { new: true, runValidators: true }
    ).select('username displayName avatar status isOnline lastSeen email');
    return res.json({ success: true, user });
  } catch (error) {
    console.error('Save avatar error:', error);
    return res.status(500).json({ success: false, message: 'Unable to save your profile picture.' });
  }
});

// Update the signed-in user's public profile.
router.patch('/me', protect, async (req, res) => {
  try {
    const displayName = String(req.body.displayName ?? '').trim();
    const status = String(req.body.status ?? '').trim();
    if (displayName.length > 40) return res.status(400).json({ success: false, message: 'Display name must be 40 characters or fewer.' });
    if (status.length > 120) return res.status(400).json({ success: false, message: 'Status must be 120 characters or fewer.' });

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { displayName, status } },
      { new: true, runValidators: true }
    ).select('username displayName avatar status isOnline lastSeen email');

    return res.json({ success: true, user });
  } catch (error) {
    console.error('Update profile error:', error);
    return res.status(500).json({ success: false, message: 'Unable to update your profile right now.' });
  }
});

// List private nicknames assigned by the signed-in user.
router.get('/nicknames', protect, async (req, res) => {
  try {
    const entries = await ContactNickname.find({ owner: req.user._id }).lean();
    return res.json({ success: true, nicknames: entries });
  } catch (error) {
    console.error('Load nicknames error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load your contact nicknames.' });
  }
});

// Set or clear a nickname visible only to the signed-in user.
router.put('/:userId/nickname', protect, async (req, res) => {
  try {
    const { userId } = req.params;
    if (!mongoose.isValidObjectId(userId) || userId === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: 'Choose a valid contact.' });
    }
    const contact = await User.findById(userId).select('_id');
    if (!contact) return res.status(404).json({ success: false, message: 'That account could not be found.' });

    const nickname = String(req.body.nickname || '').trim();
    if (nickname.length > 40) return res.status(400).json({ success: false, message: 'Nickname must be 40 characters or fewer.' });

    if (!nickname) {
      await ContactNickname.deleteOne({ owner: req.user._id, contact: userId });
      return res.json({ success: true, nickname: '' });
    }

    const entry = await ContactNickname.findOneAndUpdate(
      { owner: req.user._id, contact: userId },
      { $set: { nickname } },
      { new: true, upsert: true, runValidators: true }
    );
    return res.json({ success: true, nickname: entry.nickname });
  } catch (error) {
    console.error('Save contact nickname error:', error);
    return res.status(500).json({ success: false, message: 'Unable to save this nickname.' });
  }
});

module.exports = router;
