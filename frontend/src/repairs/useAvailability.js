import { useCallback, useEffect, useRef, useState } from "react";
import { listenForRepairs, repairSocket } from "./repairSocket";
import { useAuth } from "../auth/useAuth";
import { startLocationSession } from "./locationSession";

export function useAvailability({ refresh, data, onChange }) {
  const realtime = data?.realtimeAvailability;
  const dispatch = data?.realtimeRepairs;
  const { authenticatedRequest, accessToken, user } = useAuth();
  const key = "mechmitra.online." + user.id;
  const [tracking, setTracking] = useState(() => {
    try { return sessionStorage.getItem(key) === "yes"; } catch { return false; }
  });
  const [status, setStatus] = useState({});
  const [stopping, setStopping] = useState(false);
  const session = useRef(null);

  const stop = useCallback(async (reason = "") => {
    setStopping(true);
    setTracking(false);
    setStatus({ error: reason });
    try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    const stopped = await session.current?.stop();
    if (stopped === false && !reason) {
      setStatus({ error: "Location updates stopped. Server availability will expire automatically." });
    }
    await refresh();
    setStopping(false);
  }, [key, refresh]);

  useEffect(() => {
    if (realtime == null || !accessToken) return;
    if (!tracking) {
      if (dispatch) return listenForRepairs(accessToken, refresh, onChange);
      return;
    }
    const connection = realtime ? repairSocket(accessToken, refresh, onChange) : null;
    const stream = startLocationSession({
      socket: connection?.socket, geolocation: navigator.geolocation, refresh, onStop: stop,
      // Only installations explicitly running without Redis use the old API.
      legacy: (position) => authenticatedRequest("/api/repairs/availability", {
        method: "PUT", body: JSON.stringify({ online: Boolean(position), position }),
      }),
      onStatus: (next) => {
        setStatus(next);
        if (next.point) {
          try { sessionStorage.setItem(key, "yes"); } catch { /* Use this tab only. */ }
        }
      },
    });
    session.current = stream;
    return () => {
      connection?.unsubscribe();
      session.current = null;
      void stream.stop();
    };
  }, [tracking, realtime, dispatch, accessToken, authenticatedRequest, key, refresh, stop, onChange]);

  function start() {
    if (stopping) return;
    setStatus({});
    setTracking(true);
  }

  return { tracking, ...status, stopping, start, stop };
}
