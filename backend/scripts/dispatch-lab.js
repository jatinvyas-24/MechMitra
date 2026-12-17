import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io } from 'socket.io-client';
import { matchingConfig } from '../src/config/infrastructure.js';
import { createRedisConnection } from '../src/config/redis.js';
import { ensureRepairIndexes } from '../src/config/repairIndexes.js';
import { createKafkaClient, ensureTopics } from '../src/kafka/client.js';
import { topics } from '../src/kafka/events.js';
import Notification from '../src/models/Notification.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import Repair from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import User from '../src/models/User.js';
import RefreshSession from '../src/models/RefreshSession.js';
import { consumerLag } from '../src/services/dispatchMonitor.js';
import { presencePrefix } from '../src/services/mechanicPresence.js';

export const id = () => new mongoose.Types.ObjectId().toString();
export const fix = (longitude = 77.01) => ({ longitude, latitude: 28, timestamp: Date.now(), accuracy: 12 });
export const form = { vehicleType: 'Bike', preference: 'Normal', serviceType: 'Brake Problem',
  problem: 'Brake Problem', position: [77, 28] };

export async function until(check, description, timeout = 45000) {
  const deadline = performance.now() + timeout;
  do {
    if (await check()) return;
    await sleep(100);
  } while (performance.now() < deadline);
  throw new Error('Timed out waiting for ' + description);
}

