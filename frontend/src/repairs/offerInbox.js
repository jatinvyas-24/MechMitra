// Only authenticated dashboard responses supply card data. Socket messages
// invalidate that snapshot and cannot add a card or extend its lifetime.
export function currentOffers(incoming, now = Date.now()) {
  const byId = new Map();
  for (const offer of incoming) {
    if (offer.offerId && !(Date.parse(offer.expiresAt) > now)) continue;
    const id = offer.offerId ?? offer._id;
    if (id && !byId.has(id)) byId.set(id, offer);
  }
  return [...byId.values()];
}

export function watchOffers(socket, refresh) {
  const seen = new Map();
  let timer;

  function connected() {
    clearTimeout(timer);
    timer = undefined;
    seen.clear();
    void refresh();
  }

  function offered(hint) {
    const now = Date.now();
    const expires = Date.parse(hint?.expiresAt);
    if (!hint?.offerId || !(expires > now) || seen.has(hint.offerId)) return;
    for (const [id, deadline] of seen) if (deadline <= now) seen.delete(id);
    seen.set(hint.offerId, expires);
    // Several offers can arrive in one Redis pipeline.
    timer ??= setTimeout(() => {
      timer = undefined;
      void refresh();
    }, 60);
  }

  socket.on("connect", connected);
  socket.on("repair:offered", offered);
  return () => {
    clearTimeout(timer);
    socket.off("connect", connected);
    socket.off("repair:offered", offered);
  };
}
