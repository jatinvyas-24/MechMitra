export const topics = Object.freeze({
  requests: 'mechmitra.requests.v1',
  notifications: 'mechmitra.notifications.v1',
  deadLetter: 'mechmitra.dead-letter.v1',
});

// Business payloads carry identifiers only. Load authoritative details from MongoDB.
const schemas = {
  REQUEST_CREATED: { topic: topics.requests, fields: ['requestId'] },
  REQUEST_OFFERED: { topic: topics.notifications, fields: ['requestId', 'recipientId', 'offerId'] },
  REQUEST_ASSIGNED: { topic: topics.requests, fields: ['requestId', 'mechanicId'] },
  REQUEST_EXPIRED: { topic: topics.requests, fields: ['requestId'] },
  DEAD_LETTER: { topic: topics.deadLetter, fields: ['sourceTopic', 'sourcePartition', 'sourceOffset', 'errorCode'] },
};
const envelope = ['eventId', 'eventType', 'version', 'aggregateId', 'aggregateVersion', 'timestamp', 'correlationId', 'payload'];

function check(valid, field) {
  if (!valid) throw new TypeError(`Invalid v1 event field: ${field}`);
}

function exactFields(obj, fields) {
  return obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === fields.length && fields.every((key) => Object.hasOwn(obj, key));
}

function identifier(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,200}$/.test(value);
}

export function eventRoute(event) {
  check(exactFields(event, envelope), 'envelope');
  check(typeof event.eventType === 'string' && Object.hasOwn(schemas, event.eventType), 'eventType');
  check(event.version === 1, 'version');
  for (const field of ['eventId', 'aggregateId', 'correlationId']) check(identifier(event[field]), field);
  check(Number.isSafeInteger(event.aggregateVersion) && event.aggregateVersion >= 0, 'aggregateVersion');
  const { timestamp, payload } = event;
  check(typeof timestamp === 'string' && Number.isFinite(Date.parse(timestamp))
    && new Date(timestamp).toISOString() === timestamp, 'timestamp');
  const { topic, fields } = schemas[event.eventType];
  check(exactFields(payload, fields), 'payload');
  if (topic === topics.deadLetter) {
    check([topics.requests, topics.notifications].includes(payload.sourceTopic), 'sourceTopic');
    check(Number.isSafeInteger(payload.sourcePartition) && payload.sourcePartition >= 0, 'sourcePartition');
    check(typeof payload.sourceOffset === 'string' && /^\d+$/.test(payload.sourceOffset), 'sourceOffset');
    check(identifier(payload.errorCode), 'errorCode');
    return { topic, key: event.eventId };
  }
  for (const field of fields) check(identifier(payload[field]), field);
  check(payload.requestId === event.aggregateId, 'requestId');
  return { topic, key: topic === topics.notifications ? payload.recipientId : payload.requestId };
}

export function createEvent(fields) {
  const event = { version: 1, timestamp: new Date().toISOString(), ...fields };
  eventRoute(event);
  return event;
}

export function decodeEvent(topic, message) {
  let event;
  try {
    event = JSON.parse(message.value.toString('utf8'));
  } catch {
    throw new TypeError('Invalid Kafka event JSON.');
  }
  const route = eventRoute(event);
  check(route.topic === topic && route.key === message.key?.toString('utf8'), 'topic/key');
  return event;
}
