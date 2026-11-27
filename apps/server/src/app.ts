import type { HealthResponse } from "@acs/contracts";
import { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import { monitorRoutes } from "./modules/monitor/routes";
import type { MonitorService } from "./modules/monitor/service";
import type { RealtimeHub } from "./modules/realtime/hub";
import { realtimeRoutes } from "./modules/realtime/routes";
import { settingsRoutes } from "./modules/settings/routes";
import type { SettingsService } from "./modules/settings/types";

export interface AppDeps {
  version: string;
  settings: SettingsService;
  monitor: MonitorService;
  realtime: RealtimeHub;
  upgradeWebSocket: UpgradeWebSocket;
}

// モジュールの routes をここで束ねる(docs/architecture.md 6 章)。
// キオスク側が AppType を型として import するので、このファイルからは
// Prisma や Bun などの実行環境に依存するコードを import しないこと(型だけにする)。
export function createApp(deps: AppDeps) {
  return new Hono()
    .basePath("/api")
    .get("/health", (c) => c.json({ status: "ok", version: deps.version } satisfies HealthResponse))
    .route("/settings", settingsRoutes(deps.settings))
    .route("/monitor", monitorRoutes(deps.monitor))
    .route("/events", realtimeRoutes(deps.realtime, deps.upgradeWebSocket));
}

/** キオスク側の Hono RPC クライアント(hc)で使う型 */
export type AppType = ReturnType<typeof createApp>;
