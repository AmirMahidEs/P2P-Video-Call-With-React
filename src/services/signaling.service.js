import { createRealtimeChannel, supabase } from "./supabase.service";

export const SIGNALING_EVENTS = {
  OFFER: "offer",
  ANSWER: "answer",
  ICE_CANDIDATE: "ice-candidate",
  HANGUP: "hangup",
};

const CHANNEL_PREFIX = "call:";

export const connectToSignalingRoom = (roomId, callbacks = {}) => {
  if (!roomId?.trim()) {
    throw new Error("ROOM_ID_REQUIRED");
  }

  const channel = createRealtimeChannel(`${CHANNEL_PREFIX}${roomId}`);

  const eventHandlers = {
    [SIGNALING_EVENTS.OFFER]: callbacks.onOffer,
    [SIGNALING_EVENTS.ANSWER]: callbacks.onAnswer,
    [SIGNALING_EVENTS.ICE_CANDIDATE]: callbacks.onIceCandidate,
    [SIGNALING_EVENTS.HANGUP]: callbacks.onHangup,
  };

  Object.entries(eventHandlers).forEach(([event, handler]) => {
    if (typeof handler !== "function") return;

    channel.on("broadcast", { event }, ({ payload }) => {
      handler(payload);
    });
  });

  return new Promise((resolve, reject) => {
    let settled = false;

    channel.subscribe((status, error) => {
      callbacks.onStatus?.(status, error);

      if (status === "SUBSCRIBED" && !settled) {
        settled = true;
        resolve(channel);
      }

      if (
        ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status) &&
        !settled
      ) {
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
