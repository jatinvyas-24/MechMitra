import assert from 'node:assert/strict';
import test from 'node:test';
import { limitFix, limitOptIn, tokenBucket } from '../src/middleware/dispatchLimits.js';
import { lagByPartition } from '../src/services/dispatchMonitor.js';
import { flushMetrics, observe } from '../src/services/dispatchMetrics.js';
import { parseRepair } from '../src/services/repairRequest.js';

test('per-account bursts replenish gradually and throttled calls do not extend the cooldown', () => {
  const acquire = tokenBucket(12, 2);
  assert.equal(acquire('a', 0), 0);
  assert.equal(acquire('a', 0), 0);
  assert.equal(acquire('a', 0), 5);
  assert.equal(acquire('b', 100), 0);
  assert.equal(acquire('a', 4200), 1);
  assert.equal(acquire('a', 5000), 0);
  assert.equal(acquire('a', 5000), 5);
});

test('lag respects retained offsets, new groups and offsets larger than safe integers', () => {
  const result = lagByPartition([
    { partition: 0, low: '20', high: '9007199254740996' },
    { partition: 1, low: '45', offset: '60' },
    { partition: 2, low: '6', high: '11' },
    { partition: 3, low: '0', high: '1' },
  ], [
    { partition: 0, offset: '9007199254740993' },
    { partition: 1, offset: '-1' },
    { partition: 3, offset: '2' },
  ]);
  assert.deepEqual(result.map((r) => r.lag), ['3', '15', '5', '0']);
  assert.deepEqual(result.map((r) => r.committed), [true, false, false, true]);
});

test('a throttled GPS stream can still re-register after a lost lease', () => {
  for (let i = 0; i < 8; i++) assert.equal(limitFix('mechanic', 0), 0);
  assert.equal(limitFix('mechanic', 0), 5);
  assert.equal(limitOptIn('mechanic', 0), 0);
  assert.equal(limitFix('other', 0), 0);
});

test('bounded dispatch histograms report outcomes and reset on flush', (t) => {
  const entries = [];
  t.mock.method(console, 'info', (entry) => entries.push(JSON.parse(entry)));
  observe('create', 201, performance.now() - 6000);
  flushMetrics();
  flushMetrics();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].event, 'dispatch.latency');
  assert.equal(entries[0].counts['create.201'].at(-1), 1);
});

test('reject unsupported Redis GEO latitude before writing a permanently unmatchable repair', () => {
  const input = { vehicleType: 'Car', serviceType: 'Battery Issue', problem: 'Battery Issue', preference: 'Normal' };
  assert.throws(() => parseRepair({ ...input, position: [77, 86] }, 'test'), { statusCode: 400 });
  assert.deepEqual(parseRepair({ ...input, position: [77, 86] }, 'legacy', { dispatch: false }).position, [77, 86]);
  assert.deepEqual(parseRepair({ ...input, position: [180, -85.05112878] }, 'test').position, [180, -85.05112878]);
});
