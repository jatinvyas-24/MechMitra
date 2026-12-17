import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/useAuth";
import { currentOffers } from "./offerInbox";
import { createRepairSync, removeOffer } from "./repairSync";
import { listenForRepairs } from "./repairSocket";

const updates = {
  "repair:confirmed": "Assignment confirmed. Open your active repair to get started.",
  "repair:unavailable": "Another mechanic accepted this request.",
  "repair:expired": "A nearby repair request expired.",
};

export function useRepairs(view) {
  const { authenticatedRequest, user, accessToken } = useAuth();
  const [sync] = useState(createRepairSync);
  const [notice, setNotice] = useState(null);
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
      const next = sync.snapshot(view === "dashboard" ? { ...result, incoming: currentOffers(result.incoming) } : result);
      if (!next) return;
      setData(next);
      setConnectionError("");
    } catch (err) {
      if (request === version.current) setConnectionError(err.message || "Could not load repairs.");
    }
  }, [authenticatedRequest, user, view, sync]);

  const onChange = useCallback((action, hint) => {
    if (!sync.receive(action, hint)) return;
    if (view === "dashboard") {
      setData((old) => removeOffer(old, hint));
      setNotice({ message: updates[action] });
    }
    // Invalidate an older poll synchronously. Only REST supplies the job and contact details.
    void refresh();
  }, [view, refresh, sync]);

  useEffect(() => {
    if (view === "mine" && data?.realtimeRepairs && accessToken) {
      return listenForRepairs(accessToken, refresh, onChange);
    }
  }, [view, data?.realtimeRepairs, accessToken, refresh, onChange]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Expired offers disappear even during a network outage. All dashboard
  // views, including the sidebar count, share this one list.
  useEffect(() => {
    if (!data?.incoming?.length) return;
    let next = Infinity;
    for (const offer of data.incoming) {
      if (offer.offerId) next = Math.min(next, Date.parse(offer.expiresAt));
    }
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => {
      setData((old) => old && { ...old, incoming: currentOffers(old.incoming) });
    }, Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [data?.incoming]);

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

  async function send(path, body = {}, method = "POST", headers) {
    if (submitting.current) return false;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await authenticatedRequest(path, { method, headers, body: JSON.stringify(body) });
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

  const run = (path, ...args) => send("/api/repairs" + path, ...args);
  const acceptOffer = (job) => send("/api/v1/requests/" + job._id + "/accept", { offerId: job.offerId });
  return { data, busy, run, acceptOffer, refresh, onChange, notice: notice?.message,
    error: error || connectionError, clearError: () => setError("") };
}
