import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/useAuth";

export function useRepairs(view) {
  const { authenticatedRequest, user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [busy, setBusy] = useState(false);
  const version = useRef(null);
  const submitting = useRef(false);

  const refresh = useCallback(async () => {
    if (!user) return;
    const request = Symbol();
    version.current = request;
    try {
      const result = await authenticatedRequest("/api/repairs/" + view);
      if (request !== version.current) return;
      setData(result);
      setConnectionError("");
    } catch (err) {
      if (request === version.current) setConnectionError(err.message || "Could not load repairs.");
    }
  }, [authenticatedRequest, user, view]);

  useEffect(() => {
    if (!user) return;
    let timer;
    let stopped = false;
    async function poll() {
      if (!document.hidden) await refresh();
      if (!stopped) timer = window.setTimeout(poll, 5000);
    }
    function onVisible() {
      if (!document.hidden) refresh();
    }
    poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      version.current = null;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, user]);

  async function run(path, body = {}, method = "POST") {
    if (submitting.current) return false;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await authenticatedRequest("/api/repairs" + path, { method, body: JSON.stringify(body) });
      return result ?? true;
    } catch (err) {
      setError(err.message || "Could not save changes.");
      return false;
    } finally {
      await refresh();
      submitting.current = false;
      setBusy(false);
    }
  }

  return { data, busy, run, refresh, error: error || connectionError, clearError: () => setError("") };
}
