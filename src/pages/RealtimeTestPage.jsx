import { useEffect, useRef, useState } from "react";

import { createRealtimeChannel, supabase } from "../services/supabase.service";

const CHANNEL_NAME = "realtime-test-room";
const MESSAGE_EVENT = "test-message";

const RealtimeTestPage = () => {
  const channelRef = useRef(null);

  const [connectionStatus, setConnectionStatus] = useState("disconnected");
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [senderName, setSenderName] = useState("Peer A");

  const isConnected = connectionStatus === "connected";

  const connect = () => {
    if (channelRef.current) return;

    setConnectionStatus("connecting");

    const channel = createRealtimeChannel(CHANNEL_NAME);

    channelRef.current = channel;

    channel
      .on("broadcast", { event: MESSAGE_EVENT }, ({ payload }) => {
        setMessages((previous) => [
          ...previous,
          {
            id: `${Date.now()}-${Math.random()}`,
            text: payload.text,
            sender: payload.sender,
            time: payload.time,
          },
        ]);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionStatus("connected");
        }

        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnectionStatus("disconnected");
        }
      });
  };

  const disconnect = async () => {
    const channel = channelRef.current;

    if (!channel) return;

    channelRef.current = null;
    setConnectionStatus("disconnected");

    await supabase.removeChannel(channel);
  };

  const sendMessage = async () => {
    const text = message.trim();
    const channel = channelRef.current;

    if (!text || !channel || !isConnected) return;

    const payload = {
      text,
      sender: senderName,
      time: new Date().toLocaleTimeString(),
    };

    const status = await channel.send({
      type: "broadcast",
      event: MESSAGE_EVENT,
      payload,
    });

    if (status === "ok") {
      setMessages((previous) => [
        ...previous,
        {
          id: `${Date.now()}-${Math.random()}`,
          ...payload,
        },
      ]);

      setMessage("");
    } else {
      console.error("Broadcast failed:", status);
    }
  };

  useEffect(() => {
    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, []);

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6">
      <h1 className="text-2xl font-bold">Supabase Realtime Test</h1>

      <section className="flex items-center gap-3">
        <span>
          Status: <strong>{connectionStatus}</strong>
        </span>

        {!isConnected ? (
          <button
            onClick={connect}
            disabled={connectionStatus === "connecting"}
            className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
          >
            Connect
          </button>
        ) : (
          <button
            onClick={disconnect}
            className="rounded bg-red-600 px-4 py-2 text-white"
          >
            Disconnect
          </button>
        )}
      </section>
      <input
        value={senderName}
        onChange={(event) => setSenderName(event.target.value)}
        placeholder="Your name"
        className="rounded border px-3 py-2"
      />
      <section className="space-y-3">
        <h2 className="font-semibold">Messages</h2>

        <div className="min-h-48 space-y-2 rounded border p-3">
          {messages.length === 0 && (
            <p className="text-gray-500">No messages yet.</p>
          )}

          {messages.map((item) => (
            <div
              key={item.id}
              className="rounded bg-gray-100 p-2 text-gray-900"
            >
              <div className="flex justify-between text-xs text-gray-500">
                <span>{item.sender}</span>
                <span>{item.time}</span>
              </div>

              <p>{item.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="flex gap-2">
        <input
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") sendMessage();
          }}
          disabled={!isConnected}
          placeholder="Write a message..."
          className="min-w-0 flex-1 rounded border px-3 py-2"
        />

        <button
          onClick={sendMessage}
          disabled={!isConnected || !message.trim()}
          className="rounded bg-green-600 px-4 py-2 text-white disabled:opacity-50"
        >
          Send
        </button>
      </section>
    </main>
  );
};

export default RealtimeTestPage;
