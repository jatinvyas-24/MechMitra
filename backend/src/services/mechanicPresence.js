import { randomUUID } from 'node:crypto';
import Repair, { activeStatuses } from '../models/Repair.js';
import User from '../models/User.js';

const fields = ['longitude', 'latitude', 'accuracy', 'timestamp'];

export function validFix(fix, now = Date.now()) {
  return fix !== null && typeof fix === 'object' && Object.keys(fix).length === fields.length
    && fields.every((field) => Object.hasOwn(fix, field) && Number.isFinite(fix[field]))
    && Math.abs(fix.longitude) <= 180 && Math.abs(fix.latitude) <= 85.05112878
    && fix.accuracy > 0 && fix.accuracy <= 250
    && Number.isSafeInteger(fix.timestamp) && fix.timestamp >= now - 45000 && fix.timestamp <= now + 10000;
}

// All keys for a transition share a Redis hash slot. Use Redis time for both
// the hash deadline and the cleanup score. Device time is never a lease.
export const presencePrefix = 'mechmitra:{presence}';
export const clock = `
  local time = redis.call('TIME')
  local now = time[1] * 1000 + math.floor(time[2] / 1000)
`;

// Compare the snapshot taken BEFORE the MongoDB checks. An intervening
// disconnect, offline command, new socket or assignment invalidates the write.
const publish = clock + `
  local geo, deadlines, key = KEYS[1], KEYS[2], KEYS[3]
  local id, owner, previous, revision, ttl, state, lon, lat, accuracy, timestamp = unpack(ARGV)
  if (redis.call('HGET', key, 'revision') or '') ~= previous then return 'CONFLICT' end
  if state == 'available' then
    redis.call('GEOADD', geo, lon, lat, id)
  else
    redis.call('ZREM', geo, id)
  end
  redis.call('HSET', key, 'owner', owner, 'revision', revision, 'availability', state,
    'longitude', lon, 'latitude', lat, 'accuracy', accuracy, 'timestamp', timestamp,
    'heartbeatAt', now, 'lastLocationAt', now)
  redis.call('PEXPIREAT', key, now + ttl)
  redis.call('ZADD', deadlines, now + ttl, id)
  return 'OK'
`;

// Retain a short-lived revision even when offline to fence pending writes.
// Busy mechanics keep their private fix for the existing assigned-customer API.
const remove = `
  local geo, deadlines, key = KEYS[1], KEYS[2], KEYS[3]
  local id, owner, revision, ttl, state = unpack(ARGV)
  if owner ~= '' and redis.call('HGET', key, 'owner') ~= owner then return 0 end
  if ARGV[6] then
    local current = redis.call('HGET', key, 'revision')
    if current and (current ~= ARGV[6] or redis.call('HGET', key, 'availability') ~= 'available') then return 0 end
  end
  redis.call('ZREM', geo, id)
  if state == 'offline' then
    redis.call('ZREM', deadlines, id)
    redis.call('DEL', key)
  end
  redis.call('HSET', key, 'availability', state, 'revision', revision)
  if redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, ttl) end
  return 1
`;

// A scan followed by a separate ZREM could erase a heartbeat arriving in between.
const sweep = clock + `
  local ids = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', now, 'LIMIT', 0, 256)
  if #ids > 0 then
    redis.call('ZREM', KEYS[1], unpack(ids))
    redis.call('ZREM', KEYS[2], unpack(ids))
  end
  return #ids
`;

