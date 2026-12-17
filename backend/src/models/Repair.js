import mongoose from 'mongoose';
import { supportedVehicles } from './mechanicProfileSchema.js';

const { ObjectId } = mongoose.Schema.Types;
export const stages = ['accepted', 'on_the_way', 'arrived', 'repairing', 'completed'];
export const activeStatuses = stages.slice(0, -1);
export const openStatuses = ['requested', ...activeStatuses];

// Existing dashboards and partial unique indexes use the original lowercase stages.
export function dispatchStatus({ status, expiresAt }, now = new Date()) {
  if (status === 'requested') return expiresAt && expiresAt <= now ? 'EXPIRED' : 'SEARCHING';
  if (activeStatuses.includes(status)) return 'ASSIGNED';
  return status.toUpperCase();
}

export function searchable(now = new Date()) {
  // Pre-existing repairs do not have a deadline.
  return { status: 'requested', $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] };
}

// Kafka dispatch is versioned and requires a deadline. Compare with MongoDB
// server time on both the matching and publishing paths.
export function dispatchable({ aggregateId, aggregateVersion }) {
  return {
    _id: aggregateId, version: aggregateVersion, status: 'requested',
    mechanic: null, assignedMechanicId: null, assignedAt: null, $expr: { $gt: ['$expiresAt', '$$NOW'] },
  };
}

export function validPosition(value) {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
    && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
}

const point = new mongoose.Schema({
  type: { type: String, enum: ['Point'], required: true },
  coordinates: { type: [Number], required: true, validate: validPosition },
}, { _id: false });

const repairSchema = new mongoose.Schema({
  customer: { type: ObjectId, ref: 'User', required: true },
  mechanic: { type: ObjectId, ref: 'User' },
  // Durable offer winner. The existing mechanic reference serves the job UI
  // and the unique partial index, including jobs accepted before dispatch.
  assignedMechanicId: { type: ObjectId, ref: 'User' },
  assignedAt: Date,
  expiresAt: Date,
  version: { type: Number, min: 1, default: 1 },
  matchedAt: { type: Date, select: false },
  offerCount: { type: Number, select: false, min: 0 },
  idempotencyKey: { type: String, immutable: true, select: false },
  requestHash: { type: String, immutable: true, select: false },
  declinedBy: [ObjectId],
  vehicleType: { type: String, required: true, enum: supportedVehicles },
  serviceType: { type: String, maxlength: 120 },
  problem: { type: String, required: true, maxlength: 120 },
  description: { type: String, maxlength: 2000 },
  preference: { type: String, enum: ['Normal', 'Urgent'], required: true },
  position: { type: [Number], required: true, validate: validPosition },
  location: { type: point, select: false },
  photos: { type: [String], select: false },
  photoCount: Number,
  status: { type: String, default: 'requested', enum: ['requested', ...stages, 'cancelled', 'expired'] },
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
}, { timestamps: true, autoIndex: false });

// A single atomic claim protects both sides even when multiple tabs accept at once.
repairSchema.index({ customer: 1 }, {
  unique: true, partialFilterExpression: { status: { $in: openStatuses } },
});
repairSchema.index({ mechanic: 1 }, {
  unique: true, partialFilterExpression: { status: { $in: activeStatuses } },
});
repairSchema.index({ customer: 1, idempotencyKey: 1 }, {
  unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } },
});
repairSchema.index({ status: 1, expiresAt: 1 });
repairSchema.index({ location: '2dsphere' });
repairSchema.index({ position: '2dsphere', status: 1, vehicleType: 1 });
repairSchema.index({ mechanic: 1, completedAt: -1 });
repairSchema.index({ customer: 1, createdAt: -1 });

export default mongoose.model('Repair', repairSchema);
