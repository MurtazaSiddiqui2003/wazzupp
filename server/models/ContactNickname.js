const mongoose = require('mongoose');

const contactNicknameSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  contact: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  nickname: { type: String, required: true, trim: true, maxlength: 40 },
}, { timestamps: true });

contactNicknameSchema.index({ owner: 1, contact: 1 }, { unique: true });

module.exports = mongoose.model('ContactNickname', contactNicknameSchema);
