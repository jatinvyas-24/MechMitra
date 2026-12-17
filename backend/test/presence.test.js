import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { infrastructureConfig } from '../src/config/infrastructure.js';
import { validFix } from '../src/services/mechanicPresence.js';
import { registerPresence } from '../src/sockets/mechanicPresence.js';

const now = Date.now();
const fix = { longitude: 77.2, latitude: 28.6, accuracy: 15, timestamp: now };

test('Redis presence works independently of Kafka and validates TTL', () => {
  const settings = { MECHANIC_PRESENCE_ENABLED: 'true', REDIS_URL: 'redis://127.0.0.1:16379' };
  const config = infrastructureConfig(settings);
  assert.equal(config.enabled, false);
  assert.equal(config.kafka, undefined);
  assert.equal(config.redisUrl, settings.REDIS_URL);
  assert.equal(config.heartbeatSeconds, 90);
  assert.equal(infrastructureConfig({ ...settings, MECHANIC_HEARTBEAT_TTL_SECONDS: '120' }).heartbeatSeconds, 120);
  for (const ttl of ['0', '44', '601', 'x', '90.5']) {
    assert.throws(() => infrastructureConfig({ ...settings, MECHANIC_HEARTBEAT_TTL_SECONDS: ttl }));
  }
  assert.throws(() => infrastructureConfig({ ...settings, REDIS_URL: undefined }));
  assert.throws(() => infrastructureConfig({ ...settings, NODE_ENV: 'production' }));
});

test('only precise, recent, GEO-compatible numeric fixes are valid', () => {
  assert.equal(validFix(fix, now), true);
  assert.equal(validFix({ ...fix, latitude: 0, longitude: 0 }, now), true);
  for (const patch of [
    { latitude: -86 }, { latitude: NaN }, { longitude: '77' }, { longitude: 181 },
    { accuracy: 0 }, { accuracy: -1 }, { accuracy: 251 }, { accuracy: Infinity },
    { timestamp: now + 10001 }, { timestamp: now - 45001 }, { timestamp: now + 0.1 },
    { timestamp: undefined }, { userId: 'spoofed' }, { availability: 'available' },
  ]) assert.equal(validFix({ ...fix, ...patch }, now), false);
  assert.ok(!validFix(null, now));
});

test('offline invalidates a pending socket update, including an initial opt-in', async () => {
  const socket = new EventEmitter();
  socket.connected = true;
  socket.id = 'owner';
  socket.data = { userId: 'user', isMechanic: true, expiresAt: Date.now() + 30000 };
  let finish;
  const store = {
    update(id, owner, data, { current }) {
      assert.equal(id, 'user');
      assert.equal(owner, socket.id);
      assert.equal(data, fix);
      return new Promise((resolve) => { finish = () => resolve({ ok: current() }); });
    },
    async offline() {},
  };
  registerPresence(socket, store);
  const emit = (event) => new Promise((ack) => socket.emit('mechanic:' + event, fix, ack));
  const pending = emit('online');
  assert.equal((await emit('location')).code, 'THROTTLED');
  assert.equal((await emit('offline')).ok, true);
  finish();
  assert.equal((await pending).code, 'OFFLINE');
  assert.equal((await emit('location')).code, 'OFFLINE');
});
