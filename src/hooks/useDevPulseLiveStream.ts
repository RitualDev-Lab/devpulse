"use client";

import { useEffect, useRef, useState } from "react";

export type LiveStreamTransport = "idle" | "connecting" | "websocket" | "polling";

interface UseDevPulseLiveStreamOptions<T = Record<string, unknown>> {
  projectId: string;
  channel: "all" | "crashes" | "logs";
  enabled: boolean;
  isDemo?: boolean;
  onMessage: (event: { type: "crash" | "log"; data: T }) => void;
}

/**
 * Connects to `/api/v1/stream` via Cloudflare Durable Object WebSockets when enabled.
 * Automatically falls back to `"polling"` mode when running in non-Worker runtimes
 * (local `next dev` / Docker) or if the WebSocket upgrade is unavailable.
 */
export function useDevPulseLiveStream<T = Record<string, unknown>>({
  projectId,
  channel,
  enabled,
  isDemo = false,
  onMessage,
}: UseDevPulseLiveStreamOptions<T>): LiveStreamTransport {
  const [wsState, setWsState] = useState<{
    key: string;
    mode: "connecting" | "websocket" | "polling";
  }>({ key: "", mode: "connecting" });
  const onMessageRef = useRef(onMessage);

  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);

  const shouldConnect = enabled && Boolean(projectId) && !isDemo;

  const streamKey = `${projectId}:${channel}`;

  useEffect(() => {
    if (!shouldConnect) return;
    if (typeof window === "undefined" || typeof WebSocket === "undefined") {
      queueMicrotask(() => setWsState({ key: streamKey, mode: "polling" }));
      return;
    }

    let closedByEffect = false;
    let ws: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let openedOnce = false;

    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${wsProto}//${window.location.host}/api/v1/stream?projectId=${encodeURIComponent(
      projectId
    )}&channel=${encodeURIComponent(channel)}`;

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      queueMicrotask(() => {
        if (!closedByEffect) setWsState({ key: streamKey, mode: "polling" });
      });
      return;
    }

    ws.onopen = () => {
      if (closedByEffect) {
        ws?.close(1000, "Effect cleanup");
        return;
      }
      openedOnce = true;
      setWsState({ key: streamKey, mode: "websocket" });
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send("ping");
        }
      }, 25_000);
    };

    ws.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as {
          type?: string;
          data?: T;
        };
        if ((parsed.type === "crash" || parsed.type === "log") && parsed.data) {
          onMessageRef.current({ type: parsed.type, data: parsed.data });
        }
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onerror = () => {
      if (!openedOnce && !closedByEffect) {
        setWsState({ key: streamKey, mode: "polling" });
      }
    };

    ws.onclose = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (!closedByEffect) {
        setWsState({ key: streamKey, mode: "polling" });
      }
    };

    return () => {
      closedByEffect = true;
      if (pingTimer) clearInterval(pingTimer);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close(1000, "Live tail paused");
      }
    };
  }, [shouldConnect, projectId, channel, streamKey]);

  if (!enabled || !projectId) return "idle";
  if (isDemo) return "polling";
  return wsState.key === streamKey ? wsState.mode : "connecting";
}
