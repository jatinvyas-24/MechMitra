import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import bcrypt from 'bcryptjs';
import { chromium } from 'playwright-core';
import { createServer } from '../../frontend/node_modules/vite/dist/node/index.js';
import { io } from 'socket.io-client';
import { createKafkaClient } from '../src/kafka/client.js';
import { createEventProducer } from '../src/kafka/producer.js';
import { topics } from '../src/kafka/events.js';
import User from '../src/models/User.js';
import Notification from '../src/models/Notification.js';
import PendingRegistration from '../src/models/PendingRegistration.js';
import RefreshSession from '../src/models/RefreshSession.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import Repair from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import { presencePrefix } from '../src/services/mechanicPresence.js';
import { fix, form, id, lab, until } from './dispatch-lab.js';

const password = randomUUID();
const email = (member) => member + '@example.invalid';
const mobileNumber = '9000011111';
const mechanicProfile = { vehicleTypes: ['Bike'], serviceTypes: ['Brake Problem'], serviceArea: 'Audit' };

async function registration(run, mechanic) {
  const address = email(id());
  const path = run.base + '/api/auth/' + (mechanic ? 'mechanic/' : '');
  async function send(route, data) {
    return fetch(path + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  }
  const credentials = { email: address, password };
  assert.equal(await User.exists({ email: address }), null);
  run.api.mailCode = null;
  try {
    const response = await send(mechanic ? 'signup' : 'register', {
      ...credentials, name: 'Test signup', ...(mechanic && { mobileNumber, mechanicProfile }),
    });
    assert.equal(response.status, 202);
    assert.equal(await User.exists({ email: address }), null);
    assert.ok(await PendingRegistration.exists({ email: address }));
    await until(() => run.api.mailCode, 'local mail capture', 3000);
    assert.equal((await send('verify-email', { email: address, code: 'bad' })).status, 400);
    assert.equal((await send('verify-email', { email: address, code: run.api.mailCode })).status, 200);
    assert.equal(await PendingRegistration.exists({ email: address }), null);
    const result = await send('login', credentials);
    assert.equal(result.status, 200);
    const { user, accessToken } = await result.json();
    assert.equal(Boolean(user.mechanicProfile), mechanic);
    const profile = await fetch(run.base + '/api/auth/' + (mechanic ? 'mechanic-profile' : 'profile'), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
      body: JSON.stringify({ mobileNumber, ...(mechanic && { mechanicProfile }) }),
    });
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).user.mobileNumber, mobileNumber);
    assert.equal((await fetch(run.base + '/api/auth/logout', { method: 'POST',
      headers: { Cookie: result.headers.get('set-cookie').split(';')[0] } })).status, 204);
  } finally {
    const user = await User.findOne({ email: address });
    if (user) {
      await Notification.deleteMany({ userId: user.id });
      await RefreshSession.deleteMany({ userId: user.id });
      await User.deleteOne({ _id: user.id, email: address });
    }
    await PendingRegistration.deleteMany({ email: address });
    run.api.mailCode = null;
  }
}

async function web(run, customer, mechanic, longitude) {
  const vite = await createServer({
    root: resolve('../frontend'), envDir: false, logLevel: 'error',
    define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(run.base) },
    server: { host: '127.0.0.1', port: 45173, strictPort: true, hmr: false },
  });
  let browser;
  const errors = [];
  const base = run.env.CLIENT_ORIGIN;
  const close = async () => { await browser?.close(); await vite.close(); };
  try {
    await vite.listen();
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    async function signIn(member, partner) {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 860 }, permissions: ['geolocation'],
        geolocation: { latitude: 28, longitude: partner ? longitude : 77, accuracy: 10 },
      });
      // Avoid any public map, geocoding, analytics or font requests.
      await context.route('**/*', (route) => {
        const target = new URL(route.request().url());
        return [run.base, base].includes(target.origin) ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', (err) => errors.push(err.name));
      await page.goto(base + (partner ? '/mechanic/login' : '/login'));
      await page.locator('input[name="email"]').fill(email(member));
      await page.locator('input[name="password"]').fill(password);
      await page.locator('form button[type="submit"]').click();
      await page.waitForURL(base + (partner ? '/mechanic/dashboard' : '/'));
      if (partner) {
        await page.getByRole('switch').click();
        await until(async () => (await run.redis.zScore(presencePrefix + ':geo', member)) != null, 'browser opt-in', 12000);
      } else {
        await page.goto(base + '/request');
        await page.locator('#problemType').waitFor();
      }
      return page;
    }
    const driver = await signIn(customer, false);
    const dashboard = await signIn(mechanic, true);
    return { driver, dashboard, errors, close };
  } catch (error) {
    await close();
    throw error;
  }
}

