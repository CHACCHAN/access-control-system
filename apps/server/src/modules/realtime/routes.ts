import { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import type { RealtimeHub } from "./hub";

export function realtimeRoutes(hub: RealtimeHub, upgradeWebSocket: UpgradeWebSocket) {
  return new Hono().get(
    "/",
    upgradeWebSocket(() => ({
      onOpen: (_event, ws) => hub.add(ws),
      onClose: (_event, ws) => hub.remove(ws),
      onError: (_event, ws) => hub.remove(ws),
    })),
  );
}
