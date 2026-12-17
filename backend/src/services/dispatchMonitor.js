import { topics } from '../kafka/events.js';
import OutboxEvent from '../models/OutboxEvent.js';
import { presencePrefix } from './mechanicPresence.js';

// Kafka offsets are decimal strings and can exceed Number.MAX_SAFE_INTEGER.
export function lagByPartition(high, committed) {
  return high.map(({ partition, high: end, offset, low }) => {
    const start = BigInt(low ?? 0);
    const next = BigInt(committed.find((p) => p.partition === partition)?.offset ?? -1);
    const lag = BigInt(end ?? offset) - (next < start ? start : next);
    return { partition, lag: String(lag > 0n ? lag : 0n), committed: next >= 0n };
  });
}

export async function consumerLag(admin, topic, groupId) {
  const [high, offsets] = await Promise.all([
    admin.fetchTopicOffsets(topic), admin.fetchOffsets({ groupId, topics: [topic] }),
  ]);
  const partitions = lagByPartition(high, offsets[0]?.partitions ?? []);
  return { topic, groupId, partitions, total: String(partitions.reduce((n, p) => n + BigInt(p.lag), 0n)) };
}

export async function dispatchSnapshot(admin, redis, matchingGroup, notificationGroup) {
  const [matching, notifications, dead, pending, publishing, oldest, geo, memory] = await Promise.all([
    consumerLag(admin, topics.requests, matchingGroup),
    consumerLag(admin, topics.notifications, notificationGroup),
    admin.fetchTopicOffsets(topics.deadLetter),
    OutboxEvent.countDocuments({ status: 'pending' }),
    OutboxEvent.countDocuments({ status: 'publishing' }),
    OutboxEvent.findOne({ status: { $in: ['pending', 'publishing'] } }).sort({ createdAt: 1 }).select('createdAt').lean(),
    redis.zCard(presencePrefix + ':geo'), redis.info('memory'),
  ]);
  return {
    matching, notifications, deadLetterOffsets: dead.map(({ partition, offset }) => ({ partition, offset })),
    outbox: { pending, publishing, oldestMs: oldest ? Math.max(0, Date.now() - oldest.createdAt) : 0 },
    redis: { geo, usedBytes: Number(memory.match(/^used_memory:(\d+)/m)?.[1] ?? 0) },
  };
}