test('React to Kafka to React with five customers and 22 mechanics across seven groups', async (t) => {
  const customers = Array.from({ length: 5 }, id);
  const mechanics = Array.from({ length: 22 }, id);
  const near = mechanics.slice(0, 10);
  const far = mechanics.slice(10, 13);
  const offline = mechanics.slice(13, 15);
  const busy = mechanics.slice(15, 17);
  const stale = mechanics.slice(17, 19);
  const car = mechanics.slice(19, 21);
  const unverified = mechanics[21];
  const run = await lab(t, 'audit', customers, mechanics, Object.fromEntries(car.map((m) => [m, { vehicleTypes: ['Car'] }])));
  const { redis, tokens, packets, env, base } = run;
  const key = (m) => presencePrefix + ':mechanic:' + m;
  const online = (m) => redis.zScore(presencePrefix + ':geo', m);
  const read = async (member, path) => fetch(base + '/api/repairs/' + path, {
    headers: { Authorization: 'Bearer ' + tokens.get(member) },
  });
  await registration(run, false);
  await registration(run, true);
  console.log('Customer and mechanic signup, verification gates, login, profile and logout passed.');
  await User.updateMany({ _id: { $in: [customers[0], near[0]] } },
    { $set: { passwordHash: await bcrypt.hash(password, 6), mobileNumber } });
  await User.updateOne({ _id: unverified }, { $set: { emailVerified: false } });
  for (const [i, member] of busy.entries()) {
    const job = await Repair.create({ ...form, customer: customers[i + 3], status: 'accepted',
      mechanic: member, assignedMechanicId: member, assignedAt: new Date() });
    await User.updateOne({ _id: member }, { $set: { activeRequestId: job._id } });
  }
  const denied = io(base, { autoConnect: false, transports: ['websocket'], extraHeaders: { Origin: env.CLIENT_ORIGIN },
    auth: { token: tokens.get(unverified) }, reconnection: false });
  denied.connect();
  const [rejection] = await once(denied, 'connect_error', { signal: AbortSignal.timeout(5000) });
  denied.disconnect();
  assert.equal(rejection.message, 'Unauthorized');
  const workers = await Promise.all(['outbox', 'matching', 'notifications', 'expiry'].map((role) => run.launch(role)));
  const producer = createEventProducer(createKafkaClient(run.config.kafka));
  const ui = await web(run, customers[0], near[0], 77.004);
  const { driver, dashboard } = ui;
  const received = [];
  const sockets = new Map();
  try {
    await producer.connect();
    for (const m of [...mechanics.slice(0, 21), ...customers]) {
      const socket = await run.socket(m);
      sockets.set(m, socket);
      socket.onAny((action, data) => received.push({ member: m, action, data }));
    }
    const send = (m, event, data) => sockets.get(m).timeout(5000).emitWithAck('mechanic:' + event, data);
    const coords = new Map(mechanics.map((m, i) => [m, 77 + (far.includes(m) ? 0.060 + (i - 10) * 0.02 : .004 * (i % 10 + 1))]));
    assert.equal((await send(customers[0], 'online', fix())).code, 'FORBIDDEN');
    assert.equal((await send(offline[0], 'online', fix(181))).code, 'INVALID_FIX');
    assert.ok((await send(offline[0], 'online', fix())).ok);
    assert.ok((await send(offline[0], 'offline', {})).ok);
    await Promise.all(mechanics.slice(1, 21).filter((m) => !offline.includes(m)).map(async (m) => {
      const result = await send(m, 'online', fix(coords.get(m)));
      assert.equal(result.availability, busy.includes(m) ? 'busy' : 'available');
    }));
    for (const m of stale) await redis.hSet(key(m), { heartbeatAt: '1', lastLocationAt: '1' });
    for (const m of [...busy, ...offline]) assert.equal(await online(m), null);
    const distances = [];
    for (const m of [...near, ...far]) {
      const [point] = await redis.geoPos(presencePrefix + ':geo', m);
      assert.ok(Math.abs(point.longitude - coords.get(m)) < .00001 && Math.abs(point.latitude - 28) < .00001);
      const km = 12742 * Math.asin(Math.cos(28 * Math.PI / 180) * Math.sin((coords.get(m) - 77) * Math.PI / 360));
      assert.equal(km < 5, near.includes(m));
      distances.push(Number(km.toFixed(3)));
    }
    const before = await User.findById(near[1]).select('onlineUntil').lean();
    const heartbeat = Number(await redis.hGet(key(near[1]), 'heartbeatAt'));
    for (let n = 0; n < 3; n++) {
      await sleep(8);
      assert.ok((await send(near[1], 'location', fix(coords.get(near[1])))).ok);
    }
    assert.ok(Number(await redis.hGet(key(near[1]), 'heartbeatAt')) > heartbeat);
    assert.deepEqual((await User.findById(near[1]).select('onlineUntil').lean()).onlineUntil, before.onlineUntil);
    console.log('Redis longitude/latitude and expected distances in km:', JSON.stringify(distances));

    const submit = driver.getByRole('button', { name: 'Find Nearby Mechanics' });
    await submit.click();
    await driver.locator('#problemType-error').waitFor();
    await driver.locator('input[value="Bike"]').check();
    await driver.locator('#problemType').selectOption('Other');
    await submit.click();
    await driver.locator('#otherProblem-error').waitFor();
    await driver.locator('#problemType').selectOption(form.serviceType);
    await driver.locator('#description').fill('Roadside audit 9000011111');
    await driver.getByRole('button', { name: 'Get Current Location' }).click();
    await driver.getByRole('button', { name: 'Refresh Location' }).waitFor();
    const response = driver.waitForResponse((res) => res.url() === base + '/api/repairs' && res.request().method() === 'POST');
    await submit.click();
    const created = await response;
    assert.equal(created.status(), 201);
    const requestId = (await created.json()).id;
    const accept = dashboard.getByRole('button', { name: 'Accept', exact: true });
    await accept.waitFor();
    await until(() => packets.length >= 10, 'ten private notifications');
    const job = await Repair.findById(requestId).select('+location +matchedAt').lean();
    assert.deepEqual(job.location, { type: 'Point', coordinates: [77, 28] });
    assert.equal(String(job.customer), customers[0]);
    const offers = await RequestOffer.find({ requestId }).lean();
    assert.equal(offers.length, 10);
    assert.deepEqual(new Set(offers.map((o) => String(o.mechanicId))), new Set(near));
    assert.deepEqual(new Set(packets.map((p) => p.member)), new Set(near));
    assert.ok(packets.every((p) => p.requestId === requestId && p.requestVersion === 1));
    const row = await OutboxEvent.findOne({ 'event.eventId': 'request-created:' + requestId }).lean();
    const ingress = run.measurements.find((p) => p.kind === 'ingress').at;
    const ack = run.measurements.find((p) => p.kind === 'ack' && p.rows.includes(String(row._id))).at;
    const matched = run.measurements.find((p) => p.kind === 'matched' && p.id === requestId).at;
    const deliveries = packets.map((p) => performance.timeOrigin + p.at);
    const first = Math.min(...deliveries);
    const last = Math.max(...deliveries);
    console.log('FLOW_MS', JSON.stringify({ apiIngressToKafkaAck: ack - ingress, createdToAck: ack - job.createdAt.getTime(),
      ackToMatchedCommit: matched - ack,
      matchToFirst: first - matched, matchToLast: last - matched, endToEndFirst: first - ingress,
      endToEndLast: last - ingress, spread: last - first }));
    assert.equal((await read(customers[1], requestId + '/photos')).status, 404);
    const card = (await (await read(near[2], 'dashboard')).json()).incoming[0];
    assert.ok(!JSON.stringify(card).includes(mobileNumber));
    for (const field of ['position', 'location', 'customer', 'photos']) assert.equal(field in card, false);
    const offered = await OutboxEvent.findOne({ 'event.aggregateId': requestId, 'event.payload.recipientId': near[0] });
    await producer.publish(row.event);
    await producer.publish(offered.event);
    await until(() => packets.length > 10, 'duplicate physical offer');
    assert.equal(await accept.count(), 1);
    assert.equal(await RequestOffer.countDocuments({ requestId }), 10);
    console.log('Browser sent valid request. Exactly 10 eligible IDs matched, duplicate delivery left a single card.');
    await driver.context().setOffline(true);
    const accepted = dashboard.waitForResponse((res) => res.url().endsWith('/' + requestId + '/accept') && res.request().method() === 'POST');
    await accept.click();
    assert.equal((await accepted).status(), 200);
    await dashboard.getByRole('button', { name: 'Start trip' }).waitFor();
    await driver.context().setOffline(false);
    await driver.getByText('Mechanic assigned', { exact: true }).waitFor();
    await driver.getByText('Your mechanic', { exact: true }).waitFor();
    const messages = (action) => received.filter((r) => r.action === action && r.data.requestId === requestId);
    await until(() => messages('repair:unavailable').length === 9, 'loser messages');
    assert.deepEqual(messages('repair:assigned').map((r) => r.member), [customers[0]]);
    assert.equal(messages('repair:assigned')[0].data.mechanic._id, near[0]);
    assert.deepEqual(messages('repair:confirmed').map((r) => r.member), [near[0]]);
    assert.deepEqual(new Set(messages('repair:unavailable').map((r) => r.member)), new Set(near.slice(1)));
    assert.ok(messages('repair:unavailable').every((r) => !r.data.mechanic));
    assert.equal(await online(near[0]), null);
    assert.equal((await read(near[1], requestId + '/photos')).status, 404);
    assert.equal((await read(customers[1], requestId + '/photos')).status, 404);
    const tries = packets.length;
    await producer.publish(offered.event);
    await producer.publish(row.event);
    await until(async () => (await run.lag()).every((n) => n === 0), 'late event drain');
    assert.equal(packets.length, tries);
    assert.equal((await (await read(near[1], 'dashboard')).json()).incoming.length, 0);
    await driver.reload();
    await driver.getByText('Mechanic assigned', { exact: true }).waitFor();
    await dashboard.reload();
    await dashboard.getByRole('button', { name: 'Start trip' }).waitFor();
    console.log('Real React accept, user network interruption, refresh, three room payloads and late delivery passed.');

    const group = env.NOTIFICATION_GROUP_ID;
    const members = async () => (await run.admin.describeGroups([group])).groups[0];
    const replacement = await run.launch('notifications');
    await until(async () => (await members()).members.length === 2, 'two consumer members');
    await run.stop(workers[2]);
    await until(async () => (await members()).members.length === 1 && (await members()).state === 'Stable', 'rebalance');
    assert.ok(!replacement.closed);
    // Leave a real offer in Kafka while the whole group is down.
    await run.stop(replacement, true);
    await run.restartApi();
    await until(async () => (await fetch(base + '/api/health/ready')).ok, 'API restart');
    const customerView = await (await read(customers[0], 'mine')).json();
    const mechanicView = await (await read(near[0], 'dashboard')).json();
    assert.equal(customerView.job._id, requestId);
    assert.equal(mechanicView.active._id, requestId);
    assert.equal(customerView.job.version, mechanicView.active.version);
    const after = await run.socket(near[1]);
    sockets.set(near[1], after);
    assert.equal((await send(near[1], 'online', fix(coords.get(near[1])))).availability, 'available');
    const next = await run.post(customers[1]);
    assert.equal(next.status, 201);
    await until(async () => (await run.lag())[1] > 0, 'queued offer with no live consumer');
    assert.ok(!packets.some((p) => p.requestId === next.data.id));
    await run.launch('notifications');
    await until(() => packets.some((p) => p.requestId === next.data.id && p.member === near[1]), 'new worker delivery');
    await until(async () => (await run.lag()).every((n) => n === 0), 'notification restart catch-up');
    assert.equal(await RequestOffer.countDocuments({ requestId: next.data.id, mechanicId: near[0] }), 0);
    assert.equal(await RequestOffer.countDocuments({ requestId: next.data.id, mechanicId: near[1] }), 1);
    assert.ok((await run.admin.listTopics()).includes(topics.requests));
    assert.deepEqual(ui.errors, []);
    console.log('Notification rebalance, API restart, worker crash, queued offer and restart catch-up passed.');
  } finally {
    await producer.disconnect();
    await ui.close();
  }
});
