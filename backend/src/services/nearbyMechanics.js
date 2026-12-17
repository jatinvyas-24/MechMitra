import { randomUUID } from 'node:crypto';
import { presencePrefix, clock } from './mechanicPresence.js';

const availability = clock + `
  local geo, deadlines = KEYS[1], KEYS[2]
  local earliest = now - tonumber(ARGV[1])
  local function liveScore(key, id)
    local fields = redis.call('HMGET', key, 'owner', 'availability', 'heartbeatAt', 'lastLocationAt')
    local heartbeat, location = tonumber(fields[3]), tonumber(fields[4])
    if fields[1] and fields[1] ~= '' and fields[1] ~= 'http' and fields[2] == 'available'
      and heartbeat and heartbeat > earliest and heartbeat <= now
      and location and location > earliest and location <= now
      and tonumber(redis.call('ZSCORE', deadlines, id) or 0) > now then
      return redis.call('ZSCORE', geo, id)
    end
  end
`;

const available = availability + `
  local ids = {}
  for i = 3, #KEYS do
    local id = ARGV[i - 1]
    if liveScore(KEYS[i], id) then table.insert(ids, id) end
  end
  return ids
`;

export function availableMechanics(redis, ids, { prefix = presencePrefix, heartbeatSeconds }) {
  return redis.eval(available, {
    keys: [prefix + ':geo', prefix + ':expires', ...ids.map((id) => prefix + ':mechanic:' + id)],
    arguments: [String(heartbeatSeconds * 1000), ...ids],
  });
}

// Recheck this page against live scores and Redis time in one operation.
// The scratch GEO key never contains more than one page.
const freshPage = availability + `
  local page = KEYS[3]
  local scores = {}
  for i = 4, #KEYS do
    local id = ARGV[i + 1]
    local score = liveScore(KEYS[i], id)
    if score then
      table.insert(scores, score)
      table.insert(scores, id)
    end
  end
  if #scores == 0 then return {} end
  redis.call('ZADD', page, unpack(scores))
  redis.call('EXPIRE', page, 60)
  local ids = redis.call('GEOSEARCH', page, 'FROMLONLAT', ARGV[2], ARGV[3], 'BYRADIUS', ARGV[4], 'km')
  redis.call('DEL', page)
  return ids
`;

export async function* nearbyMechanics(redis, [longitude, latitude], {
  radiusKm, batchSize, heartbeatSeconds, prefix = presencePrefix,
}) {
  const geo = prefix + ':geo';
  const snapshot = prefix + ':search:' + randomUUID();
  const page = snapshot + ':page';
  // GEOSEARCH has no offset. Freeze the radius in Redis without COUNT, then
  // page over stable ranks even if live heartbeats change the GEO order.
  try {
    const [total] = await redis.multi()
      .geoSearchStore(snapshot, geo, { longitude, latitude }, { radius: radiusKm, unit: 'km' })
      .expire(snapshot, 120).exec();
    if (total === 0) yield { ids: [], last: true };
    for (let start = 0; start < total; start += batchSize) {
      const end = Math.min(start + batchSize, total);
      const [members] = await redis.multi().zRange(snapshot, start, end - 1).expire(snapshot, 120).exec();
      if (members.length !== end - start) throw new Error('Incomplete Redis search snapshot');
      const candidates = members.filter((id) => /^[a-f0-9]{24}$/.test(id));
      const ids = await redis.eval(freshPage, {
        keys: [geo, prefix + ':expires', page, ...candidates.map((id) => prefix + ':mechanic:' + id)],
        arguments: [String(heartbeatSeconds * 1000), String(longitude), String(latitude), String(radiusKm), ...candidates],
      });
      yield { ids, last: end === total };
    }
  } finally {
    // TTL also handles worker crashes and lost connections.
    if (redis.isReady) await redis.unlink([snapshot, page]).catch(() => {});
  }
}
