import mongoose from 'mongoose';
import { supportedVehicles } from './mechanicProfileSchema.js';

const { ObjectId } = mongoose.Schema.Types;
export const stages = ['accepted', 'on_the_way', 'arrived', 'repairing', 'completed'];

const repairSchema = new mongoose.Schema({
  customer: { type: ObjectId, ref: 'User', required: true },
  mechanic: { type: ObjectId, ref: 'User' },
  declinedBy: [ObjectId],
  vehicleType: { type: String, required: true, enum: supportedVehicles },
  problem: { type: String, required: true, maxlength: 120 },
  description: { type: String, maxlength: 2000 },
  preference: { type: String, enum: ['Normal', 'Urgent'], required: true },
  position: { type: [Number], required: true },
  photos: { type: [String], select: false },
  photoCount: Number,
  status: { type: String, default: 'requested', enum: ['requested', ...stages, 'cancelled'] },
  messages: [{
    from: { type: String, enum: ['customer', 'mechanic'] },
    text: { type: String, maxlength: 1000 },
    sentAt: { type: Date, default: Date.now },
  }],
  completedAt: Date,
  amountPaise: { type: Number, min: 0, max: 100000000 },
  payment: { type: String, enum: ['Pending', 'Cash', 'UPI'] },
  paidAt: Date,
  review: {
    stars: { type: Number, min: 1, max: 5 },
    comment: { type: String, maxlength: 1000 },
  },
}, { timestamps: true });

// A single atomic claim protects both sides even when multiple tabs accept at once.
const openStatuses = ['requested', ...stages.slice(0, -1)];
repairSchema.index({ customer: 1 }, {
  unique: true, partialFilterExpression: { status: { $in: openStatuses } },
});
repairSchema.index({ mechanic: 1 }, {
  unique: true, partialFilterExpression: { status: { $in: stages.slice(0, -1) } },
});
repairSchema.index({ position: '2dsphere', status: 1, vehicleType: 1 });
repairSchema.index({ mechanic: 1, completedAt: -1 });
repairSchema.index({ customer: 1, createdAt: -1 });

export default mongoose.model('Repair', repairSchema);