export function createMechanicPresence(redis, heartbeatSeconds, prefix = presencePrefix) {
  const ttl = String(heartbeatSeconds * 1000);
  const indexes = [prefix + ':geo', prefix + ':expires'];
  const key = (id) => prefix + ':mechanic:' + id;
  const keys = (id) => [...indexes, key(id)];
  const cleanup = () => redis.eval(sweep, { keys: indexes, arguments: [] });
  let timer;

  function exclude(id, owner, state) {
    return redis.eval(remove, { keys: keys(id), arguments: [String(id), owner, randomUUID(), ttl, state] });
  }

  async function offline(id, owner = '') {
    // Revocation and reservation compete on the same account. A disconnected
    // older socket cannot revoke a replacement or release an assigned job.
    const [removed] = await Promise.all([
      exclude(id, owner, 'offline'),
      User.updateOne({ _id: id, ...(owner && { presenceOwner: owner }) },
        { $unset: { presenceOwner: 1, onlineUntil: 1 } }, { timestamps: false }),
    ]);
    return removed;
  }

  async function renewSession(id, owner, mechanic, online) {
    if (!online && mechanic.onlineUntil?.getTime() > Date.now() + Number(ttl) / 2) return true;
    // Persist only the opt-in and a throttled server deadline, never the fix.
    const result = await User.updateOne({
      _id: id, emailVerified: true, 'mechanicProfile.vehicleTypes.0': { $exists: true },
      presenceOwner: online ? { $in: [mechanic.presenceOwner ?? null, null] } : owner,
    }, [{ $set: {
      presenceOwner: { $literal: owner }, onlineUntil: { $add: ['$$NOW', Number(ttl)] },
    } }], { timestamps: false, updatePipeline: true });
    return result.matchedCount === 1;
  }

  async function read(id) {
    if (!redis.isReady) return null;
    const data = await redis.hGetAll(key(id));
    if (!data.owner || !data.lastLocationAt) return null;
    return {
      position: [Number(data.longitude), Number(data.latitude)],
      availability: data.availability, lastLocationAt: Number(data.lastLocationAt),
    };
  }

  async function update(id, owner, fix, { online = false, current = () => true } = {}) {
    const legacy = owner === 'http';
    if (!legacy && !validFix(fix)) return { ok: false, code: 'INVALID_FIX' };
    const previous = await redis.hGetAll(key(id));
    if (!online && !previous.revision) return { ok: false, code: 'EXPIRED' };
    if ((!online && previous.owner !== owner) || (legacy && previous.owner && previous.owner !== owner)) {
      return { ok: false, code: 'REPLACED' };
    }
    if (!legacy && previous.owner !== 'http' && Number(previous.timestamp) >= fix.timestamp) {
      return { ok: false, code: 'STALE_FIX' };
    }
    const [mechanic, busy] = await Promise.all([
      User.findOne({ _id: id, emailVerified: true, 'mechanicProfile.vehicleTypes.0': { $exists: true } })
        .select('presenceOwner onlineUntil activeRequestId').lean(),
      Repair.exists({ mechanic: id, status: { $in: activeStatuses } }),
    ]);
    if (!mechanic) {
      await offline(id, owner);
      return { ok: false, code: 'FORBIDDEN' };
    }
    if (!online && mechanic.presenceOwner !== owner) return { ok: false, code: 'EXPIRED' };
    if (!current()) return { ok: false, code: 'OFFLINE' };
    if (!legacy && !validFix(fix)) return { ok: false, code: 'STALE_FIX' };
    const availability = busy || mechanic.activeRequestId ? 'busy' : legacy ? 'legacy' : 'available';
    const result = await redis.eval(publish, {
      keys: keys(id),
      arguments: [String(id), owner, previous.revision ?? '', randomUUID(), ttl, availability,
        String(fix.longitude), String(fix.latitude), String(fix.accuracy ?? ''), String(fix.timestamp)],
    });
    if (result !== 'OK') return { ok: false, code: result };
    if (!legacy) {
      try {
        if (!await renewSession(id, owner, mechanic, online) || !current()) {
          await offline(id, owner);
          return { ok: false, code: 'EXPIRED' };
        }
      } catch (error) {
        await offline(id, owner).catch(() => {});
        throw error;
      }
    }
    return { ok: true, availability, heartbeatSeconds };
  }

  function start() {
    if (timer) return;
    async function tick() {
      try {
        // The shared client stops after its bounded reconnect attempts. Probe
        // again later so a prolonged Redis outage doesn't require an API restart.
        if (!redis.isOpen) await redis.connect();
        // Bound each pass so a large backlog cannot monopolize Redis.
        for (let i = 0; timer && i < 8 && redis.isReady; i++) {
          if (await cleanup() < 256) break;
        }
      } catch {
        console.warn('Mechanic presence cleanup unavailable.');
      } finally {
        if (timer) timer = setTimeout(tick, redis.isReady ? 10000 : 30000).unref();
      }
    }
    timer = setTimeout(tick, 0).unref();
  }

  return {
    start, cleanup, read, update,
    offline,
    markBusy: (id) => exclude(id, '', 'busy'),
    stop() { clearTimeout(timer); timer = null; },
  };
}

// The assignment is already committed. Ignore replays after completion,
// stale sessions and newer heartbeats. A fresh heartbeat also checks MongoDB.
export async function projectAssignment(event, redis, { prefix = presencePrefix, heartbeatSeconds = 90 } = {}) {
  const { requestId, mechanicId } = event.payload;
  if (!/^[a-f0-9]{24}$/.test(requestId) || !/^[a-f0-9]{24}$/.test(mechanicId)) {
    throw new TypeError('Invalid assignment identifiers');
  }
  if (!redis.isOpen) await redis.connect();
  const key = prefix + ':mechanic:' + mechanicId;
  const [state, revision] = await redis.hmGet(key, ['availability', 'revision']);
  // A heartbeat hash can expire before the GEO sweep. Fence in-flight
  // opt-ins and clear the leftover GEO member even in this gap.
  if (state && state !== 'available') return;
  const active = await Repair.exists({
    _id: requestId, mechanic: mechanicId, assignedMechanicId: mechanicId,
    status: { $in: activeStatuses }, version: { $gte: event.aggregateVersion },
  }).readConcern('majority');
  if (!active) return;
  const removed = await redis.eval(remove, {
    keys: [prefix + ':geo', prefix + ':expires', key],
    arguments: [mechanicId, '', randomUUID(), String(heartbeatSeconds * 1000), 'busy', revision ?? ''],
  });
  // A fix that began just before commit can still publish "available". Let
  // the consumer repeat both the durable check and revision comparison.
  if (!removed && await redis.hGet(key, 'availability') === 'available') {
    throw new Error('Concurrent presence update during assignment.');
  }
}
