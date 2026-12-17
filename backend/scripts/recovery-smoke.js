import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createKafkaClient } from '../src/kafka/client.js';
import { createEventProducer } from '../src/kafka/producer.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import RequestOffer from '../src/models/RequestOffer.js';
import User from '../src/models/User.js';
import { presencePrefix } from '../src/services/mechanicPresence.js';
import { publishNext } from '../src/services/outboxPublisher.js';
import { fix, form, id, lab, until } from './dispatch-lab.js';

// Only interrupt the isolated Compose services, never the developer's default project.
async function outage(service, run) {
  const port = service === 'kafka' ? '9092' : '6379';
  const expected = service === 'kafka' ? '127.0.0.1:19092' : '127.0.0.1:16389';
  const project = process.argv.includes('--audit') ? 'mechmitra-dispatch-audit' : 'mechmitra-phase8-test';
  const compose = (...args) => promisify(execFile)('docker', ['compose', '-p', project, ...args], {
    env: { ...process.env, KAFKA_EXTERNAL_PORT: '19092', REDIS_EXTERNAL_PORT: '16389' },
    timeout: 90000, windowsHide: true,
  });
  const { stdout } = await compose('port', service, port);
  assert.equal(stdout.trim(), expected, 'Unexpected test container port');
  try {
    await compose('stop', service);
    await run();
  } finally {
    await compose('start', service);
  }
}

