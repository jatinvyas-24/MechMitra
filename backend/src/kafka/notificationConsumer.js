import { setTimeout as sleep } from 'node:timers/promises';
import { createEventConsumer } from './consumer.js';
import { createEvent, decodeEvent, topics } from './events.js';
import { deliverOffers } from '../services/repairOffers.js';
import { dispatchLog } from '../services/dispatchMetrics.js';

function deadLetter({ topic, partition }, offset, errorCode, event) {
  const eventId = 'dead-letter:notifications:' + partition + ':' + offset;
  const payload = { sourceTopic: topic, sourcePartition: partition, sourceOffset: offset, errorCode };
  dispatchLog('error', 'notification.dead_letter', payload);
  return createEvent({
    eventId, eventType: 'DEAD_LETTER', payload, aggregateId: event?.aggregateId ?? eventId,
    aggregateVersion: event?.aggregateVersion ?? 0, correlationId: event?.correlationId ?? eventId,
  });
}

export function createNotificationConsumer(kafka, { config, redis, producer, onCrash, deliver = deliverOffers }) {
  async function handle(messages, source) {
    const records = [];
    const invalid = [];
    for (const message of messages) {
      try {
        const event = decodeEvent(source.topic, message);
        if (event.eventType !== 'REQUEST_OFFERED' || event.aggregateVersion < 1
          || !Object.values(event.payload).every((id) => /^[a-f0-9]{24}$/.test(id))) {
          throw new TypeError('Invalid offer');
        }
        records.push({ event, offset: message.offset });
      } catch {
        invalid.push(deadLetter(source, message.offset, 'INVALID_OFFER_EVENT'));
      }
    }
    if (invalid.length) await producer.publishBatch(invalid);
    if (!records.length) return;
    const events = records.map((record) => record.event);
    for (let attempt = 1; ; attempt++) {
      await source.heartbeat();
      try {
        await deliver(events, redis, config);
        return;
      } catch {
        // Retry the entire page with fresh eligibility checks. A partial
        // Redis pipeline may repeat a hint, always with its original offer ID.
        await source.heartbeat();
        if (attempt >= config.maxAttempts) {
          await producer.publishBatch(records.map(({ event, offset }) =>
            deadLetter(source, offset, 'NOTIFICATION_RETRIES_EXHAUSTED', event)));
          return;
        }
        dispatchLog('warn', 'notification.retry', { partition: source.partition, attempt });
        await sleep(Math.min(250 * 2 ** (attempt - 1), 4000));
      }
    }
  }

  return createEventConsumer(kafka, {
    groupId: config.groupId, topic: topics.notifications, onCrash,
    batch: { size: config.batchSize, concurrency: Math.min(3, config.topics.partitions), handle },
  });
}
