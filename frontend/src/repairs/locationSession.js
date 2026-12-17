// One opt-in owns one watcher. Drop callbacks from old watches after reconnect,
// including getCurrentPosition callbacks which browsers cannot cancel.
export function startLocationSession({ socket, geolocation, legacy, onStatus, onStop, refresh }) {
  const interval = socket ? 20000 : 30000;
  const options = { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 };
  let closed = false;
  let registered = false;
  let stopPromise;
  let watchId;
  let timer;
  let deadline;
  let pending;
  let generation = 0;

  function clear() {
    generation++;
    clearTimeout(timer);
    clearTimeout(deadline);
    if (watchId != null) geolocation.clearWatch(watchId);
    watchId = undefined;
    registered = false;
  }

  function watch() {
    if (closed) return;
    clear();
    const version = generation;
    const current = () => !closed && version === generation;
    let latest;
    let sent = false;
    let lastTimestamp = 0;

    function fail(error) {
      if (!current()) return;
      if (error?.code === 1) return onStop("Allow location access to go online.");
      onStatus({ error: "Location unavailable. Check GPS and location permissions. Retrying…" });
    }

    async function send(fix) {
      lastTimestamp = fix.timestamp;
      const point = [fix.longitude, fix.latitude];
      const first = !registered;
      try {
        pending = socket
          ? socket.timeout(6000).emitWithAck(first ? "mechanic:online" : "mechanic:location", fix)
          : legacy(point).then(() => ({ ok: true }));
        const result = await pending;
        if (!current()) return;
        if (result.ok) {
          registered = true;
          clearTimeout(deadline);
          deadline = setTimeout(() => {
            if (current()) onStatus({ reconnecting: true });
          }, (result.heartbeatSeconds ?? 90) * 1000);
          onStatus({ point, busy: result.availability === "busy" });
          if (first) refresh();
        } else if (result.code === "REPLACED" || result.code === "OFFLINE") {
          onStop("Availability changed in another session. Go online here to resume.");
        } else if (result.code === "FORBIDDEN" || result.code === "DISABLED") {
          onStop("Mechanic availability is unavailable. Refresh your dashboard.");
        } else if (result.code === "INVALID_FIX" || result.code === "STALE_FIX") {
          onStatus({ error: "Waiting for a recent, accurate location. Check your device clock and GPS." });
        } else {
          if (result.code === "EXPIRED") registered = false;
          onStatus({ reconnecting: true });
        }
      } catch {
        if (current()) onStatus({ reconnecting: true });
      }
    }

    function receive({ coords, timestamp }) {
      timestamp = Math.trunc(timestamp);
      if (!current() || timestamp <= lastTimestamp) return;
      if (!latest || timestamp > latest.timestamp) {
        latest = { longitude: coords.longitude, latitude: coords.latitude, accuracy: coords.accuracy, timestamp };
      }
      if (!sent) {
        sent = true;
        clearTimeout(timer);
        timer = setTimeout(tick, interval);
        void send(latest);
      }
    }

    function tick() {
      if (!current()) return;
      sent = false;
      timer = setTimeout(tick, interval);
      // A stationary device may never fire watchPosition again. Never stamp
      // an old coordinate with a new time just to keep a lease alive.
      if (latest && latest.timestamp > lastTimestamp && Date.now() - latest.timestamp < interval) {
        receive({ coords: latest, timestamp: latest.timestamp });
      } else {
        try { geolocation.getCurrentPosition(receive, fail, options); } catch { fail(); }
      }
    }

    try {
      timer = setTimeout(tick, interval);
      watchId = geolocation.watchPosition(receive, fail, options);
    } catch {
      queueMicrotask(() => { if (current()) onStop("Location access requires HTTPS or localhost."); });
    }
  }

  function interrupted() {
    if (closed) return;
    clear();
    onStatus({ reconnecting: true });
  }

  async function renew() {
    interrupted();
    if (closed) return;
    const version = generation;
    // The existing authenticated request refreshes an expired JWT, after which
    // React replaces this session with a connection using the new token.
    await refresh();
    if (closed || generation !== version) return;
    timer = setTimeout(() => {
      if (!closed && generation === version) onStop("Session interrupted. Go online again to resume.");
    }, 3000);
  }

  const disconnected = (reason) => reason === "io server disconnect" ? renew() : interrupted();
  const failed = () => socket.active ? interrupted() : renew();
  const exhausted = () => { if (!closed) onStop("Connection lost. Go online again when reconnected."); };

  if (!geolocation) {
    queueMicrotask(() => { if (!closed) onStop("Location access requires HTTPS or localhost."); });
  } else if (socket) {
    socket.on("connect", watch);
    socket.on("disconnect", disconnected);
    socket.on("connect_error", failed);
    socket.io.on("reconnect_failed", exhausted);
    socket.connect();
  } else {
    watch();
  }

  async function close() {
    closed = true;
    clear();
    if (socket) {
      socket.off("connect", watch);
      socket.off("disconnect", disconnected);
      socket.off("connect_error", failed);
      socket.io.off("reconnect_failed", exhausted);
      try {
        if (!socket.connected) return false;
        const result = await socket.timeout(3500).emitWithAck("mechanic:offline", {});
        return result.ok;
      } catch {
        return false;
      } finally {
        socket.disconnect();
      }
    }
    try {
      if (!pending) return true;
      await pending.catch(() => {});
      await legacy(null);
      return true;
    } catch {
      return false;
    }
  }

  return { stop: () => stopPromise ??= close() };
}
