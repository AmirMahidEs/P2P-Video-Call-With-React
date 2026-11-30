import { useCallback, useEffect, useRef, useState } from "react";

import usePeerConnection from "../features/call/hooks/usePeerConnection";
import { useCall } from "../features/call/providers/CallProvider";
import { generateRoomId } from "../utils/roomId";

import {
  connectToSignalingRoom,
  disconnectFromSignalingRoom,
  sendSignalingMessage,
  SIGNALING_EVENTS,
} from "../services/signaling.service";

const SignalingLabPage = () => {
  const channelRef = useRef(null);
  const localTracksAddedRef = useRef(false);

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);

  const [roomId, setRoomId] = useState();
  const [role, setRole] = useState("offerer");
  const [status, setStatus] = useState("Not connected");
  const [error, setError] = useState(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [remoteStream, setRemoteStream] = useState(null);

  const {
    cameraStream,
    microphoneStream,
    isCameraOn,
    isMicrophoneOn,
    isInitializingMedia,
    initializeMedia,
    toggleCamera,
    toggleMicrophone,
  } = useCall();

  const onLocalIceCandidate = useCallback((candidate) => {
    const channel = channelRef.current;

    if (!channel) return;

    sendSignalingMessage(channel, SIGNALING_EVENTS.ICE_CANDIDATE, {
      candidate,
    }).catch((err) => {
      console.error("ICE Candidate send error:", err);
      setError(err.message || "ICE_CANDIDATE_SEND_FAILED");
    });
  }, []);

  const onRemoteStream = useCallback((stream) => {
    setRemoteStream(stream);
  }, []);

  const peer = usePeerConnection({
    onIceCandidate: onLocalIceCandidate,
    onRemoteStream,
  });

  const addLocalMediaTracks = useCallback(() => {
    if (localTracksAddedRef.current) return true;

    const tracks = [
      ...(cameraStream?.getVideoTracks() || []),
      ...(microphoneStream?.getAudioTracks() || []),
    ].filter((track) => track.readyState === "live");

    if (tracks.length === 0) {
      setError("NO_LOCAL_MEDIA_TRACKS");
      return false;
    }

    const success = peer.addLocalTracks(tracks);

    if (success) {
      localTracksAddedRef.current = true;
    }

    return success;
  }, [cameraStream, microphoneStream, peer.addLocalTracks]);

  const handleOffer = async (payload) => {
    if (role !== "answerer") return;

    try {
      if (!payload?.sdp) {
        throw new Error("INVALID_OFFER");
      }

      setStatus("Offer received. Creating answer...");

      const answer = await peer.createAnswerFromOffer(payload.sdp);

      if (!answer || !channelRef.current) {
        throw new Error("ANSWER_CREATION_FAILED");
      }

      await sendSignalingMessage(channelRef.current, SIGNALING_EVENTS.ANSWER, {
        sdp: answer,
      });

      setStatus("Answer sent successfully.");
    } catch (err) {
      setError(err.message || "OFFER_HANDLING_FAILED");
    }
  };

  const handleAnswer = async (payload) => {
    if (role !== "offerer") return;

    try {
      if (!payload?.sdp) {
        throw new Error("INVALID_ANSWER");
      }

      const success = await peer.applyRemoteAnswer(payload.sdp);

      if (!success) {
        throw new Error("REMOTE_ANSWER_FAILED");
      }

      setStatus("Answer received and applied successfully.");
    } catch (err) {
      setError(err.message || "ANSWER_HANDLING_FAILED");
    }
  };

  const handleRemoteIceCandidate = async (payload) => {
    try {
      if (!payload?.candidate) return;

      const success = await peer.addRemoteIceCandidate(payload.candidate);

      if (!success) {
        throw new Error("REMOTE_ICE_CANDIDATE_FAILED");
      }
    } catch (err) {
      console.error("Remote ICE Candidate error:", err);
      setError(err.message || "REMOTE_ICE_CANDIDATE_FAILED");
    }
  };

  const connect = async () => {
    if (!roomId.trim() || isConnecting || channelRef.current) return;

    setIsConnecting(true);
    setError(null);
    setRemoteStream(null);
    localTracksAddedRef.current = false;

    try {
      setStatus("Initializing camera and microphone...");

      const mediaResults = await initializeMedia();

      const hasVideo = mediaResults[0].status === "fulfilled";
      const hasAudio = mediaResults[1].status === "fulfilled";

      if (!hasVideo && !hasAudio) {
        throw new Error("MEDIA_INITIALIZATION_FAILED");
      }

      const connection = peer.initializePeerConnection();

      if (!connection) {
        throw new Error("PEER_CONNECTION_INITIALIZATION_FAILED");
      }

      const tracksAdded = addLocalMediaTracks();

      if (!tracksAdded) {
        throw new Error("LOCAL_TRACKS_ADD_FAILED");
      }

      setStatus("Connecting to signaling room...");

      const channel = await connectToSignalingRoom(roomId.trim(), {
        onOffer: handleOffer,
        onAnswer: handleAnswer,
        onIceCandidate: handleRemoteIceCandidate,
        onStatus: (channelStatus) => {
          if (channelStatus === "SUBSCRIBED") {
            setStatus("Connected to signaling room.");
          }
        },
      });

      channelRef.current = channel;

      setStatus("Connected to signaling room.");

      if (role === "offerer") {
        peer.createDataChannel("chat");

        const offer = await peer.createLocalOffer();

        if (!offer) {
          throw new Error("OFFER_CREATION_FAILED");
        }

        await sendSignalingMessage(channel, SIGNALING_EVENTS.OFFER, {
          sdp: offer,
        });

        setStatus("Offer sent. Waiting for answer and media...");
      } else {
        setStatus("Waiting for an offer...");
      }
    } catch (err) {
      console.error("Signaling connection error:", err);

      setError(err.message || "SIGNALING_CONNECTION_FAILED");
      setStatus("Connection failed.");

      if (channelRef.current) {
        await disconnectFromSignalingRoom(channelRef.current);
        channelRef.current = null;
      }

      peer.releasePeerConnection();
      localTracksAddedRef.current = false;
    } finally {
      setIsConnecting(false);
    }
  };

  const disconnect = async () => {
    const channel = channelRef.current;
    channelRef.current = null;

    if (channel) {
      await disconnectFromSignalingRoom(channel);
    }

    peer.releasePeerConnection();

    localTracksAddedRef.current = false;
    setRemoteStream(null);
    setStatus("Disconnected.");
    setError(null);
  };

  const copyRoomId = async () => {
    try {
      await navigator.clipboard.writeText(roomId);
      setStatus("Room ID copied.");
    } catch {
      setError("ROOM_ID_COPY_FAILED");
    }
  };

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = cameraStream || null;
    }

    return () => {
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
    };
  }, [cameraStream]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream || null;
    }

    return () => {
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = null;
      }
    };
  }, [remoteStream]);

  useEffect(() => {
    return () => {
      if (channelRef.current) {
        disconnectFromSignalingRoom(channelRef.current);
        channelRef.current = null;
      }
    };
  }, []);

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-white">
      <div className="mx-auto max-w-4xl">
        <h1 className="text-2xl font-bold">Signaling Lab</h1>

        <p className="mt-2 text-sm text-slate-400">
          Automatic Offer / Answer / ICE exchange using Supabase Realtime
        </p>

        <section className="mt-6 space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5">
          <div>
            <label className="mb-2 block text-sm text-slate-300">Room ID</label>

            <div className="flex flex-wrap gap-2">
              <input
                value={roomId}
                onChange={(event) => setRoomId(event.target.value)}
                disabled={Boolean(channelRef.current) || isConnecting}
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />

              <button
                onClick={copyRoomId}
                className="rounded-lg bg-slate-700 px-3 py-2 text-sm"
              >
                Copy
              </button>

              <button
                onClick={() => setRoomId(generateRoomId())}
                disabled={Boolean(channelRef.current) || isConnecting}
                className="rounded-lg bg-slate-700 px-3 py-2 text-sm disabled:opacity-40"
              >
                New
              </button>
            </div>
          </div>

          <div>
            <label className="mb-2 block text-sm text-slate-300">
              Peer Role
            </label>

            <select
              value={role}
              onChange={(event) => setRole(event.target.value)}
              disabled={Boolean(channelRef.current) || isConnecting}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
            >
              <option value="offerer">Peer A — Offerer</option>
              <option value="answerer">Peer B — Answerer</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              onClick={connect}
              disabled={isConnecting || Boolean(channelRef.current)}
              className="rounded-lg bg-blue-600 px-5 py-3 font-medium disabled:opacity-40"
            >
              {isConnecting ? "Connecting..." : "Connect"}
            </button>

            <button
              onClick={disconnect}
              disabled={!channelRef.current && peer.connectionState !== "new"}
              className="rounded-lg bg-red-600 px-5 py-3 font-medium disabled:opacity-40"
            >
              Disconnect
            </button>
          </div>
        </section>

        <section className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
            <h2 className="p-3 font-bold">Local Video</h2>

            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="aspect-video w-full bg-black object-cover"
            />

            <div className="flex flex-wrap gap-2 p-3">
              <button
                onClick={toggleCamera}
                disabled={!cameraStream}
                className="rounded-lg bg-slate-700 px-3 py-2 text-sm disabled:opacity-40"
              >
                {isCameraOn ? "Turn Camera Off" : "Turn Camera On"}
              </button>

              <button
                onClick={toggleMicrophone}
                disabled={!microphoneStream}
                className="rounded-lg bg-slate-700 px-3 py-2 text-sm disabled:opacity-40"
              >
                {isMicrophoneOn ? "Mute Microphone" : "Unmute Microphone"}
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
            <h2 className="p-3 font-bold">Remote Video</h2>

            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="aspect-video w-full bg-black object-cover"
            />

            {!remoteStream && (
              <p className="p-3 text-sm text-slate-400">
                Waiting for remote media...
              </p>
            )}
          </div>
        </section>

        <section className="mt-5 rounded-xl border border-slate-700 bg-slate-900 p-5">
          <h2 className="mb-3 font-bold">Connection Status</h2>

          <p className="text-sm text-emerald-400">{status}</p>

          {isInitializingMedia && (
            <p className="mt-2 text-sm text-slate-400">
              Initializing media devices...
            </p>
          )}

          <div className="mt-4 space-y-2 text-sm text-slate-300">
            <p>PeerConnection: {peer.connectionState ?? "Not initialized"}</p>
            <p>Signaling: {peer.signalingState ?? "Not initialized"}</p>
            <p>ICE: {peer.iceConnectionState ?? "Not initialized"}</p>
            <p>ICE Gathering: {peer.iceGatheringState ?? "Not initialized"}</p>
            <p>Local Candidates: {peer.iceCandidates.length}</p>
            <p>DataChannel: {peer.dataChannelState ?? "Not initialized"}</p>
            <p>Local Video: {cameraStream ? "Available" : "Unavailable"}</p>
            <p>Local Audio: {microphoneStream ? "Available" : "Unavailable"}</p>
            <p>Remote Stream: {remoteStream ? "Received" : "Not received"}</p>
          </div>

          {peer.error && (
            <p className="mt-3 text-sm text-red-400">
              Peer Error: {peer.error}
            </p>
          )}

          {peer.connectionError && (
            <p className="mt-2 text-sm text-red-400">
              Connection Error: {peer.connectionError}
            </p>
          )}

          {error && (
            <p className="mt-3 text-sm text-red-400">
              Signaling Error: {error}
            </p>
          )}
        </section>
      </div>
    </main>
  );
};

export default SignalingLabPage;
