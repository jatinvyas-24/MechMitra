import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const offerSchema = new mongoose.Schema({
  requestId: { type: ObjectId, ref: 'Repair', required: true, immutable: true },
  mechanicId: { type: ObjectId, ref: 'User', required: true, immutable: true },
  requestVersion: { type: Number, required: true, immutable: true, min: 1 },
  expiresAt: { type: Date, required: true, immutable: true },
  status: { type: String, required: true, default: 'pending', enum: ['pending', 'accepted', 'declined', 'expired'] },
}, { timestamps: true, versionKey: false, autoIndex: false, autoCreate: false });

offerSchema.index({ requestId: 1, mechanicId: 1 }, { unique: true });
offerSchema.index({ mechanicId: 1, status: 1, expiresAt: 1 });

export default mongoose.model('RequestOffer', offerSchema);
