// A finite open-loop burst test against the isolated local stack. All mechanics
// are eligible for every request, so the exact expected fanout is known.
import assert from 'node:assert/strict';
import test from 'node:test';
import { freemem } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import mongoose from 'mongoose';
import OutboxEvent from '../src/models/OutboxEvent.js';
import Repair from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import User from '../src/models/User.js';
import { dispatchSnapshot } from '../src/services/dispatchMonitor.js';
import { fix, id, lab, until } from './dispatch-lab.js';

function option(name, fallback, max) {
  const raw = process.argv.slice(2).find((arg) => arg.startsWith('--' + name + '='));
  const value = raw ? Number(raw.slice(name.length + 3)) : fallback;
  assert.ok(Number.isInteger(value) && value > 0 && value <= max, 'Invalid ' + name);
  return value;
}
const audit = process.argv.includes('--audit');
const burst = option('burst', 4, audit ? 500 : 100);
const waves = option('waves', 5, 16);
const count = option('mechanics', 20, 200);
const gap = option('gap-ms', 5000, 20000);
const pollMs = option('poll-ms', 100, 5000);
const windowMs = waves * gap;
assert.ok(windowMs <= 90000 && burst * waves * count <= 30000, 'Use a smaller isolated test');
const round = (n) => Math.round(n * 100) / 100;
function summary(values) {
  values.sort((a, b) => a - b);
  const p = (q) => values.length ? round(values[Math.ceil(values.length * q) - 1]) : null;
  const mean = values.length ? round(values.reduce((sum, n) => sum + n, 0) / values.length) : null;
  return { samples: values.length, mean, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) };
}

