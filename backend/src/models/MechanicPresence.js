import mongoose from 'mongoose';

// Short-lived by design. Never include a mechanic's GPS position in the public account.
const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  position: { type: [Number], required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { versionKey: false });

export default mongoose.model('MechanicPresence', schema);
