import type { Db } from "../../lib/db";
import type { EventBus } from "../../lib/event-bus";
import { createSettingsRepository } from "./repository";
import { createSettingsService } from "./service";

export type { PatchResult, SettingsService } from "./types";

export function createSettingsModule(deps: { db: Db; bus: EventBus }) {
  return createSettingsService({ repository: createSettingsRepository(deps.db), bus: deps.bus });
}