test('concurrent HTTP submissions, GPS acknowledgements and end-to-end offer latency', async (t) => {
  const customers = Array.from({ length: burst * waves }, id);
  const mechanics = Array.from({ length: count }, id);
  if (burst > 100 && freemem() < 1024 ** 3) {
    return t.skip('Insufficient physical headroom for large run: ' + Math.round(freemem() / 1048576) + ' MiB free');
  }
  const { post, socket, admin, redis, env, packets, children, launch, lag, measurements } =
    await lab(t, 'load', customers, mechanics);
  env.OUTBOX_POLL_MS = String(pollMs);
  await Promise.all(['matching', 'notifications', 'outbox'].map((role) => launch(role)));
  await until(async () => (await lag()).every((n) => n === 0), 'cold-start backlog');
  const sockets = await Promise.all(mechanics.map(socket));
  const update = (client, action) => client.timeout(6000).emitWithAck('mechanic:' + action, fix());
  const online = await Promise.all(sockets.map((client) => update(client, 'online')));
  assert.ok(online.every((result) => result.availability === 'available'));
  console.log('Load ready', { burst, waves, gap, mechanics: count, pollMs, windowMs });
  await sleep(500);
  const stats = new Map(children.map((entry) => {
    entry.peak = entry.rss;
    return [entry, entry.cpu];
  }));
  const requests = [];
  const redisMs = [];
  const acceptance = [];
  let createElapsed;
  let acceptElapsed;
  let acceptErrors = 0;
  const transactions = (action) => summary(measurements.filter((m) => m.kind === 'transaction' && m.action === action).map((m) => m.ms));
  const locations = [];
  const lagSamples = [];
  const starts = new Map();
  let locationErrors = 0;
  let apiErrors = 0;
  let sampleErrors = 0;
  let stop = false;
  const started = performance.now();
  const waitUntil = (at) => sleep(Math.max(0, started + at - performance.now()));
  const monitor = (async () => {
    while (!stop) {
      try {
        const ping = performance.now();
        await redis.ping();
        redisMs.push(performance.now() - ping);
        lagSamples.push(await lag());
      } catch { sampleErrors++; }
      await sleep(250);
    }
  })();
  async function create(member) {
    try {
      const response = await post(member);
      requests.push(response.ms);
      if (response.status !== 201 || !response.data.id) apiErrors++;
      else starts.set(response.data.id, response.start);
    } catch { apiErrors++; }
    createElapsed = performance.now() - started;
  }
  async function locate(client) {
    const start = performance.now();
    try {
      const result = await update(client, 'location');
      if (!result.ok || result.availability !== 'available') locationErrors++;
    } catch { locationErrors++; }
    locations.push(performance.now() - start);
  }
  const tasks = [];
  for (let wave = 0; wave < waves; wave++) {
    tasks.push(waitUntil(wave * gap).then(() =>
      Promise.all(customers.slice(wave * burst, (wave + 1) * burst).map(create))));
  }
  for (let ms = 0; ms < windowMs; ms += 20000) {
    tasks.push(waitUntil(ms).then(() => Promise.all(sockets.map(locate))));
  }
  try {
    await Promise.all([...tasks, waitUntil(windowMs)]);
    await until(async () => {
      const remaining = await OutboxEvent.exists({ status: { $in: ['pending', 'publishing'] } });
      return !remaining && (await lag()).every((n) => n === 0)
        && new Set(packets.map((p) => p.requestId + ':' + p.member)).size >= starts.size * count;
    }, 'expected offer delivery', 60000).catch(() => console.warn('Drain deadline exceeded.'));
    if (audit) {
      const jobs = [...starts.keys()].slice(0, mechanics.length);
      const ids = new Map(packets.map((p) => [p.requestId + ':' + p.member, p.offerId]));
      const begin = performance.now();
      await Promise.all(jobs.map(async (request, i) => {
        const member = mechanics[i];
        const offerId = ids.get(request + ':' + member);
        try {
          if (!offerId) throw new Error('Missing offer');
          const result = await post(member, undefined, { offerId }, '/api/v1/requests/' + request + '/accept');
          acceptance.push(result.ms);
          if (result.status !== 200 || result.data.assignedMechanicId !== member || result.data.requestId !== request) acceptErrors++;
        } catch { acceptErrors++; }
      }));
      acceptElapsed = performance.now() - begin;
      await until(async () => !await OutboxEvent.exists({ status: { $in: ['pending', 'publishing'] } })
        && (await lag()).every((n) => n === 0), 'assignment drain', 60000);
    }
  } finally {
    stop = true;
    await monitor;
  }
  const elapsed = performance.now() - started;
  const seen = new Set();
  const delivery = [];
  let unexpected = 0;
  for (const packet of packets) {
    if (!starts.has(packet.requestId) || !mechanics.includes(packet.member)) { unexpected++; continue; }
    const key = packet.requestId + ':' + packet.member;
    if (!seen.has(key)) delivery.push(packet.at - starts.get(packet.requestId));
    seen.add(key);
  }
  const snapshot = await dispatchSnapshot(admin, redis, env.MATCHING_GROUP_ID, env.NOTIFICATION_GROUP_ID);
  const dbMemory = (await mongoose.connection.db.admin().serverStatus()).mem.resident;
  const services = Object.fromEntries(children.map((entry) => [entry.role, {
    cpuPctOneCore: round((entry.cpu - stats.get(entry)) / (elapsed * 10)),
    peakRssMiB: round(entry.peak / 1048576),
  }]));
  const expected = customers.length * count;
  const stored = await Repair.find({ customer: { $in: customers } }).select('mechanic assignedMechanicId status').lean();
  const assigned = stored.filter((r) => r.status === 'accepted');
  const events = await OutboxEvent.find({ 'event.eventType': 'REQUEST_ASSIGNED' }).select('event.aggregateId').lean();
  const reservations = await User.countDocuments({ activeRequestId: { $in: [...starts.keys()] } });
  assert.equal(assigned.length, reservations);
  assert.equal(assigned.length, events.length);
  assert.equal(assigned.length, acceptance.length);
  const report = {
    burst, waves, gap, mechanics: count, pollMs, windowMs, elapsedMs: round(elapsed),
    offeredRequestsPerSec: round(customers.length * 1000 / windowMs),
    deliveredPerSec: round(seen.size * 1000 / elapsed),
    apiMs: summary(requests), gpsAckMs: summary(locations), notificationMs: summary(delivery),
    acceptMs: summary(acceptance), redisPingMs: summary(redisMs), createTxnMs: transactions('create'),
    acceptTxnMs: transactions('accept'), createCompletionRps: round(starts.size * 1000 / createElapsed),
    acceptCompletionRps: acceptElapsed ? round(acceptance.length * 1000 / acceptElapsed) : null,
    freeMiB: round(freemem() / 1048576),
    errors: { apiErrors, locationErrors, sampleErrors, missing: expected - seen.size, unexpected,
      acceptErrors, lost: customers.length - stored.length,
      duplicateAssignments: events.length - new Set(events.map((e) => e.event.aggregateId)).size,
      doubleBooked: assigned.length - new Set(assigned.map((r) => String(r.mechanic))).size,
      duplicates: packets.length - seen.size - unexpected,
      apiPct: round(100 * apiErrors / customers.length), gpsPct: round(100 * locationErrors / locations.length) },
    lag: { samples: lagSamples.length, peak: [0, 1].map((i) => Math.max(0, ...lagSamples.map((x) => x[i]))),
      final: [Number(snapshot.matching.total), Number(snapshot.notifications.total)] },
    outbox: snapshot.outbox, services, mongoResidentMiB: dbMemory,
    redisUsedMiB: round(snapshot.redis.usedBytes / 1048576),
  };
  console.log('LOAD_RESULT ' + JSON.stringify(report));
  assert.equal(await Repair.countDocuments({ customer: { $in: customers } }), customers.length);
  assert.equal(await RequestOffer.countDocuments({ requestId: { $in: [...starts.keys()] } }), expected);
  assert.equal(await OutboxEvent.countDocuments({ status: 'published' }), expected + customers.length + assigned.length);
  assert.ok(Object.values(report.errors).every((v) => v === 0));
  assert.deepEqual(report.lag.final, [0, 0]);
  assert.ok(children.every((entry) => !entry.closed));
});
