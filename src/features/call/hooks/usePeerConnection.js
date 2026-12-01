import { useCallback, useEffect, useRef, useState } from "react";

import {
  createPeerConnection,
  closePeerConnection,
} from "../services/peerConnection.service";

const DISCONNECT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_ICE_RESTART_ATTEMPTS = 3;

const usePeerConnection = ({
  onIceCandidate,
  onRemoteStream,
  onIceRestartNeeded,
  maxIceRestartAttempts = DEFAULT_MAX_ICE_RESTART_ATTEMPTS,
} = {}) => {
  const peerConnectionRef = useRef(null);
  const dataChannelRef = useRef(null);
  const localMediaStreamRef = useRef(null);

  const disconnectTimerRef = useRef(null);
  const iceRestartAttemptsRef = useRef(0);
  const iceRestartInProgressRef = useRef(false);
  const automaticRestartRequestedRef = useRef(false);

  const pendingCandidatesRef = useRef([]);
  const hasRemoteDescriptionRef = useRef(false);

  const [connectionState, setConnectionState] = useState(null);
  const [iceConnectionState, setIceConnectionState] = useState(null);
  const [iceGatheringState, setIceGatheringState] = useState(null);
  const [signalingState, setSignalingState] = useState(null);
  const [iceCandidates, setIceCandidates] = useState([]);
  const [dataChannelState, setDataChannelState] = useState(null);
  const [lastMessage, setLastMessage] = useState(null);
  const [iceRestartAttempts, setIceRestartAttempts] = useState(0);
  const [isRestartingIce, setIsRestartingIce] = useState(false);

  const [error, setError] = useState(null);
  const [connectionError, setConnectionError] = useState(null);

  const clearDisconnectTimer = useCallback(() => {
    if (disconnectTimerRef.current !== null) {
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }
  }, []);

  const resetIceRestartState = useCallback(() => {
    iceRestartAttemptsRef.current = 0;
    iceRestartInProgressRef.current = false;
    automaticRestartRequestedRef.current = false;

    setIceRestartAttempts(0);
    setIsRestartingIce(false);
  }, []);

  const completeIceRestart = useCallback((success = true) => {
    iceRestartInProgressRef.current = false;
    setIsRestartingIce(false);

    if (success) {
      automaticRestartRequestedRef.current = false;
      iceRestartAttemptsRef.current = 0;
      setIceRestartAttempts(0);
      setConnectionError(null);
    }
  }, []);

  const setupDataChannel = useCallback((dataChannel) => {
    dataChannelRef.current = dataChannel;
    setDataChannelState(dataChannel.readyState);

    dataChannel.onopen = () => {
      if (dataChannelRef.current !== dataChannel) return;
      setDataChannelState(dataChannel.readyState);
    };

    dataChannel.onclose = () => {
      if (dataChannelRef.current !== dataChannel) return;
      setDataChannelState(dataChannel.readyState);
    };

    dataChannel.onerror = (event) => {
      if (dataChannelRef.current !== dataChannel) return;
      if (dataChannel.readyState === "closed") return;

      const peerConnection = peerConnectionRef.current;

      if (
        !peerConnection ||
        peerConnection.connectionState === "failed" ||
        peerConnection.connectionState === "closed"
      ) {
        return;
      }

      setError(event.error?.message || "DATA_CHANNEL_ERROR");
    };

    dataChannel.onmessage = (event) => {
      if (dataChannelRef.current !== dataChannel) return;
      setLastMessage(event.data);
    };

    return dataChannel;
  }, []);

  const requestIceRestart = useCallback(
    async (reason = "ice-connection-failed") => {
      const peerConnection = peerConnectionRef.current;

      if (!peerConnection || peerConnection.connectionState === "closed") {
        return false;
      }

      if (iceRestartInProgressRef.current) return false;

      if (iceRestartAttemptsRef.current >= maxIceRestartAttempts) {
        setIsRestartingIce(false);
        setConnectionError("ICE_RESTART_EXHAUSTED");
        return false;
      }

      if (typeof onIceRestartNeeded !== "function") {
        setConnectionError("ICE_RESTART_HANDLER_NOT_AVAILABLE");
        return false;
      }

      iceRestartInProgressRef.current = true;
      automaticRestartRequestedRef.current = true;

      const attemptNumber = iceRestartAttemptsRef.current + 1;

      iceRestartAttemptsRef.current = attemptNumber;
      setIceRestartAttempts(attemptNumber);
      setIsRestartingIce(true);
      setConnectionError(null);

      try {
        const success = await onIceRestartNeeded({
          reason,
          attempt: attemptNumber,
        });

        if (!success) {
          completeIceRestart(false);
          setConnectionError("ICE_RESTART_REQUEST_FAILED");
          return false;
        }

        return true;
      } catch (err) {
        completeIceRestart(false);
        setError(err.message || "ICE_RESTART_FAILED");
        setConnectionError("ICE_RESTART_REQUEST_FAILED");
        return false;
      }
    },
    [maxIceRestartAttempts, onIceRestartNeeded, completeIceRestart],
  );

  const restartConnection = useCallback(async () => {
    return requestIceRestart("manual");
  }, [requestIceRestart]);

  const initializePeerConnection = useCallback(
    (configuration) => {
      const currentPeerConnection = peerConnectionRef.current;

      if (
        currentPeerConnection &&
        currentPeerConnection.signalingState !== "closed"
      ) {
        return currentPeerConnection;
      }

      try {
        clearDisconnectTimer();
        resetIceRestartState();

        setError(null);
        setConnectionError(null);
        setIceCandidates([]);
        setLastMessage(null);
        setDataChannelState(null);

        pendingCandidatesRef.current = [];
        hasRemoteDescriptionRef.current = false;
        localMediaStreamRef.current = null;

        const peerConnection = createPeerConnection(configuration);
        peerConnectionRef.current = peerConnection;

        setConnectionState(peerConnection.connectionState);
        setIceConnectionState(peerConnection.iceConnectionState);
        setIceGatheringState(peerConnection.iceGatheringState);
        setSignalingState(peerConnection.signalingState);

        peerConnection.onconnectionstatechange = () => {
          if (peerConnectionRef.current !== peerConnection) return;

          const state = peerConnection.connectionState;
          setConnectionState(state);

          if (state === "failed") {
            clearDisconnectTimer();
            setConnectionError("ICE_CONNECTION_FAILED");
            requestIceRestart("connection-failed");
          }

          if (state === "connected") {
            clearDisconnectTimer();

            if (!iceRestartInProgressRef.current) {
              setConnectionError(null);
            }
          }

          if (state === "closed") {
            clearDisconnectTimer();
          }
        };

        peerConnection.oniceconnectionstatechange = () => {
          if (peerConnectionRef.current !== peerConnection) return;

          const state = peerConnection.iceConnectionState;
          setIceConnectionState(state);

          if (state === "disconnected") {
            if (disconnectTimerRef.current === null) {
              disconnectTimerRef.current = setTimeout(() => {
                disconnectTimerRef.current = null;

                if (peerConnectionRef.current !== peerConnection) return;

                if (peerConnection.iceConnectionState === "disconnected") {
                  setConnectionError("ICE_CONNECTION_DISCONNECTED_TIMEOUT");

                  requestIceRestart("disconnected-timeout");
                }
              }, DISCONNECT_TIMEOUT_MS);
            }
          }

          if (state === "connected" || state === "completed") {
            clearDisconnectTimer();

            if (!iceRestartInProgressRef.current) {
              setConnectionError(null);
            }
          }

          if (state === "failed") {
            clearDisconnectTimer();
            setConnectionError("ICE_CONNECTION_FAILED");
            requestIceRestart("ice-failed");
          }

          if (state === "closed") {
            clearDisconnectTimer();
          }
        };

        peerConnection.onicegatheringstatechange = () => {
          if (peerConnectionRef.current !== peerConnection) return;
          setIceGatheringState(peerConnection.iceGatheringState);
        };

        peerConnection.onicecandidate = (event) => {
          if (peerConnectionRef.current !== peerConnection) return;

          if (event.candidate) {
            const candidateJson = event.candidate.toJSON();

            setIceCandidates((previous) => [...previous, candidateJson]);

            if (typeof onIceCandidate === "function") {
              onIceCandidate(candidateJson);
            }
          } else {
            console.log("ICE gathering completed");
          }
        };

        peerConnection.onsignalingstatechange = () => {
          if (peerConnectionRef.current !== peerConnection) return;
          setSignalingState(peerConnection.signalingState);
        };

        peerConnection.ondatachannel = (event) => {
          if (peerConnectionRef.current !== peerConnection) return;
          setupDataChannel(event.channel);
        };

        peerConnection.ontrack = (event) => {
          if (peerConnectionRef.current !== peerConnection) return;

          const [remoteStream] = event.streams;

          if (!remoteStream) return;

          if (typeof onRemoteStream === "function") {
            onRemoteStream(remoteStream);
          }
        };

        return peerConnection;
      } catch (err) {
        setError(err.message || "PEER_CONNECTION_INITIALIZATION_FAILED");
        return null;
      }
    },
    [
      setupDataChannel,
      clearDisconnectTimer,
      resetIceRestartState,
      requestIceRestart,
      onIceCandidate,
      onRemoteStream,
    ],
  );

  const createDataChannel = useCallback(
    (label = "chat", options) => {
      const peerConnection = peerConnectionRef.current;

      if (!peerConnection) {
        setError("PEER_CONNECTION_NOT_INITIALIZED");
        return null;
      }

      if (dataChannelRef.current) {
        if (dataChannelRef.current.readyState !== "closed") {
          return dataChannelRef.current;
        }

        dataChannelRef.current = null;
      }

      try {
        const dataChannel = peerConnection.createDataChannel(label, options);

        return setupDataChannel(dataChannel);
      } catch (err) {
        setError(err.message || "DATA_CHANNEL_CREATION_FAILED");
        return null;
      }
    },
    [setupDataChannel],
  );

  const addLocalTracks = useCallback((tracks) => {
    const peerConnection = peerConnectionRef.current;

    if (!peerConnection) {
      setError("PEER_CONNECTION_NOT_INITIALIZED");
      return false;
    }

    if (!Array.isArray(tracks)) {
      setError("INVALID_LOCAL_TRACKS");
      return false;
    }

    try {
      setError(null);

      if (!localMediaStreamRef.current) {
        localMediaStreamRef.current = new MediaStream();
      }

      const localMediaStream = localMediaStreamRef.current;

      for (const track of tracks) {
        if (
          !track ||
          !["audio", "video"].includes(track.kind) ||
          track.readyState !== "live"
        ) {
          throw new Error("INVALID_OR_ENDED_MEDIA_TRACK");
        }

        const alreadyAdded = peerConnection
          .getSenders()
          .some((sender) => sender.track === track);

        if (alreadyAdded) continue;

        localMediaStream.addTrack(track);

        try {
          peerConnection.addTrack(track, localMediaStream);
        } catch (err) {
          localMediaStream.removeTrack(track);
          throw err;
        }
      }

      return true;
    } catch (err) {
      setError(err.message || "ADD_LOCAL_TRACKS_FAILED");
      return false;
    }
  }, []);

  const sendData = useCallback((message) => {
    const dataChannel = dataChannelRef.current;

    if (!dataChannel || dataChannel.readyState !== "open") {
      return false;
    }

    try {
      dataChannel.send(message);
      return true;
    } catch (err) {
      setError(err.message || "DATA_CHANNEL_SEND_FAILED");
      return false;
    }
  }, []);

  const createLocalOffer = useCallback(async (options) => {
    const peerConnection = peerConnectionRef.current;

    if (!peerConnection) {
      setError("PEER_CONNECTION_NOT_INITIALIZED");
      return null;
    }

    try {
      setError(null);

      const offer = await peerConnection.createOffer(options);
      await peerConnection.setLocalDescription(offer);

      if (peerConnectionRef.current !== peerConnection) return null;

      return peerConnection.localDescription.sdp;
    } catch (err) {
      setError(err.message || "OFFER_CREATION_FAILED");
      return null;
    }
  }, []);

  const flushPendingCandidates = useCallback(async (peerConnection) => {
    const pending = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];

    for (const candidate of pending) {
      try {
        await peerConnection.addIceCandidate(candidate);
      } catch (err) {
        setError(err.message || "ADD_ICE_CANDIDATE_FAILED");
      }
    }
  }, []);

  const createAnswerFromOffer = useCallback(
    async (offerSdp) => {
      const peerConnection = peerConnectionRef.current;

      if (!peerConnection) {
        setError("PEER_CONNECTION_NOT_INITIALIZED");
        return null;
      }

      try {
        setError(null);

        await peerConnection.setRemoteDescription({
          type: "offer",
          sdp: offerSdp,
        });

        hasRemoteDescriptionRef.current = true;
        await flushPendingCandidates(peerConnection);

        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);

        if (peerConnectionRef.current !== peerConnection) return null;

        return peerConnection.localDescription.sdp;
      } catch (err) {
        setError(err.message || "ANSWER_CREATION_FAILED");
        return null;
      }
    },
    [flushPendingCandidates],
  );

  const applyRemoteAnswer = useCallback(
    async (answerSdp) => {
      const peerConnection = peerConnectionRef.current;

      if (!peerConnection) {
        setError("PEER_CONNECTION_NOT_INITIALIZED");
        return false;
      }

      try {
        setError(null);

        await peerConnection.setRemoteDescription({
          type: "answer",
          sdp: answerSdp,
        });

        hasRemoteDescriptionRef.current = true;
        await flushPendingCandidates(peerConnection);

        return true;
      } catch (err) {
        setError(err.message || "REMOTE_ANSWER_FAILED");
        return false;
      }
    },
    [flushPendingCandidates],
  );

  const addRemoteIceCandidate = useCallback(async (candidate) => {
    const peerConnection = peerConnectionRef.current;

    if (!peerConnection) {
      setError("PEER_CONNECTION_NOT_INITIALIZED");
      return false;
    }

    if (!hasRemoteDescriptionRef.current) {
      pendingCandidatesRef.current.push(candidate);
      return true;
    }

    try {
      setError(null);
      await peerConnection.addIceCandidate(candidate);
      return true;
    } catch (err) {
      setError(err.message || "ADD_ICE_CANDIDATE_FAILED");
      return false;
    }
  }, []);

  const addRemoteIceCandidates = useCallback(
    async (candidates) => {
      if (!peerConnectionRef.current) {
        setError("PEER_CONNECTION_NOT_INITIALIZED");
        return false;
      }

      if (!Array.isArray(candidates)) {
        setError("INVALID_ICE_CANDIDATES");
        return false;
      }

      let allSucceeded = true;

      for (const candidate of candidates) {
        const succeeded = await addRemoteIceCandidate(candidate);
        if (!succeeded) allSucceeded = false;
      }

      return allSucceeded;
    },
    [addRemoteIceCandidate],
  );

  const cleanupPeerConnection = useCallback(() => {
    clearDisconnectTimer();

    const peerConnection = peerConnectionRef.current;
    const dataChannel = dataChannelRef.current;

    if (dataChannel) {
      dataChannel.onopen = null;
      dataChannel.onclose = null;
      dataChannel.onerror = null;
      dataChannel.onmessage = null;

      if (dataChannel.readyState !== "closed") {
        dataChannel.close();
      }

      dataChannelRef.current = null;
    }

    if (peerConnection) {
      peerConnection.onconnectionstatechange = null;
      peerConnection.oniceconnectionstatechange = null;
      peerConnection.onicegatheringstatechange = null;
      peerConnection.onicecandidate = null;
      peerConnection.onsignalingstatechange = null;
      peerConnection.ondatachannel = null;
      peerConnection.ontrack = null;

      peerConnectionRef.current = null;
      closePeerConnection(peerConnection);
    }

    localMediaStreamRef.current = null;
    pendingCandidatesRef.current = [];
    hasRemoteDescriptionRef.current = false;

    iceRestartInProgressRef.current = false;
    automaticRestartRequestedRef.current = false;
  }, [clearDisconnectTimer]);

  const releasePeerConnection = useCallback(() => {
    cleanupPeerConnection();
    resetIceRestartState();

    setConnectionState("closed");
    setIceConnectionState("closed");
    setIceGatheringState("complete");
    setSignalingState("closed");
    setIceCandidates([]);
    setDataChannelState("closed");
    setLastMessage(null);
    setError(null);
    setConnectionError(null);
  }, [cleanupPeerConnection, resetIceRestartState]);

  useEffect(() => {
    return () => {
      cleanupPeerConnection();
    };
  }, [cleanupPeerConnection]);

  return {
    peerConnectionRef,
    dataChannelRef,
    connectionState,
    iceConnectionState,
    iceGatheringState,
    signalingState,
    iceCandidates,
    dataChannelState,
    lastMessage,
    error,
    connectionError,
    iceRestartAttempts,
    isRestartingIce,
    initializePeerConnection,
    releasePeerConnection,
    createDataChannel,
    addLocalTracks,
    sendData,
    createLocalOffer,
    createAnswerFromOffer,
    applyRemoteAnswer,
    addRemoteIceCandidate,
    addRemoteIceCandidates,
    restartConnection,
    requestIceRestart,
    completeIceRestart,
  };
};

export default usePeerConnection;
