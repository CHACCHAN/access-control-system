import { join } from "node:path";
import type { AboutResponse } from "@acs/contracts";
import { Hono } from "hono";
import { upgradeWebSocket, websocket } from "hono/bun";
import rootPackage from "../../../package.json" with { type: "json" };
import { createApp } from "./app";
import { crossOriginIsolation } from "./lib/cross-origin-isolation";
import { createDb } from "./lib/db";
import { loadEnv } from "./lib/env";
import { EventBus } from "./lib/event-bus";
import { kioskStatic } from "./lib/kiosk-static";
import { createAttendanceModule } from "./modules/attendance";
import { createFaceModule } from "./modules/face";
import { createHostModule } from "./modules/host";
import { createLinesModule } from "./modules/lines";
import { createMembersModule } from "./modules/members";
import { createMonitorModule } from "./modules/monitor";
import { createRealtimeModule } from "./modules/realtime";
import { createSettingsModule } from "./modules/settings";
import { createTtsModule } from "./modules/tts";
import { createUpstreamModule } from "./modules/upstream";
import { createHandModelsModule, createVisionModule } from "./modules/vision";

// 依存関係を組み立てる場所(composition root)。
const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const bus = new EventBus();

const settings = await createSettingsModule({ db, bus });
const members = createMembersModule({ db, settings, bus });
const face = createFaceModule({ db, settings, bus });
const attendance = createAttendanceModule({ db, settings, bus });
// 上流 API: メンバー一覧の取り込み・送信キュー・Socket.IO の通知(設定 upstream.* が空なら何もしない)
const upstream = createUpstreamModule({ db, settings, bus });
upstream.start();
const realtime = createRealtimeModule({ bus, settings, members });
const monitor = createMonitorModule({ settings, bus });
monitor.start();
const vision = createVisionModule({ settings, bus, dir: env.MODELS_DIR });
vision.start();
const handModels = createHandModelsModule({ settings, bus, dir: env.MODELS_DIR });
handModels.start();
const tts = createTtsModule({ settings, bus, baseUrl: env.VOICEVOX_URL });
// 読み上げるセリフの作り置き(設定 lines.enabled がオフなら何もしない)
const lines = createLinesModule({
  settings,
  bus,
  members,
  tts,
  llmUrl: env.LLM_URL,
  redisUrl: env.REDIS_URL,
});
lines.start();

const version = env.APP_VERSION === "dev" ? rootPackage.version : env.APP_VERSION;
// キオスク本体の操作(更新・再起動・音量・ログ)。本番機の acs-host に頼む
const host = createHostModule({ settings, bus, version, agentDir: env.HOST_AGENT_DIR });
host.start();

// 設定の「更新」に出す情報。作者・ライセンス・リポジトリはルートの package.json に 1 か所だけ書く
const about: AboutResponse = {
  name: rootPackage.name,
  description: rootPackage.description,
  version,
  author: rootPackage.author,
  license: rootPackage.license,
  repository: rootPackage.repository?.url ?? null,
  runtime: `Bun ${Bun.version}`,
  startedAt: new Date().toISOString(),
};

const app = createApp({
  version,
  about,
  settings,
  monitor,
  members,
  face,
  attendance,
  vision,
  handModels,
  tts,
  lines,
  realtime,
  upstream,
  host,
  upgradeWebSocket,
});

// API と、本番ではビルドした画面を 1 つにまとめる。どの応答にも COOP/COEP を付ける
const server = new Hono().use(crossOriginIsolation()).route("/", app);
if (env.KIOSK_DIST_DIR) {
  if (!(await Bun.file(join(env.KIOSK_DIST_DIR, "index.html")).exists())) {
    throw new Error(
      `KIOSK_DIST_DIR に index.html がありません: ${env.KIOSK_DIST_DIR}(apps/kiosk で bun run build を実行したか確かめてください)`,
    );
  }
  server.route("/", kioskStatic(env.KIOSK_DIST_DIR));
}

export default {
  hostname: env.HOST,
  port: env.PORT,
  fetch: server.fetch,
  websocket,
  // モデル(約 170 MB)を送り終わる前に切られないようにする
  idleTimeout: 0,
};

console.log(
  `[server] listening on ${env.HOST}:${env.PORT}${env.KIOSK_DIST_DIR ? `(画面: ${env.KIOSK_DIST_DIR})` : ""}`,
);
