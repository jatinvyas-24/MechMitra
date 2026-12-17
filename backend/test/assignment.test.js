import assert from 'node:assert/strict';
import test from 'node:test';
import Repair, { activeStatuses, dispatchable } from '../src/models/Repair.js';
import User from '../src/models/User.js';
import { parseAcceptance } from '../src/services/assignment.js';
import { projectAssignment } from '../src/services/mechanicPresence.js';

const requestId = 'a'.repeat(24);
const mechanicId = 'b'.repeat(24);
const offerId = 'c'.repeat(24);
const assignment = { aggregateVersion: 2, payload: { requestId, mechanicId } };

test('acceptance takes only a request ID and optional personal offer ID', () => {
  assert.deepEqual(parseAcceptance(requestId.toUpperCase()), { requestId, offerId: undefined });
  assert.deepEqual(parseAcceptance(requestId, { offerId }), { requestId, offerId });
  for (const value of [null, true, [], 'bad', { offerId: { $ne: null } }, { offerId: '' },
    { offerId, mechanicId }, { assignedAt: new Date() }, { status: 'ASSIGNED' }]) {
    assert.throws(() => parseAcceptance(requestId, value), { statusCode: 400 });
  }
  assert.throws(() => parseAcceptance('invalid'), { statusCode: 400 });
});

test('dispatch requires an unassigned search at the exact offer version with server-side expiry', () => {
  const filter = dispatchable({ aggregateId: requestId, aggregateVersion: 1 });
  assert.deepEqual(filter, {
    _id: requestId, status: 'requested', version: 1, assignedAt: null, mechanic: null,
    assignedMechanicId: null, $expr: { $gt: ['$expiresAt', '$$NOW'] },
  });
});

test('the account never serializes its private reservation or presence session', () => {
  const account = new User({ activeRequestId: requestId, presenceOwner: 'socket', onlineUntil: new Date() });
  for (const field of ['activeRequestId', 'presenceOwner', 'onlineUntil']) {
    assert.equal(User.schema.path(field).options.select, false);
    assert.equal(field in account.toJSON(), false);
  }
});

test('busy and offline sessions ignore duplicate assignment events without any write', async () => {
  for (const state of ['busy', 'offline']) {
    await projectAssignment(assignment, { isOpen: true, hmGet: async () => [state, 'revision'] });
  }
});

test('an assignment replay after completion cannot remove an available mechanic', async (t) => {
  t.mock.method(Repair, 'exists', (filter) => {
    assert.equal(filter._id, requestId);
    assert.equal(filter.assignedMechanicId, mechanicId);
    assert.equal(filter.mechanic, mechanicId);
    assert.deepEqual(filter.status.$in, activeStatuses);
    assert.deepEqual(filter.version, { $gte: 2 });
    return { readConcern: async (level) => { assert.equal(level, 'majority'); return null; } };
  });
  await projectAssignment(assignment, { isOpen: true, hmGet: async () => ['available', 'revision'] });
});

test('a concurrent available heartbeat forces a fresh check before offset commit', async (t) => {
  t.mock.method(Repair, 'exists', () => ({ readConcern: async () => ({ _id: requestId }) }));
  const redis = {
    isOpen: true,
    hmGet: async () => ['available', 'previous'],
    eval: async (_script, options) => {
      assert.equal(options.arguments[0], mechanicId);
      assert.deepEqual(options.arguments.slice(3), ['30000', 'busy', 'previous']);
      return 0;
    },
    hGet: async () => 'available',
  };
  await assert.rejects(projectAssignment(assignment, redis, { heartbeatSeconds: 30 }), /Concurrent presence/);
  redis.hGet = async () => 'offline';
  await projectAssignment(assignment, redis, { heartbeatSeconds: 30 });
});
