const mongoose = require('mongoose');

const conversationSchema = new mongoose.Schema({
  members: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  }],
  isGroup: { type: Boolean, default: false },
  groupName: { type: String, trim: true, default: '' },
  groupAvatar: { type: String, default: '' },
  admins: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  latestMessage: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
  unreadCounts: [{ user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, count: { type: Number, default: 0 } }],
}, { timestamps: true });

conversationSchema.index({ members: 1, updatedAt: -1 });

module.exports = mongoose.model('Conversation', conversationSchema);
