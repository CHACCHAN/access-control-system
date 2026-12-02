import type { AboutResponse, HealthResponse } from "@acs/contracts";
import { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import { attendanceRoutes } from "./modules/attendance/routes";
import type { AttendanceService } from "./modules/attendance/types";
import { faceRoutes } from "./modules/face/routes";
import type { FaceService } from "./modules/face/types";
import { hostRoutes } from "./modules/host/routes";
import type { HostService } from "./modules/host/service";
import { linesRoutes } from "./modules/lines/routes";
import type { LinesService } from "./modules/lines/service";
import { membersRoutes } from "./modules/members/routes";
import type { MembersService } from "./modules/members/types";
import { monitorRoutes } from "./modules/monitor/routes";
import type { MonitorService } from "./modules/monitor/service";
import type { RealtimeHub } from "./modules/realtime/hub";
import { realtimeRoutes } from "./modules/realtime/routes";
import { settingsRoutes } from "./modules/settings/routes";
import type { SettingsService } from "./modules/settings/types";
import { ttsRoutes } from "./modules/tts/routes";
import type { TtsService } from "./modules/tts/types";
import { upstreamRoutes } from "./modules/upstream/routes";
import type { UpstreamService } from "./modules/upstream/types";
import { visionRoutes } from "./modules/vision/routes";
import type { VisionModelsService } from "./modules/vision/types";

export interface AppDeps {
  version: string;
  about: AboutResponse;
  settings: SettingsService;
  monitor: MonitorService;
  members: MembersService;
  face: FaceService;
  attendance: AttendanceService;
  vision: VisionModelsService;
  handModels: VisionModelsService;
  tts: TtsService;
  lines: LinesService;
  upstream: UpstreamService;
  host: HostService;
  realtime: RealtimeHub;
  upgradeWebSocket: UpgradeWebSocket;
}

// モジュールの routes をここで束ねる(docs/server/modules.md)。
// キオスク側が AppType を型として import するので、このファイルからは
// Prisma や Bun などの実行環境に依存するコードを import しないこと(型だけにする)。
export function createApp(deps: AppDeps) {
  return new Hono()
    .basePath("/api")
    .get("/health", (c) => c.json({ status: "ok", version: deps.version } satisfies HealthResponse))
    .get("/about", (c) => c.json(deps.about))
    .route("/settings", settingsRoutes(deps.settings))
    .route("/monitor", monitorRoutes(deps.monitor))
    .route("/members", membersRoutes(deps.members))
    .route("/faces", faceRoutes(deps.face))
    .route("/attendance", attendanceRoutes(deps.attendance))
    .route("/vision", visionRoutes(deps.vision, deps.handModels))
    .route("/tts", ttsRoutes(deps.tts))
    .route("/lines", linesRoutes(deps.lines))
    .route("/upstream", upstreamRoutes(deps.upstream))
    .route("/host", hostRoutes(deps.host))
    .route("/events", realtimeRoutes(deps.realtime, deps.upgradeWebSocket));
}

/** キオスク側の Hono RPC クライアント(hc)で使う型 */
export type AppType = ReturnType<typeof createApp>;
