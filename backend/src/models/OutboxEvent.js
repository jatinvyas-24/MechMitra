import mongoose from 'mongoose';
import { eventRoute } from '../kafka/events.js';

// The immutable v1 envelope is the exact JSON to retry. No photos, location,
// personal information or Kafka credentials belong in the outbox.
const outboxSchema = new mongoose.Schema({
  event: {
    type: mongoose.Schema.Types.Mixed, immutable: true, required: true,
    validate(value) { eventRoute(value); return true; },
  },
  status: { type: String, enum: ['pending', 'publishing', 'published', 'superseded'], default: 'pending', required: true },
  attempts: { type: Number, min: 0, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseToken: String,
  leaseUntil: Date,
  publishedAt: Date,
  synchronizedAt: Date,
  lastError: String,
}, { timestamps: true, versionKey: false, autoIndex: false, autoCreate: false });

outboxSchema.index({ 'event.eventId': 1 }, { unique: true });
outboxSchema.index({ status: 1, createdAt: 1 });
outboxSchema.index({ 'event.eventType': 1, status: 1, nextAttemptAt: 1 });
outboxSchema.index({ 'event.eventType': 1, status: 1, leaseUntil: 1 });
outboxSchema.index({ 'event.aggregateId': 1, 'event.eventType': 1, status: 1, nextAttemptAt: 1 });

export default mongoose.model('OutboxEvent', outboxSchema);
