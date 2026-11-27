import type { ServerEvent } from "@acs/contracts";
import type { WSContext } from "hono/ws";

/** 接続中のキオスク画面へイベントを配る */
export class RealtimeHub {
  readonly #clients = new Set<WSContext>();

  add(ws: WSContext) {
    this.#clients.add(ws);
  }

  remove(ws: WSContext) {
    this.#clients.delete(ws);
  }

  broadcast(event: ServerEvent) {
    const data = JSON.stringify(event);
    for (const ws of this.#clients) {
      try {
        ws.send(data);
      } catch (error) {
        console.warn("[realtime] 送信に失敗したので接続を外します", error);
        this.#clients.delete(ws);
      }
    }
  }
}
