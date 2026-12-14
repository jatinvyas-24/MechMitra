import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  mechanic: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  message: { type: String, required: true, maxlength: 1500 },
  status: { type: String, enum: ['Open', 'Resolved'], default: 'Open' },
}, { timestamps: true });

export default mongoose.model('SupportTicket', schema);
