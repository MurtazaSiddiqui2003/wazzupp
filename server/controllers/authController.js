const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');

function createToken(userId) {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured.');
  }
  return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '7d' });
}

function publicUser(user) {
  return {
    _id: user._id,
    username: user.username,
    displayName: user.displayName || user.username,
    email: user.email,
    avatar: user.avatar,
    status: user.status,
    isOnline: user.isOnline,
    lastSeen: user.lastSeen,
    createdAt: user.createdAt,
  };
}

exports.register = async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const displayName = String(req.body.displayName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (username.length < 3 || username.length > 24) {
      return res.status(400).json({ success: false, message: 'Username must be 3–24 characters long.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long.' });
    }

    const existingUser = await User.findOne({ $or: [{ email }, { username }] });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: existingUser.email === email ? 'Email is already registered.' : 'Username is already taken.',
      });
    }

    const user = await User.create({ username, displayName: displayName || username, email, password });
    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      token: createToken(user._id),
      user: publicUser(user),
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'Email or username is already in use.' });
    }
    console.error('Registration error:', error);
    return res.status(500).json({ success: false, message: 'Unable to create account right now.' });
  }
};

exports.login = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    const user = await User.findOne({ email }).select('+password');
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ success: false, message: 'Incorrect email or password.' });
    }

    return res.json({
      success: true,
      message: 'Logged in successfully.',
      token: createToken(user._id),
      user: publicUser(user),
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ success: false, message: 'Unable to log in right now.' });
  }
};

exports.me = (req, res) => {
  res.json({ success: true, user: publicUser(req.user) });
};


exports.forgotPassword = async (req, res) => {
  const genericMessage = 'If an account exists for that email, password reset instructions will be sent shortly.';
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
      return res.status(200).json({ success: true, message: genericMessage });
    }

    const user = await User.findOne({ email });
    if (!user) return res.status(200).json({ success: true, message: genericMessage });

    if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !process.env.CLIENT_URL) {
      console.error('Password reset email is not configured: check RESEND_API_KEY, EMAIL_FROM and CLIENT_URL.');
      return res.status(503).json({ success: false, message: 'Password reset email is temporarily unavailable. Please try again later.' });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    user.passwordResetToken = crypto.createHash('sha256').update(rawToken).digest('hex');
    user.passwordResetExpires = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    const resetUrl = `${process.env.CLIENT_URL.replace(/\\/$/, '')}/reset-password?token=${rawToken}`;
    const emailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [user.email],
        subject: 'Reset your Wazzupp password',
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#222"><h2>Reset your Wazzupp password</h2><p>We received a request to reset your password.</p><p><a href="${resetUrl}" style="display:inline-block;padding:12px 20px;background:#2563eb;color:#fff;text-decoration:none;border-radius:8px">Reset password</a></p><p>This link expires in 15 minutes and can only be used once.</p><p>If you did not request this, you can ignore this email.</p></div>`,
      }),
    });

    if (!emailResponse.ok) {
      await User.updateOne({ _id: user._id }, { $unset: { passwordResetToken: 1, passwordResetExpires: 1 } });
      const detail = await emailResponse.text();
      console.error('Resend email request failed:', emailResponse.status, detail.slice(0, 300));
      return res.status(502).json({ success: false, message: 'Unable to send the reset email right now. Please try again later.' });
    }

    return res.status(200).json({ success: true, message: genericMessage });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ success: false, message: 'Unable to process the request right now.' });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const token = String(req.body.token || '');
    const password = String(req.body.password || '');
    if (!token || password.length < 8) {
      return res.status(400).json({ success: false, message: 'A valid reset token and a password of at least 8 characters are required.' });
    }

    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: new Date() },
    }).select('+passwordResetToken +passwordResetExpires');

    if (!user) {
      return res.status(400).json({ success: false, message: 'This reset link is invalid or has expired. Please request a new one.' });
    }

    user.password = password;
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();

    return res.json({ success: true, message: 'Password updated successfully. You can now log in.' });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ success: false, message: 'Unable to reset your password right now.' });
  }
};
