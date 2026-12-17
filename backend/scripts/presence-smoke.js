// Run only against the Phase 1 loopback ports. No .env, production data or shared keys.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as client } from 'socket.io-client';
import app from '../src/app.js';
import { attachSocketServer } from '../src/config/socket.js';
import { createRedisConnection } from '../src/config/redis.js';
import { createMechanicPresence } from '../src/services/mechanicPresence.js';
import User from '../src/models/User.js';
import MechanicPresence from '../src/models/MechanicPresence.js';
import Notification from '../src/models/Notification.js';
import Repair from '../src/models/Repair.js';
import { startLocationSession } from '../../frontend/src/repairs/locationSession.js';

test('authenticated presence with the real Redis, MongoDB and repair API', async (t) => {
  const prefix = 'mechmitra:{test-' + randomUUID() + '}';
  const redis = createRedisConnection((process.argv.includes('--audit') ? 'redis://127.0.0.1:16389' : 'redis://127.0.0.1:16379'));
  const presence = createMechanicPresence(redis, 90, prefix);
  const server = createServer(app);
  const origin = 'http://localhost:5173';
  const io = attachSocketServer(server, origin, presence);
  const id = () => new mongoose.Types.ObjectId().toString();
  const mechanic = id();
  const customer = id();
  const repair = id();
  const geo = prefix + ':geo';
  const expiry = prefix + ':expires';
  const key = prefix + ':mechanic:' + mechanic;
  const sockets = [];
  process.env.ACCESS_TOKEN_SECRET = randomUUID();
  app.locals.infrastructure = { presence };
  t.after(async () => {
    sockets.forEach((socket) => socket.disconnect());
    await io.close();
    if (redis.isReady) await redis.del([geo, expiry, key]);
    if (redis.isOpen) await redis.close();
    if (mongoose.connection.readyState === 1) {
      await Repair.deleteOne({ _id: repair });
      await Notification.deleteMany({ userId: customer });
      await User.deleteMany({ _id: { $in: [mechanic, customer] } });
    }
    await mongoose.disconnect();
  });
  await mongoose.connect('mongodb://127.0.0.1:27018/mechmitra_phase2_test?replicaSet=rs0&directConnection=true',
    { serverSelectionTimeoutMS: 5000 });
  await redis.connect();
  for (const _id of [mechanic, customer]) {
    await User.create({
      _id, name: 'Phase 2 test', email: _id + '@example.invalid', emailVerified: true, passwordHash: 'unusable',
      mechanicProfile: _id === mechanic ? { serviceArea: 'Test', vehicleTypes: ['Bike'] } : undefined,
    });
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  function token(subject) {
    return jwt.sign({ tokenUse: 'access' }, process.env.ACCESS_TOKEN_SECRET, {
      algorithm: 'HS256', issuer: 'mechmitra-api', audience: 'mechmitra-client', expiresIn: 120, subject,
    });
  }
  async function connect(subject) {
    const socket = client(base, {
      auth: { token: token(subject), userId: mechanic, role: 'mechanic' },
      extraHeaders: { Origin: origin }, forceNew: true, reconnection: false,
    });
    sockets.push(socket);
    await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    return (event, data = {}) => socket.timeout(4000).emitWithAck('mechanic:' + event, data);
  }
  async function request(path, subject = mechanic, method = 'GET', body) {
    const response = await fetch(base + '/api/repairs/' + path, {
      method, headers: { Authorization: 'Bearer ' + token(subject), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) assert.fail(path + ' returned ' + response.status);
    return response.status === 204 ? null : response.json();
  }
  const indexed = async () => await redis.zScore(geo, mechanic) !== null;
  let timestamp = Date.now() - 1000;
  const fix = () => ({ longitude: 77.2167, latitude: 28.6667, accuracy: 12, timestamp: ++timestamp });
  const unauthorized = await connect(customer);
  assert.equal((await unauthorized('online', fix())).code, 'FORBIDDEN');
  const first = await connect(mechanic);
  assert.equal((await first('location', fix())).code, 'OFFLINE');
  assert.equal((await first('online', { ...fix(), userId: customer })).code, 'INVALID_FIX');
  assert.equal(await indexed(), false);
  const initial = fix();
  assert.equal((await first('online', initial)).availability, 'available');
  assert.equal((await first('location', initial)).code, 'STALE_FIX');
  assert.equal((await first('location', fix())).ok, true);
  const [point] = await redis.geoPos(geo, mechanic);
  assert.ok(Math.abs(Number(point.longitude) - initial.longitude) < 0.00001);
  assert.ok(Math.abs(Number(point.latitude) - initial.latitude) < 0.00001);
  const data = await redis.hGetAll(key);
  assert.equal(Number(data.timestamp), timestamp);
  assert.ok(Math.abs(Number(data.heartbeatAt) - Date.now()) < 5000);
  assert.equal(Number(data.lastLocationAt), Number(data.heartbeatAt));
  assert.ok((await redis.ttl(key)) >= 85);
  assert.equal(await MechanicPresence.exists({ _id: mechanic }), null);
  assert.equal((await request('dashboard')).online, true);
  const second = await connect(mechanic);
  assert.equal((await second('online', fix())).ok, true);
  assert.equal((await first('location', fix())).code, 'REPLACED');
  await first('offline');
  assert.equal(await indexed(), true);
  assert.equal((await second('offline')).ok, true);
  assert.equal((await second('location', fix())).code, 'OFFLINE');
  assert.equal(await indexed(), false);
  assert.equal(await presence.read(mechanic), null);
  assert.equal(await redis.hGet(key, 'longitude'), null);

  // Reproduce a lost Redis lease without flushing any other keys.
  await second('online', fix());
  await redis.del([geo, expiry, key]);
  assert.equal((await second('location', fix())).code, 'EXPIRED');
  assert.equal(await indexed(), false);
  assert.equal((await second('online', fix())).ok, true);
  await Repair.create({
    _id: repair, customer, vehicleType: 'Bike', problem: 'Test', preference: 'Normal',
    position: [initial.longitude, initial.latitude],
  });
  const dashboard = await request('dashboard');
  assert.ok(dashboard.incoming.some((job) => job._id === repair));
  await request(repair + '/accept', mechanic, 'POST', {});
  assert.equal(await indexed(), false);
  assert.equal((await second('location', fix())).availability, 'busy');
  assert.equal(await indexed(), false);
  await request(repair + '/status', mechanic, 'POST', { status: 'on_the_way' });
  assert.deepEqual((await request('mine', customer)).mechanicPosition, [initial.longitude, initial.latitude]);
  await second('offline');
  assert.equal((await second('online', fix())).availability, 'busy');
  assert.equal(await indexed(), false);
  await Repair.updateOne({ _id: repair }, { $set: { status: 'completed' } });
  assert.equal((await second('location', fix())).availability, 'available');
  assert.equal(await indexed(), true);

  // Interleave a busy or offline transition after eligibility checks but
  // immediately before publication to exercise the Lua revision comparison.
  for (const action of ['markBusy', 'offline']) {
    const owner = await redis.hGet(key, 'owner');
    let removal;
    const result = await presence.update(mechanic, owner, fix(), {
      current() {
        removal = presence[action](mechanic);
        return true;
      },
    });
    await removal;
    assert.equal(result.code, 'CONFLICT');
    assert.equal(await indexed(), false);
    await second('offline');
    await second('online', fix());
  }

  const short = createMechanicPresence(redis, 0.1, prefix);
  await short.update(mechanic, 'short', fix(), { online: true });
  await delay(160);
  assert.equal(await short.read(mechanic), null);
  assert.equal(await indexed(), true);
  assert.equal(await short.cleanup(), 1);
  assert.equal(await indexed(), false);
  await short.update(mechanic, 'short', fix(), { online: true });
  await delay(160);
  const third = await connect(mechanic);
  await third('online', fix());
  assert.equal(await short.cleanup(), 0);
  assert.equal(await indexed(), true);
  sockets.at(-1).disconnect();
  for (let i = 0; i < 50 && await indexed(); i++) await delay(20);
  assert.equal(await indexed(), false);
  assert.equal((await request('dashboard')).online, false);
  await request('availability', mechanic, 'PUT', { online: true, position: [77, 28] });
  assert.equal((await request('dashboard')).online, true);
  assert.equal(await indexed(), false);
  await request('availability', mechanic, 'PUT', { online: false });

  // Use the actual dashboard session against a real reconnecting socket.
  // Only the browser's GPS hardware is simulated.
  const streamSocket = client(base, {
    auth: { token: token(mechanic) }, extraHeaders: { Origin: origin },
    forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionAttempts: 3,
  });
  sockets.push(streamSocket);
  let watches = 0;
  let clears = 0;
  const statuses = [];
  const stream = startLocationSession({
    socket: streamSocket,
    geolocation: {
      watchPosition(receive) {
        const { timestamp, ...coords } = fix();
        queueMicrotask(() => receive({ coords, timestamp }));
        return ++watches;
      },
      clearWatch() { clears++; },
    },
    onStatus: (state) => statuses.push(state),
    onStop: (reason) => assert.fail(reason),
    refresh() {},
  });
  try {
    for (let i = 0; i < 100 && !statuses.at(-1)?.point; i++) await delay(30);
    assert.equal(await indexed(), true);
    streamSocket.io.engine.close();
    for (let i = 0; i < 150 && (watches < 2 || !statuses.at(-1)?.point); i++) await delay(30);
    assert.ok(statuses.some((state) => state.reconnecting));
    assert.equal(watches, 2);
    assert.equal(await indexed(), true);
  } finally {
    await stream.stop();
  }
  assert.equal(clears, 2);
  assert.equal(await indexed(), false);
  const last = await connect(mechanic);
  assert.equal((await last('online', fix())).ok, true);
  await User.updateOne({ _id: mechanic }, { $unset: { mechanicProfile: 1 } });
  assert.equal((await last('location', fix())).code, 'FORBIDDEN');
  assert.equal(await indexed(), false);
  assert.equal(await MechanicPresence.exists({ _id: mechanic }), null);
});
