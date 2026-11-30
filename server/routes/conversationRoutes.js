const express = require('express');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
require('../models/Message'); // Register Message before populating latestMessage.
const User = require('../models/User');
const protect = require('../middleware/auth');

const router = express.Router();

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

module.exports = router;
