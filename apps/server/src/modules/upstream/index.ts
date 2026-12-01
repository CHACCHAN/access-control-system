import type { Db } from "../../lib/db";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createUpstreamClient } from "./client";
import { createUpstreamRepository } from "./repository";
import { createUpstreamService } from "./service";
import { createUpstreamSocket } from "./socket";

export type { UpstreamService } from "./types";

export function createUpstreamModule(deps: { db: Db; settings: SettingsService; bus: EventBus }) {
  return createUpstreamService({
    settings: deps.settings,
    bus: deps.bus,
    repository: createUpstreamRepository(deps.db),
    client: createUpstreamClient({ settings: deps.settings }),
    createSocket: createUpstreamSocket,
  });
}
