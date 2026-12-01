import type { UpstreamStatus } from "@acs/contracts";
import { io, type Socket } from "socket.io-client";

export type SocketState = UpstreamStatus["socket"]["state"];

export interface SocketConfig {
  url: string;
  event: string;
  /** Authorization ヘッダーにそのまま入れる(HTTP と同じ API トークン)。空なら付けない */
  token: string;
  reconnectSeconds: number;
  timeoutMs: number;
}

export interface UpstreamSocket {
  /** 設定が変わったらつなぎ直す。null なら閉じる */
  configure(config: SocketConfig | null): void;
  close(): void;
}

export interface SocketHandlers {
  onNotice(payload: unknown): void;
  /** つながった。reconnected は、一度切れてからつながり直したとき true */
  onConnect(reconnected: boolean): void;
  onState(state: SocketState, error: string | null): void;
}

/**
 * 上流の Socket.IO につなぎ、状態の通知(既定 statusUpdated)を受け取る。
 * 切れたら socket.io-client の自動のつなぎ直しに任せる。WebSocket を先に試し、だめならポーリングにする
 * (リバースプロキシが WebSocket を通さない環境があったため。旧実装と同じ)。
 * 上流はトークンのない接続を Unauthorized で断るので、HTTP と同じ Authorization ヘッダーを付ける
 * (サーバーから接続するので、ブラウザと違い WebSocket でもヘッダーを付けられる)
 */
export function createUpstreamSocket(handlers: SocketHandlers): UpstreamSocket {
  let socket: Socket | null = null;
  let key = "";

  const close = () => {
    socket?.removeAllListeners();
    socket?.disconnect();
    socket = null;
  };

  return {
    configure(config) {
      const next = config ? JSON.stringify(config) : "";
      if (next === key) return;
      close();
      key = next;
      if (!config) {
        handlers.onState("off", null);
        return;
      }
      let url: URL;
      try {
        url = new URL(config.url);
      } catch {
        handlers.onState("disconnected", "Socket.IO の URL が正しくありません");
        return;
      }
      handlers.onState("connecting", null);
      let connectedBefore = false;
      const delay = config.reconnectSeconds * 1000;
      const current = io(url.toString(), {
        transports: ["websocket", "polling"],
        tryAllTransports: true,
        reconnectionDelay: delay,
        reconnectionDelayMax: delay,
        timeout: config.timeoutMs,
        ...(config.token ? { extraHeaders: { Authorization: config.token } } : {}),
      });
      socket = current;
      current.on("connect", () => {
        handlers.onState("connected", null);
        handlers.onConnect(connectedBefore);
        connectedBefore = true;
      });
      current.on("disconnect", (why) => {
        handlers.onState("disconnected", `切れました(${why})。つなぎ直します`);
      });
      current.on("connect_error", (error) => {
        handlers.onState("disconnected", `つながりません: ${error.message}`);
      });
      current.on(config.event, (payload: unknown) => handlers.onNotice(payload));
    },
    close() {
      close();
      key = "";
    },
  };
}
