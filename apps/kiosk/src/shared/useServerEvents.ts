import type { ServerEvent } from "@acs/contracts";
import { useEffect, useRef, useState } from "react";

export type ConnectionState = "connecting" | "open" | "closed";

/** 再接続までの待ち時間(ミリ秒)。接続の仕組みそのものなので設定項目にはしない。 */
const RECONNECT_DELAYS = [1000, 2000, 5000, 10000];

/**
 * サーバーからのイベントを WebSocket で受け取る。切れたら待ち時間を延ばしながら再接続する。
 * onOpen は接続(再接続を含む)のたびに呼ばれる。切れている間の変更を取り直すのに使う。
 */
export function useServerEvents(handlers: {
  onEvent: (event: ServerEvent) => void;
  onOpen?: () => void;
}): ConnectionState {
  const [state, setState] = useState<ConnectionState>("connecting");
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let disposed = false;

    const connect = () => {
      const url = new URL("/api/events", location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(url);
      setState("connecting");
      ws.onopen = () => {
        attempt = 0;
        setState("open");
        handlersRef.current.onOpen?.();
      };
      ws.onmessage = (message) => {
        try {
          handlersRef.current.onEvent(JSON.parse(String(message.data)) as ServerEvent);
        } catch (error) {
          console.warn("[events] 受信したイベントを読めませんでした", error);
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setState("closed");
        const delay = RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)];
        attempt += 1;
        timer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, []);

  return state;
}
