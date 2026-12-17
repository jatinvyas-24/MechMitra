import { randomUUID } from 'node:crypto';
import OutboxEvent from '../models/OutboxEvent.js';
import Repair, { dispatchable } from '../models/Repair.js';

const writeConcern = { w: 'majority' };
const offerBatchSize = 100;

export function backoffMs(attempt, maxMs = 60000) {
  return Math.min(maxMs, 1000 * 2 ** Math.min(20, Math.max(0, attempt - 1)));
}

function due() {
  const now = new Date();
  return { $or: [
    { status: 'pending', nextAttemptAt: { $lte: now } },
    { status: 'publishing', leaseUntil: { $lte: now } },
  ] };
}

function lease(leaseToken, leaseUntil) {
  return {
    $set: { status: 'publishing', leaseToken, leaseUntil },
    $inc: { attempts: 1 },
  };
}

export async function claimNext(leaseMs) {
  return OutboxEvent.findOneAndUpdate({
    'event.eventType': { $in: ['REQUEST_CREATED', 'REQUEST_OFFERED', 'REQUEST_ASSIGNED', 'REQUEST_EXPIRED'] }, ...due(),
  }, lease(randomUUID(), new Date(Date.now() + leaseMs)),
  { sort: { nextAttemptAt: 1, _id: 1 }, returnDocument: 'after', writeConcern }).lean();
}

function owned(row, ids = [row._id]) {
  return { _id: { $in: ids }, leaseToken: row.leaseToken, status: 'publishing', leaseUntil: { $gt: new Date() } };
}

// Coalesce due offers for one request into a bounded Kafka send. Concurrent
// publishers may split the work. Only rows won by this token are returned.
async function claimOffers(row) {
  const filter = {
    'event.aggregateId': row.event.aggregateId, 'event.aggregateVersion': row.event.aggregateVersion,
    'event.eventType': 'REQUEST_OFFERED', ...due(),
  };
  const others = await OutboxEvent.find(filter).select('_id').limit(offerBatchSize - 1).lean();
  const ids = others.map((item) => item._id);
  if (ids.length) {
    await OutboxEvent.updateMany({ ...filter, _id: { $in: ids } },
      lease(row.leaseToken, row.leaseUntil), { writeConcern });
  }
  const rows = await OutboxEvent.find(owned(row, [row._id, ...ids])).select('event').lean();
  const request = await Repair.findOne(dispatchable(row.event))
    .select('matchedAt declinedBy').readConcern('majority').lean();
  const declined = new Set(request?.declinedBy?.map(String));
  const ready = [];
  const stale = [];
  for (const item of rows) {
    if (!request || declined.has(item.event.payload.recipientId)) stale.push(item._id);
    else ready.push(item);
  }
  if (stale.length) {
    await OutboxEvent.updateMany(owned(row, stale), {
      $set: { status: 'superseded' }, $unset: { leaseToken: 1, leaseUntil: 1, nextAttemptAt: 1 },
    }, { writeConcern });
  }
  // No early batch is released while later candidates are still being matched.
  if (ready.length && !request.matchedAt) {
    await OutboxEvent.updateMany(owned(row, ready.map((item) => item._id)), {
      $set: { status: 'pending', nextAttemptAt: new Date(Date.now() + 1000) },
      $unset: { leaseToken: 1, leaseUntil: 1 }, $inc: { attempts: -1 },
    }, { writeConcern });
    return [];
  }
  return ready;
}

export async function settleClaim(row, acknowledged, maxRetryMs, ids = [row._id]) {
  const change = acknowledged ? {
    $set: { status: 'published', publishedAt: new Date() },
    $unset: { leaseToken: 1, leaseUntil: 1, lastError: 1, nextAttemptAt: 1 },
  } : {
    $set: {
      status: 'pending', lastError: 'KAFKA_PUBLISH_FAILED',
      nextAttemptAt: new Date(Date.now() + backoffMs(row.attempts, maxRetryMs)),
    },
    $unset: { leaseToken: 1, leaseUntil: 1 },
  };
  const result = await OutboxEvent.updateMany(owned(row, ids), change, { writeConcern });
  return result.modifiedCount === ids.length;
}

// One in-flight publication per worker. Only the lease owner can renew or
// settle a claim. A crash after Kafka acknowledgement may cause a replay.
export async function publishNext(producer, { leaseMs = 60000, maxRetryMs = 60000 } = {}) {
  const row = await claimNext(leaseMs);
  if (!row) return 'idle';
  const offered = row.event.eventType === 'REQUEST_OFFERED';
  const rows = offered ? await claimOffers(row) : [row];
  if (!rows.length) return 'skipped';
  const ids = rows.map((item) => item._id);

  let renewing = false;
  const timer = setInterval(async () => {
    if (renewing) return;
    renewing = true;
    try {
      const result = await OutboxEvent.updateMany(owned(row, ids), {
        $set: { leaseUntil: new Date(Date.now() + leaseMs) },
      }, { writeConcern });
      if (!result.modifiedCount) clearInterval(timer);
    } catch {
      console.warn('Outbox lease renewal failed.');
    } finally {
      renewing = false;
    }
  }, Math.floor(leaseMs / 3));
  timer.unref();

  let acknowledged = false;
  try {
    if (offered) await producer.publishBatch(rows.map((item) => item.event));
    else await producer.publish(row.event);
    acknowledged = true;
  } catch {
    // KafkaJS already attempted bounded retries. Persist the next retry in MongoDB.
    console.warn('Kafka did not confirm outbox delivery.');
  } finally {
    clearInterval(timer);
  }
  // If this write fails leave the lease to expire. Do not reinterpret an
  // uncertain database result as a negative broker acknowledgement.
  if (!await settleClaim(row, acknowledged, maxRetryMs, ids)) return 'lost';
  return acknowledged ? 'published' : 'retry';
}
