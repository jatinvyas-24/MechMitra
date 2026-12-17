import { setTimeout as sleep } from 'node:timers/promises';
import { createEventConsumer } from './consumer.js';
import { createEvent, topics } from './events.js';
import { InvalidRequest, matchRepair } from '../services/matchRepair.js';
import { synchronizeRepair } from '../services/repairSync.js';
import { dispatchLog } from '../services/dispatchMetrics.js';

export function createMatchingConsumer(kafka, { config, redis, producer, onCrash, match = matchRepair }) {
  async function deadLetter({ topic, partition, offset }, errorCode, event) {
    const eventId = 'dead-letter:matching:' + partition + ':' + offset;
    const payload = { sourceTopic: topic, sourcePartition: partition, sourceOffset: offset, errorCode };
    dispatchLog('error', 'matching.dead_letter', payload);
    // Never include the raw Kafka message or database/Redis error text.
    await producer.publish(createEvent({
      eventId, eventType: 'DEAD_LETTER', payload,
      aggregateId: event?.aggregateId ?? eventId, aggregateVersion: event?.aggregateVersion ?? 0,
      correlationId: event?.correlationId ?? eventId,
    }));
  }

  async function handle(event, source) {
    const processEvent = event.eventType === 'REQUEST_CREATED' ? match : synchronizeRepair;
    let heartbeatFailed = false;
    async function heartbeat() {
      try {
        await source.heartbeat();
      } catch (error) {
        heartbeatFailed = true;
        throw error;
      }
    }
    for (let attempt = 1; ; attempt++) {
      await heartbeat();
      try {
        await processEvent(event, redis, config, heartbeat);
        return;
      } catch (error) {
        // Loss of group membership must propagate to KafkaJS for redelivery.
        if (heartbeatFailed) throw error;
        if (error instanceof InvalidRequest) return deadLetter(source, error.message, event);
        await heartbeat();
        if (attempt >= config.maxAttempts) return deadLetter(source, 'MATCHING_RETRIES_EXHAUSTED', event);
        dispatchLog('warn', 'matching.retry', { partition: source.partition, offset: source.offset, attempt });
        await sleep(Math.min(250 * 2 ** (attempt - 1), 4000));
      }
    }
  }

  return createEventConsumer(kafka, {
    topic: topics.requests, groupId: config.groupId, handle, onCrash,
    concurrency: Math.min(3, config.topics.partitions),
    onInvalid: (source) => deadLetter(source, 'INVALID_KAFKA_EVENT'),
  });
}