export async function lab(t, kind, customers, mechanics, profiles = {}) {
  assert.ok(['recovery', 'load', 'audit', 'races'].includes(kind));
  const ids = [...customers, ...mechanics];
  const run = randomUUID();
  const env = {
    SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, NODE_ENV: 'test',
    DOTENV_CONFIG_PATH: '.no-dispatch-lab-env', DISPATCH_INFRA_ENABLED: 'true',
    MONGODB_URI: 'mongodb://127.0.0.1:27018/mechmitra_phase8_' + kind + '?replicaSet=rs0&directConnection=true',
    KAFKA_BROKERS: '127.0.0.1:19092', REDIS_URL: 'redis://127.0.0.1:16389',
    SOCKET_REDIS_KEY: 'lab-' + run, MATCHING_GROUP_ID: 'matching-' + run, NOTIFICATION_GROUP_ID: 'notifications-' + run,
    ACCESS_TOKEN_SECRET: randomUUID(), REFRESH_TOKEN_SECRET: randomUUID(), PASSWORD_RESET_SECRET: randomUUID(),
    CLIENT_ORIGIN: kind === 'audit' ? 'http://127.0.0.1:45173' : 'http://localhost:5173',
    LAB_KIND: kind, OUTBOX_LEASE_SECONDS: '10', OUTBOX_POLL_MS: '100',
    REDIS_EXTERNAL_PORT: '16389', KAFKA_EXTERNAL_PORT: '19092',
  };
  const config = matchingConfig(env);
  const admin = createKafkaClient(config.kafka).admin();
  const redis = createRedisConnection(env.REDIS_URL);
  const clients = [];
  const children = [];
  const packets = [];
  const measurements = [];
  const issues = [];
  const tokens = new Map(ids.map((member) => [member, jwt.sign({ tokenUse: 'access' }, env.ACCESS_TOKEN_SECRET,
    { algorithm: 'HS256', issuer: 'mechmitra-api', audience: 'mechmitra-client', subject: member, expiresIn: 900 })]));

  async function stop(entry, crash = false) {
    if (entry.closed) return;
    if (crash) {
      entry.expectedCrash = true;
      entry.child.kill('SIGKILL');
    }
    else if (entry.child.connected) entry.child.send('stop');
    const timeout = setTimeout(() => entry.child.kill('SIGKILL'), 7000);
    await entry.exit;
    clearTimeout(timeout);
  }
  t.after(async () => {
    for (const socket of clients) socket.disconnect();
    await Promise.all(children.map((entry) => stop(entry)));
    await admin.disconnect();
    if (redis.isReady) {
      const keys = mechanics.map((m) => presencePrefix + ':mechanic:' + m);
      if (keys.length) await redis.multi().unlink(keys).zRem(presencePrefix + ':geo', mechanics)
        .zRem(presencePrefix + ':expires', mechanics).exec();
    }
    if (redis.isOpen) await redis.close();
    if (mongoose.connection.readyState === 1) {
      const requests = await Repair.distinct('_id', { customer: { $in: customers } });
      await RequestOffer.deleteMany({ requestId: { $in: requests } });
      await OutboxEvent.deleteMany({ 'event.aggregateId': { $in: requests.map(String) } });
      await Repair.deleteMany({ _id: { $in: requests } });
      await Notification.deleteMany({ userId: { $in: ids } });
      await RefreshSession.deleteMany({ userId: { $in: ids } });
      await User.deleteMany({ _id: { $in: ids } });
    }
    await mongoose.disconnect();
    assert.deepEqual(issues, [], 'Unexpected worker or log safety issue');
  });

  async function launch(role, request = '') {
    const child = fork('scripts/dispatch-child.js', [role], {
      env: { ...env, TEST_REQUEST: request }, silent: true, windowsHide: true, execArgv: [],
    });
    const entry = { child, role, closed: false, peak: 0 };
    children.push(entry);
    entry.exit = once(child, 'exit').then(([code, signal]) => {
      entry.closed = true;
      if (!entry.expectedCrash && (code !== 0 || signal)) issues.push(role + ': abnormal exit');
      return { code, signal };
    });
    function safe(chunk) {
      const line = String(chunk);
      if ([env.ACCESS_TOKEN_SECRET, env.REFRESH_TOKEN_SECRET, env.PASSWORD_RESET_SECRET]
        .some((value) => line.includes(value)) || /Bearer ey|eyJ[\w-]+\.eyJ|UnhandledPromiseRejection/.test(line)) {
        issues.push(role + ': sensitive output or unhandled rejection');
        return false;
      }
      return true;
    }
    child.stdout.on('data', (chunk) => {
      if (!safe(chunk)) return;
      if (/worker started/.test(chunk)) entry.started = true;
      if (chunk.includes('dispatch.latency')) console.log(String(chunk).trim());
    });
    child.stderr.on('data', (chunk) => {
      if (!safe(chunk)) return;
      const message = String(chunk).trim();
      if (!message.includes('TimeoutNegativeWarning') && !message.includes('Redis connection error')
        && !message.includes('Retrying Redis connection')) console.warn(role, message.slice(0, 350));
    });
    child.on('message', (update) => {
      if (update.measurement) return measurements.push(update.measurement);
      Object.assign(entry, update);
      entry.peak = Math.max(entry.peak, update.rss ?? 0);
    });
    await until(() => {
      if (entry.closed) throw new Error(role + ' stopped before readiness');
      return (entry.started || entry.port) && entry.cpu;
    }, role + ' startup', 65000);
    return entry;
  }

  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await ensureRepairIndexes();
  assert.equal(await OutboxEvent.countDocuments(), 0, 'Test outbox must be empty, never run concurrent copies');
  await redis.connect();
  await admin.connect();
  await ensureTopics(admin, config.topics);
  await User.insertMany(ids.map((_id) => ({
    _id, name: 'Dispatch fixture', email: _id + '@example.invalid', emailVerified: true, passwordHash: 'unused',
    mechanicProfile: customers.includes(_id) ? undefined : { serviceArea: 'Test',
      vehicleTypes: ['Bike'], serviceTypes: ['Brake Problem'], ...profiles[_id] },
  })));
  let api = await launch('api');
  const base = 'http://127.0.0.1:' + api.port;
  async function restartApi() {
    env.LAB_PORT = String(api.port);
    await stop(api);
    api = await launch('api');
  }
  async function gate(size) {
    api.armed = false;
    api.released = 0;
    api.child.send({ size });
    await until(() => api.armed, 'acceptance barrier');
  }
  async function socket(member) {
    const connection = io(base, { autoConnect: false, extraHeaders: { Origin: env.CLIENT_ORIGIN },
      auth: { token: tokens.get(member), userId: mechanics[0], role: 'mechanic' },
      transports: ['websocket'], reconnection: false, forceNew: true });
    clients.push(connection);
    connection.on('repair:offered', (packet) => packets.push({ member, ...packet, at: performance.now() }));
    connection.connect();
    await once(connection, 'connect', { signal: AbortSignal.timeout(6000) });
    return connection;
  }
  async function post(member, key = randomUUID(), body = form, path = '/api/repairs') {
    const start = performance.now();
    const response = await fetch(base + path, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + tokens.get(member), 'Idempotency-Key': key, 'Content-Type': 'application/json' },
    });
    const data = response.status === 204 ? null : await response.json();
    return { start, ms: performance.now() - start, status: response.status, data, retry: response.headers.get('retry-after') };
  }
  async function lag() {
    const [matching, notifications] = await Promise.all([
      consumerLag(admin, topics.requests, env.MATCHING_GROUP_ID),
      consumerLag(admin, topics.notifications, env.NOTIFICATION_GROUP_ID),
    ]);
    return [Number(matching.total), Number(notifications.total)];
  }
  return { base, env, config, admin, redis, socket, post, launch, stop, children, packets, lag, tokens,
    restartApi, gate, measurements, get api() { return api; } };
}
