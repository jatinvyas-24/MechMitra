import { io } from "socket.io-client";
import { API_BASE_URL } from "../auth/authApi";
import { watchOffers } from "./offerInbox";
import { watchRepairState } from "./repairSync";

export function repairSocket(accessToken, refresh, onChange) {
  const socket = io(API_BASE_URL, {
    autoConnect: false, auth: { token: accessToken }, forceNew: true,
    reconnectionAttempts: 8, reconnectionDelayMax: 10000, timeout: 8000,
  });
  // watchOffers also reloads authoritative state on every connection.
  const stopOffers = watchOffers(socket, refresh);
  const stopState = watchRepairState(socket, onChange);
  return {
    socket,
    unsubscribe() {
      stopOffers();
      stopState();
    },
  };
}

// A customer or an offline dashboard can receive updates without sending GPS.
export function listenForRepairs(accessToken, refresh, onChange) {
  const { socket, unsubscribe } = repairSocket(accessToken, refresh, onChange);
  function disconnected(reason) {
    if (reason === "io server disconnect") void refresh();
  }
  socket.on("disconnect", disconnected);
  socket.connect();
  return () => {
    socket.off("disconnect", disconnected);
    unsubscribe();
    socket.disconnect();
  };
}
