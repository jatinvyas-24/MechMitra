const actions = ["repair:assigned", "repair:confirmed", "repair:unavailable", "repair:expired"];

// The same request can appear in a poll, a socket replay and a reconnect
// response. Keep recent closed versions across reconnects and token renewals.
export function createRepairSync() {
  const versions = new Map();
  function remember(id, version, eventId) {
    const current = versions.get(id);
    if (current && (current.version > version || (current.version === version && !eventId))) return;
    versions.delete(id);
    versions.set(id, { version, eventId });
    if (versions.size > 1000) versions.delete(versions.keys().next().value);
  }

  function snapshot(data) {
    for (const job of [data.job, data.active]) {
      if (!job?._id || !Number.isSafeInteger(job.version)) continue;
      if (versions.get(job._id)?.version > job.version) return null;
      remember(job._id, job.version);
    }
    if (!data.incoming) return data;
    return { ...data, incoming: data.incoming.filter((card) => {
      if (!card.offerId) return true;
      const known = versions.get(card._id);
      if (known && (known.version > card.requestVersion
        || (known.eventId && known.version === card.requestVersion))) return false;
      remember(card._id, card.requestVersion);
      return true;
    }) };
  }

  function receive(action, hint) {
    const { eventId, requestId, requestVersion } = hint ?? {};
    const prefix = action === "repair:expired" ? "request-expired:" : "request-assigned:";
    if (!actions.includes(action) || !requestId || eventId !== prefix + requestId
      || !Number.isSafeInteger(requestVersion) || requestVersion < 2) return false;
    const previous = versions.get(requestId);
    if (previous && (previous.eventId === eventId || previous.version > requestVersion
      || (previous.version === requestVersion && action !== "repair:confirmed"))) return false;
    remember(requestId, requestVersion, eventId);
    return true;
  }
  return { snapshot, receive };
}

export function removeOffer(data, { requestId, requestVersion }) {
  if (!data?.incoming) return data;
  return { ...data, incoming: data.incoming.filter((card) =>
    card._id !== requestId || card.requestVersion >= requestVersion) };
}

export function watchRepairState(socket, onChange) {
  const listeners = actions.map((action) => {
    const listener = (hint) => onChange(action, hint);
    socket.on(action, listener);
    return () => socket.off(action, listener);
  });
  return () => listeners.forEach((remove) => remove());
}
