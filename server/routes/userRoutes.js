const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const protect = require('../middleware/auth');

const router = express.Router();

// Search public profile fields only. Never expose email or phone numbers.
router.get('/search', protect, async (req, res) => {
  try {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) {
      return res.json({ success: true, users: [] });
    }

    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(escaped, 'i');
    const users = await User.find({
      _id: { $ne: req.user._id },
      $or: [{ username: pattern }, { displayName: pattern }],
    })
      .select('username displayName avatar status isOnline lastSeen')
      .sort({ isOnline: -1, username: 1 })
      .limit(20)
      .lean();

    res.json({
      success: true,
      users: users.map((user) => ({ ...user, displayName: user.displayName || user.username })),
    });
  } catch (error) {
    console.error('User search error:', error);
    res.status(500).json({ success: false, message: 'Unable to search users right now.' });
  }
});

module.exports = router;
