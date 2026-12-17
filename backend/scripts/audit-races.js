import assert from 'node:assert/strict';
import test from 'node:test';
import User from '../src/models/User.js';
import Repair, { activeStatuses } from '../src/models/Repair.js';
import RequestOffer from '../src/models/RequestOffer.js';
import OutboxEvent from '../src/models/OutboxEvent.js';
import { fix, id, lab, until } from './dispatch-lab.js';

test('authenticated HTTP acceptance barriers for 2, 10, 50 and 100 contenders and concurrent customers', async (t) => {
  const users = Array.from({ length: 5 }, id);
  const mechanics = Array.from({ length: 100 }, id);
  const run = await lab(t, 'races', users, mechanics);
  await Promise.all(['outbox', 'matching', 'notifications', 'expiry'].map((role) => run.launch(role)));
  const clients = [];
  async function online(count) {
    const offset = clients.length;
    const sockets = await Promise.all(mechanics.slice(offset, count).map(run.socket));
    clients.push(...sockets);
    const updates = await Promise.all(clients.map((s, i) =>
      s.timeout(8000).emitWithAck('mechanic:' + (i < offset ? 'location' : 'online'), fix())));
    assert.ok(updates.every((r) => r.availability === 'available'));
  }
  async function submit(customer, count) {
    const response = await run.post(customer);
    assert.equal(response.status, 201);
    const requestId = response.data.id;
    await until(() => Repair.exists({ _id: requestId, matchedAt: { $ne: null } }), 'matching');
    const offers = await RequestOffer.find({ requestId }).lean();
    assert.equal(offers.length, count);
    const offerIds = new Map(offers.map((o) => [String(o.mechanicId), String(o._id)]));
    const recipients = () => new Set(run.packets.filter((p) => p.requestId === requestId).map((p) => p.member));
    await until(() => recipients().size === count, 'all eligible recipients');
    assert.deepEqual(recipients(), new Set(offerIds.keys()));
    return { customer, requestId, offerIds };
  }
  async function compete(attempts) {
    await run.gate(attempts.length);
    const results = await Promise.all(attempts.map(async ([job, mechanic]) => {
      const offerId = job.offerIds.get(mechanic);
      assert.ok(offerId);
      const { status, data, ms } = await run.post(mechanic, undefined, { offerId },
        '/api/v1/requests/' + job.requestId + '/accept');
      assert.ok([200, 409].includes(status), 'Unexpected HTTP status ' + status);
      if (status === 200) {
        assert.equal(data.assignedMechanicId, mechanic);
        assert.equal(data.requestId, job.requestId);
      }
      return { job, mechanic, status, data, ms };
    }));
    assert.equal(run.api.released, attempts.length, 'All requests must reach the barrier before release');
    const winners = results.filter((r) => r.status === 200);
    const times = results.map((r) => r.ms).sort((a, b) => a - b);
    const pct = (p) => Math.round(times[Math.ceil(times.length * p) - 1]);
    console.log(JSON.stringify({ contenders: attempts.length, successes: winners.length, conflicts: attempts.length - winners.length,
      avgMs: Math.round(times.reduce((sum, n) => sum + n, 0) / times.length), p95Ms: pct(.95), p99Ms: pct(.99) }));
    return winners;
  }
  async function check(job, winner) {
    const { requestId, customer } = job;
    const repair = await Repair.findById(requestId).lean();
    assert.equal(String(repair.customer), customer);
    assert.equal(repair.status, winner ? 'accepted' : 'requested');
    assert.equal(repair.version, winner ? 2 : 1);
    assert.equal(repair.assignedMechanicId?.toString(), winner);
    assert.equal(repair.mechanic?.toString(), winner);
    assert.equal(Boolean(repair.assignedAt), Boolean(winner));
    const reservations = await User.find({ activeRequestId: requestId }).select('_id').lean();
    assert.deepEqual(reservations.map((m) => String(m._id)), winner ? [winner] : []);
    assert.equal(await RequestOffer.countDocuments({ requestId, status: 'accepted' }), Number(Boolean(winner)));
    assert.equal(await RequestOffer.countDocuments({ requestId, status: 'pending' }), job.offerIds.size - Number(Boolean(winner)));
    const events = await OutboxEvent.find({ 'event.aggregateId': requestId, 'event.eventType': 'REQUEST_ASSIGNED' }).lean();
    assert.equal(events.length, Number(Boolean(winner)));
    if (winner) {
      assert.equal(events[0].event.payload.mechanicId, winner);
      await until(() => OutboxEvent.exists({ _id: events[0]._id, synchronizedAt: { $ne: null } }), 'assignment sync');
    }
  }
  async function complete({ mechanic, job }) {
    for (const status of ['on_the_way', 'arrived', 'repairing', 'completed']) {
      const res = await run.post(mechanic, undefined, { status, amountPaise: 0, payment: 'Pending' },
        '/api/repairs/' + job.requestId + '/status');
      assert.equal(res.status, 204);
    }
    assert.equal(await User.countDocuments({ activeRequestId: job.requestId }), 0);
  }
  for (const n of [2, 10, 50, 100]) {
    await online(n);
    const job = await submit(users[0], n);
    const winners = await compete(mechanics.slice(0, n).map((m) => [job, m]));
    assert.equal(winners.length, 1);
    assert.equal(winners[0].data.replayed, false);
    await check(job, winners[0].mechanic);
    if (n === 100) {
      const repeated = await compete(Array.from({ length: 10 }, () => [job, winners[0].mechanic]));
      assert.equal(repeated.length, 10);
      assert.ok(repeated.every((r) => r.data.replayed && r.data.assignedAt === winners[0].data.assignedAt));
      await check(job, winners[0].mechanic);
    }
    await complete(winners[0]);
  }

  await online(100);
  const jobs = await Promise.all(users.map((user) => submit(user, 100)));
  const single = await compete(jobs.map((job) => [job, mechanics[0]]));
  assert.equal(single.length, 1);
  for (const job of jobs) await check(job, job === single[0].job ? mechanics[0] : undefined);
  const open = jobs.filter((job) => job !== single[0].job);
  const competition = await compete(open.flatMap((job) => mechanics.slice(1, 11).map((m) => [job, m])));
  const all = [...single, ...competition];
  assert.equal(new Set(all.map((r) => r.mechanic)).size, users.length);
  assert.equal(new Set(all.map((r) => r.job.customer)).size, users.length);
  for (const { job, mechanic } of all) await check(job, mechanic);
  assert.equal(await Repair.countDocuments({ customer: { $in: users }, status: { $in: activeStatuses } }), users.length);
  assert.equal(await User.countDocuments({ _id: { $in: mechanics }, activeRequestId: { $ne: null } }), users.length);
  console.log('Verified five concurrent customer mappings, 500 isolated offer pairs, one-job limit and 10 idempotent replays.');
});
