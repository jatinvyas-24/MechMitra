import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { io as client } from 'socket.io-client';
import app from '../src/app.js';
import User from '../src/models/User.js';
import { attachSocketServer } from '../src/config/socket.js';

const origin = 'http://localhost:5173';
const customer = '111111111111111111111111';
const mechanic = '222222222222222222222222';
const unverified = '333333333333333333333333';
const secret = randomBytes(48).toString('hex');

function token(subject, expiresIn = 60) {
  return jwt.sign({ tokenUse: 'access' }, secret, {
    algorithm: 'HS256', issuer: 'mechmitra-api', audience: 'mechmitra-client', subject, expiresIn,
  });
}

test('Socket.IO verifies the account, limits rooms and disconnects expired sessions', async (t) => {
  const previous = process.env.ACCESS_TOKEN_SECRET;
  process.env.ACCESS_TOKEN_SECRET = secret;
  t.mock.method(User, 'findById', (id) => ({
    async select() {
      if (![customer, mechanic, unverified].includes(id)) return null;
      return { id, emailVerified: id !== unverified, mechanicProfile: id === mechanic ? {} : undefined };
    },
  }));
  const server = createServer(app);
  const io = attachSocketServer(server, origin);
  app.locals.io = io;
  const sockets = [];
  t.after(async () => {
    sockets.forEach((socket) => socket.close());
    await io.close();
    if (previous === undefined) delete process.env.ACCESS_TOKEN_SECRET;
    else process.env.ACCESS_TOKEN_SECRET = previous;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  function connect(auth, headers = {}) {
    const socket = client(base, {
      auth, transports: ['websocket'], extraHeaders: { Origin: origin, ...headers },
      forceNew: true, reconnection: false, timeout: 2500,
    });
    sockets.push(socket);
    return socket;
  }
  for (const value of [undefined, 'invalid', token(customer, -1), token(unverified), token('444444444444444444444444')]) {
    const [error] = await once(connect({ token: value }), 'connect_error', { signal: AbortSignal.timeout(4000) });
    assert.equal(error.message, 'Unauthorized');
  }
  await once(connect({ token: token(customer) }, { Origin: 'https://untrusted.invalid' }),
    'connect_error', { signal: AbortSignal.timeout(4000) });
  const first = connect({ token: token(customer), userId: mechanic, role: 'mechanic' });
  await once(first, 'connect', { signal: AbortSignal.timeout(4000) });
  first.emit('join', 'mechanic:' + mechanic);
  const second = connect({}, { Authorization: 'Bearer ' + token(mechanic, 2) });
  await once(second, 'connect', { signal: AbortSignal.timeout(4000) });
  assert.deepEqual([...io.sockets.sockets.get(first.id).rooms].sort(), [first.id, 'user:' + customer].sort());
  assert.deepEqual([...io.sockets.sockets.get(second.id).rooms].sort(),
    [second.id, 'user:' + mechanic, 'mechanic:' + mechanic].sort());
  const [reason] = await once(second, 'disconnect', { signal: AbortSignal.timeout(4000) });
  assert.equal(reason, 'io server disconnect');

  const health = await fetch(base + '/api/health');
  assert.deepEqual(await health.json(), { status: 'ok', database: 'disconnected' });
  assert.equal((await fetch(base + '/api/health/ready')).status, 503);
  app.locals.infrastructure = { readiness: async () => ({ ready: true, checks: { mongodb: true } }) };
  assert.equal((await fetch(base + '/api/health/ready')).status, 200);
  app.locals.draining = true;
  assert.equal((await fetch(base + '/api/health/ready')).status, 503);
});
