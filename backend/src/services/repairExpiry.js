import mongoose from 'mongoose';
import { withTransaction } from '../config/database.js';
import { createEvent } from '../kafka/events.js';
import OutboxEvent from '../models/OutboxEvent.js';
import Repair from '../models/Repair.js';

const searching = { status: 'requested', mechanic: null, assignedMechanicId: null, assignedAt: null };

// Both the worker and replacement submission use the same write and outbox.
// The scan is a hint. Only the database clock at this write decides expiry.
export async function expireSearch(session, selector) {
  const job = await Repair.findOneAndUpdate({
    ...selector, ...searching, expiresAt: { $type: 'date' }, $expr: { $lte: ['$expiresAt', '$$NOW'] },
  }, {
    $set: { status: 'expired' }, $inc: { version: 1 },
    $unset: { position: 1, location: 1, photos: 1 },
  }, { session, returnDocument: 'after' }).select('version expiresAt').lean();
  if (!job) return false;

  const requestId = String(job._id);
  const created = await OutboxEvent.findOne({ 'event.eventId': 'request-created:' + requestId })
    .select('event.correlationId').session(session).lean();
  const event = createEvent({
    eventId: 'request-expired:' + requestId, eventType: 'REQUEST_EXPIRED',
    aggregateId: requestId, aggregateVersion: job.version, timestamp: job.expiresAt.toISOString(),
    correlationId: created?.event.correlationId ?? requestId, payload: { requestId },
  });
  await OutboxEvent.create([{ event }], { session });
  return true;
}

export function dueSearches(deadline, batchSize) {
  return Repair.find({ ...searching, expiresAt: { $lte: deadline } })
    .hint({ status: 1, expiresAt: 1 }).sort({ expiresAt: 1 }).limit(batchSize).select('_id version').lean();
}

export async function expireBatch(batchSize, signal) {
  // Use a literal upper bound to keep the range scan indexable across Mongo versions.
  const { localTime } = await mongoose.connection.db.admin().command({ hello: 1 }, { timeoutMS: 3000 });
  const due = await dueSearches(localTime, batchSize);
  let expired = 0;
  for (let i = 0; i < due.length && !signal?.aborted; i += 8) {
    const results = await Promise.allSettled(due.slice(i, i + 8).map(({ _id, version }) =>
      withTransaction((session) => expireSearch(session, { _id, version }))));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
    expired += results.filter((result) => result.value).length;
  }
  return { scanned: due.length, expired };
}
