import { createRealtimeChannel, supabase } from "./supabase.service";

export const SIGNALING_EVENTS = {
  OFFER: "offer",
  ANSWER: "answer",
  ICE_CANDIDATE: "ice-candidate",
  ICE_RESTART_REQUEST: "ice-restart-request",
  HANGUP: "hangup",
  ACK: "message-ack",
};

const CHANNEL_PREFIX = "call:";

const log = (callbacks, message, level = "info") => {
  callbacks.onLog?.({
    id: `${Date.now()}-${Math.random()}`,
    time: new Date().toLocaleTimeString(),
    level,
    message,
  });
};

const getPresenceList = (channel) => {
  const presenceState = channel.presenceState();
  return Object.values(presenceState).flat();
};

const notifyPresenceChange = (channel, callbacks, peerId, event) => {
  const presences = getPresenceList(channel);

  const self = presences.find((presence) => presence.peerId === peerId);

  const remotePeers = presences.filter(
    (presence) => presence.peerId !== peerId,
  );

  callbacks.onPresenceChange?.({
    event,
    self: self || null,
    peers: remotePeers,
  });

  const remoteRoles = remotePeers.map((peer) => peer.role).join(", ");

  log(
    callbacks,
    `Presence ${event}: ${
      remotePeers.length
        ? `Remote peers: ${remoteRoles}`
        : "No remote peer online"
    }`,
  );
};

export const connectToSignalingRoom = (roomId, callbacks = {}) => {
  if (!roomId?.trim()) {
    throw new Error("ROOM_ID_REQUIRED");
  }

  if (!["offerer", "answerer"].includes(callbacks.role)) {
    throw new Error("INVALID_PEER_ROLE");
  }

  const peerId = crypto.randomUUID();

  const topic = `${CHANNEL_PREFIX}${roomId}`;
  const channel = createRealtimeChannel(topic);

  log(callbacks, `Creating channel: ${topic}`);

  const eventHandlers = {
    [SIGNALING_EVENTS.OFFER]: callbacks.onOffer,
    [SIGNALING_EVENTS.ANSWER]: callbacks.onAnswer,
    [SIGNALING_EVENTS.ICE_CANDIDATE]: callbacks.onIceCandidate,
    [SIGNALING_EVENTS.ICE_RESTART_REQUEST]: callbacks.onIceRestartRequest,
    [SIGNALING_EVENTS.HANGUP]: callbacks.onHangup,
    [SIGNALING_EVENTS.ACK]: callbacks.onAck,
  };

  Object.entries(eventHandlers).forEach(([event, handler]) => {
    if (typeof handler !== "function") return;

    channel.on("broadcast", { event }, async ({ payload }) => {
      const details = [];

      if (payload?.reason) details.push(`reason: ${payload.reason}`);
      if (payload?.trigger) details.push(`trigger: ${payload.trigger}`);
      if (payload?.messageId) {
        details.push(`messageId: ${payload.messageId}`);
      }

      log(
        callbacks,
        `Received ${event}${details.length ? ` (${details.join(", ")})` : ""}`,
      );

      try {
        await handler(payload);
      } catch (err) {
        log(
          callbacks,
          `${event} handler failed: ${err.message || err}`,
          "error",
        );
      }
    });
  });

  channel
    .on("presence", { event: "sync" }, () => {
      notifyPresenceChange(channel, callbacks, peerId, "sync");
    })
    .on("presence", { event: "join" }, ({ newPresences }) => {
      const roles = newPresences.map((presence) => presence.role).join(", ");

      log(callbacks, `Peer joined: ${roles || "unknown role"}`);
      notifyPresenceChange(channel, callbacks, peerId, "join");
    })
    .on("presence", { event: "leave" }, ({ leftPresences }) => {
      const roles = leftPresences.map((presence) => presence.role).join(", ");

      log(callbacks, `Peer left: ${roles || "unknown role"}`);
      notifyPresenceChange(channel, callbacks, peerId, "leave");
    });

  return new Promise((resolve, reject) => {
    let settled = false;

    channel.subscribe(async (status, error) => {
      const isError = ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status);

      log(
        callbacks,
        `Channel status: ${status}${
          error?.message ? ` - ${error.message}` : ""
        }`,
        isError ? "error" : "info",
      );

      callbacks.onStatus?.(status, error);

      if (status === "SUBSCRIBED") {
        try {
          const presenceStatus = await channel.track({
            peerId,
            role: callbacks.role,
            onlineAt: new Date().toISOString(),
          });

          log(
            callbacks,
            `Presence tracking: ${presenceStatus}`,
            presenceStatus === "ok" ? "info" : "warning",
          );
        } catch (err) {
          log(
            callbacks,
            `Presence tracking failed: ${err.message || err}`,
            "error",
          );
        }

        notifyPresenceChange(channel, callbacks, peerId, "sync");

        if (!settled) {
          settled = true;
          log(callbacks, "Successfully subscribed");
          resolve(channel);
        }
      }

      if (isError && !settled) {
        settled = true;
        supabase.removeChannel(channel);
        reject(error || new Error(`SIGNALING_${status}`));
      }
    });
  });
};

export const sendSignalingMessage = async (channel, event, payload) => {
  if (!channel) {
    throw new Error("SIGNALING_CHANNEL_REQUIRED");
  }

  if (!Object.values(SIGNALING_EVENTS).includes(event)) {
    throw new Error("INVALID_SIGNALING_EVENT");
  }

  return channel.send({
    type: "broadcast",
    event,
    payload,
  });
};

export const disconnectFromSignalingRoom = async (channel) => {
  if (!channel) return;
  return supabase.removeChannel(channel);
};
