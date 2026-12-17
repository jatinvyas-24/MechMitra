import { limitFix, limitOptIn } from '../middleware/dispatchLimits.js';
import { observe } from '../services/dispatchMetrics.js';

// A location packet can refresh an opt-in, never create one. A socket that
// loses ownership cannot silently take it back with a delayed heartbeat.
export function registerPresence(socket, presence) {
  const { userId, isMechanic, expiresAt } = socket.data;
  const owner = socket.id;
  let active = false;
  let attempted = false;
  let pending = false;
  let generation = 0;

  function guard() {
    if (!isMechanic || Date.now() >= expiresAt) return 'FORBIDDEN';
    if (!presence) return 'DISABLED';
    return null;
  }

  async function update(online, fix, reply) {
    if (typeof reply !== 'function') return;
    const started = performance.now();
    function ack(result) {
      observe('location', result.ok ? 'OK' : result.code, started);
      reply(result);
    }
    const code = guard();
    if (code) return ack({ ok: false, code });
    if (pending) return ack({ ok: false, code: 'THROTTLED' });
    if (!online && !active) return ack({ ok: false, code: 'OFFLINE' });
    const retryAfter = online && !active ? limitOptIn(userId) : limitFix(userId);
    if (retryAfter) return ack({ ok: false, code: 'THROTTLED', retryAfter });
    const version = generation;
    const current = () => socket.connected && generation === version && Date.now() < expiresAt;
    attempted = true;
    pending = true;
    try {
      const result = await presence.update(userId, owner, fix, { online: online && !active, current });
      if (!current()) return ack({ ok: false, code: 'OFFLINE' });
      if (result.ok) active = true;
      if (['EXPIRED', 'REPLACED', 'FORBIDDEN'].includes(result.code)) active = false;
      ack(result);
    } catch {
      ack({ ok: false, code: 'UNAVAILABLE' });
    } finally {
      pending = false;
    }
  }

  async function stop() {
    generation++;
    active = false;
    try {
      await presence.offline(userId, owner);
      attempted = false;
      return { ok: true, availability: 'offline' };
    } catch {
      // The TTL is the fallback if Redis cannot receive the disconnect.
      return { ok: false, code: 'UNAVAILABLE' };
    }
  }

  socket.on('mechanic:online', (fix, ack) => update(true, fix, ack));
  socket.on('mechanic:location', (fix, ack) => update(false, fix, ack));
  socket.on('mechanic:offline', async (data, ack) => {
    const code = guard();
    const result = code ? { ok: false, code } : await stop();
    const reply = typeof data === 'function' ? data : ack;
    if (typeof reply === 'function') reply(result);
  });
  socket.once('disconnect', () => {
    if (active || pending || attempted) void stop();
  });
}
