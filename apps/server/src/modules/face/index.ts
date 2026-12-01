import type { Db } from "../../lib/db";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createFaceRepository } from "./repository";
import { createFaceService } from "./service";

export type { FaceService } from "./types";

export function createFaceModule(deps: { db: Db; settings: SettingsService; bus: EventBus }) {
  return createFaceService({
    repository: createFaceRepository(deps.db),
    settings: deps.settings,
    bus: deps.bus,
  });
}
