import { upgradeWebSocket, websocket } from "hono/bun";
import { createApp } from "./app";
import { createDb } from "./lib/db";
import { loadEnv } from "./lib/env";
import { EventBus } from "./lib/event-bus";
import { createMonitorModule } from "./modules/monitor";
import { createRealtimeModule } from "./modules/realtime";
import { createSettingsModule } from "./modules/settings";

// 依存関係を組み立てる場所(composition root)。
const env = loadEnv();
const db = createDb(env.DATABASE_URL);
const bus = new EventBus();

const settings = await createSettingsModule({ db, bus });
const realtime = createRealtimeModule({ bus, settings });
const monitor = createMonitorModule({ settings, bus });
monitor.start();

const app = createApp({ version: env.APP_VERSION, settings, monitor, realtime, upgradeWebSocket });

export default {
  port: env.PORT,
  fetch: app.fetch,
  websocket,
};

console.log(`[server] listening on :${env.PORT}`);
