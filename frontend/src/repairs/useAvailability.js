import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/useAuth";

export function useAvailability(refresh) {
  const { authenticatedRequest, user } = useAuth();
  const key = "mechmitra.online." + user.id;
  const [tracking, setTracking] = useState(() => {
    try { return sessionStorage.getItem(key) === "yes"; } catch { return false; }
  });
  const [point, setPoint] = useState(null);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const pending = useRef(null);
  const enabled = useRef(tracking);

  const publish = useCallback((position) => authenticatedRequest("/api/repairs/availability", {
    method: "PUT", body: JSON.stringify({ online: Boolean(position), position }),
  }), [authenticatedRequest]);

  const stop = useCallback(async (reason = "") => {
    enabled.current = false;
    setStopping(true);
    setTracking(false);
    setPoint(null);
    setError(reason);
    try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    try {
      await pending.current?.catch(() => {});
      await publish(null);
      await refresh();
    } catch {
      setError("Location updates stopped. Online status will expire within 90 seconds.");
    } finally {
      setStopping(false);
    }
  }, [key, publish, refresh]);

  useEffect(() => {
    if (!tracking) return;
    let disposed = false;
    let watchId;
    let latest;
    let lastSent = 0;
    async function send() {
      if (disposed || !enabled.current || !latest || pending.current || Date.now() - lastSent < 4000) return;
      const position = latest;
      const first = !lastSent;
      lastSent = Date.now();
      try {
        pending.current = publish(position);
        await pending.current;
        if (disposed || !enabled.current) return;
        setPoint(position);
        try { sessionStorage.setItem(key, "yes"); } catch { /* Use the current tab only. */ }
        if (first) refresh();
      } catch {
        if (!disposed) stop("Location could not be updated. Check your connection and go online again.");
      } finally {
        pending.current = null;
      }
    }
    function fail(error) {
      if (disposed || !enabled.current) return;
      stop(error?.code === 1 ? "Allow location access to go online." : "Location unavailable. Check GPS and try again.");
    }
    const options = { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 };
    function update({ coords }) {
      latest = [coords.longitude, coords.latitude];
      send();
    }
    try {
      watchId = navigator.geolocation.watchPosition(update, fail, options);
    } catch {
      queueMicrotask(fail);
    }
    // Stationary devices may not trigger the watcher. Refresh with a new fix.
    const heartbeat = window.setInterval(() => {
      if (Date.now() - lastSent < 20000) return;
      try {
        navigator.geolocation.getCurrentPosition(update, fail, options);
      } catch {
        fail();
      }
    }, 30000);
    return () => {
      disposed = true;
      window.clearInterval(heartbeat);
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
    };
  }, [tracking, key, publish, refresh, stop]);

  function start() {
    setError("");
    enabled.current = true;
    setTracking(true);
  }
  return { tracking, point, error, stopping, start, stop };
}