test('real outages and process crashes with replay before offset and outbox settlement', async (t) => {
  const customers = Array.from({ length: 4 }, id);
  const mechanics = Array.from({ length: 8 }, id);
  const [first, next, throttle] = customers;
  const [near, far, offline, stale, busy, car, battery, revoked] = mechanics;
  const { base, config, admin, redis, launch, stop, post, socket, packets, tokens, lag, env } = await lab(t, 'recovery',
    customers, mechanics, { [car]: { vehicleTypes: ['Car'] }, [battery]: { serviceTypes: ['Battery Issue'] } });
  const publisher = createEventProducer(createKafkaClient(config.kafka));
  t.after(() => publisher.disconnect());
  await publisher.connect();
  const ready = async () => (await fetch(base + '/api/health/ready')).json();
  const key = randomUUID();
  let requestId;
  const row = () => OutboxEvent.findOne({ 'event.eventId': 'request-created:' + requestId }).lean();
  await outage('kafka', async () => {
    const attempts = await Promise.all(Array.from({ length: 6 }, () => post(first, key)));
    assert.ok(attempts.every((r) => r.status === 201));
    requestId = attempts[0].data.id;
    assert.ok(attempts.every((r) => r.data.id === requestId));
    assert.equal(await OutboxEvent.countDocuments(), 1);
    assert.equal((await post(first, key, { ...form, preference: 'Urgent' })).status, 409);
    assert.equal(await publishNext(publisher), 'retry');
    assert.equal((await row()).status, 'pending');
    assert.equal((await row()).publishedAt, undefined);
    console.log('Kafka stopped: six HTTP 201 responses, one request, failed send persisted for retry.');
  });
  await until(async () => (await ready()).checks.kafka === true, 'broker recovery', 60000);
  await publisher.disconnect();
  const clients = new Map();
  for (const member of [...mechanics, first]) clients.set(member, await socket(member));
  const send = (m, action = 'online') => clients.get(m).timeout(6000)
    .emitWithAck('mechanic:' + action, fix(m === far ? 78 : 77.01));
  clients.get(first).emit('join', 'mechanic:' + near);
  clients.get(far).emit('join', 'mechanic:' + near);
  assert.equal((await send(first)).code, 'FORBIDDEN');
  await Promise.all(mechanics.filter((m) => m !== offline).map(async (m) => assert.ok((await send(m)).ok)));
  await redis.hSet(presencePrefix + ':mechanic:' + stale, { heartbeatAt: '1', lastLocationAt: '1' });
  await User.updateOne({ _id: busy }, { $set: { activeRequestId: id() } });
  await User.updateOne({ _id: revoked }, { $set: { emailVerified: false } });

  const crashingPublisher = await launch('crash-publisher');
  await until(() => crashingPublisher.paused, 'publisher broker acknowledgement');
  assert.equal((await row()).status, 'publishing');
  await stop(crashingPublisher, true);
  assert.ok(!(await row()).publishedAt);
  const crashingConsumer = await launch('crash-consumer', requestId);
  await until(() => crashingConsumer.paused, 'durable match before commit');
  const offers = await RequestOffer.find({ requestId }).lean();
  assert.deepEqual(offers.map((o) => String(o.mechanicId)), [near]);
  await stop(crashingConsumer, true);
  assert.ok((await lag())[0] > 0, 'Expected uncommitted offset');
  console.log('Killed real publisher after Kafka ack and consumer after durable match, before their checkpoints.');

  await Promise.all([launch('notifications'), launch('matching'), launch('outbox')]);
  await until(async () => (await row()).status === 'published' && packets.length > 0, 'lease reclaim and delivery');
  await until(async () => (await lag()).every((n) => n === 0), 'both groups caught up');
  assert.ok((await row()).attempts >= 3);
  assert.equal(await RequestOffer.countDocuments({ requestId }), 1);
  assert.equal(await OutboxEvent.countDocuments({ 'event.eventType': 'REQUEST_OFFERED' }), 1);
  assert.deepEqual(packets.map((packet) => packet.member), [near]);
  const accept = '/api/v1/requests/' + requestId + '/accept';
  assert.equal((await post(far, randomUUID(), { offerId: String(offers[0]._id) }, accept)).status, 403);
  assert.equal((await post(first, randomUUID(), {}, accept)).status, 403);
  console.log('Workers restarted: one offer and one nearby recipient, zero lag. Far, offline, stale, busy, incompatible and revoked mechanics excluded.');

  await outage('redis', async () => {
    await until(async () => !(await ready()).checks.redis, 'Redis outage readiness');
    assert.equal((await send(near, 'location')).code, 'UNAVAILABLE');
    const result = await post(near, randomUUID(), {}, accept);
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.data.assignedMechanicId, near);
    console.log('Redis stopped: location unavailable, valid MongoDB reservation still committed.');
  });
  await until(async () => (await ready()).checks.redis, 'Redis recovery', 60000);
  if (!redis.isOpen) await redis.connect();
  await until(() => redis.isReady, 'Redis client recovery');
  // Only fresh, explicit opt-ins rebuild the index after a cache loss.
  clients.get(near).disconnect();
  clients.set(near, await socket(near));
  assert.equal((await send(near)).availability, 'busy');
  assert.equal(await redis.zScore(presencePrefix + ':geo', near), null);
  clients.get(offline).disconnect();
  clients.set(offline, await socket(offline));
  assert.equal((await send(offline)).availability, 'available');
  const job = await post(next);
  assert.equal(job.status, 201);
  await until(() => packets.some((p) => p.requestId === job.data.id && p.member === offline), 'post-recovery room delivery');
  await until(async () => (await lag()).every((n) => n === 0), 'recovery lag');
  assert.equal(await RequestOffer.countDocuments({ requestId: job.data.id }), 1);
  const read = await fetch(base + '/api/repairs/dashboard', { headers: { Authorization: 'Bearer ' + tokens.get(near) } });
  assert.equal((await read.json()).active._id, requestId);
  assert.ok(await OutboxEvent.exists({ 'event.eventId': 'request-assigned:' + requestId, synchronizedAt: { $type: 'date' } }));
  console.log('Redis restored: socket reconnected, busy mechanic stayed excluded, new offer delivered.');
  const burst = await Promise.all(Array.from({ length: 27 }, () => post(throttle, randomUUID(), { ...form, position: [181, 0] })));
  assert.ok(burst.every((r) => r.status === 400 || (r.status === 429 && Number(r.retry) > 0)));
  assert.ok(burst.some((r) => r.status === 429));
  let limited;
  for (let i = 0; i < 10; i++) {
    await sleep(2);
    limited = await send(offline, 'location');
    if (limited.code === 'THROTTLED') break;
  }
  assert.equal(limited.code, 'THROTTLED');
  assert.ok((await clients.get(offline).timeout(4000).emitWithAck('mechanic:offline', {})).ok);
  const monitor = await promisify(execFile)(process.execPath, ['scripts/dispatch-monitor.js'], { env, windowsHide: true, timeout: 20000 });
  assert.match(monitor.stdout, /dispatch.snapshot/);
  assert.ok((await admin.listTopics()).includes('mechmitra.requests.v1'));
  console.log('Verified HTTP 429 with Retry-After, socket throttling, offline escape and monitoring command.');
});
