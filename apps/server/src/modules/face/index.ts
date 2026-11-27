import type { Db } from "../../lib/db";
import type { EventBus } from "../../lib/event-bus";
import { createFaceRepository } from "./repository";
import { createFaceService } from "./service";

export type { FaceService } from "./types";

export function createFaceModule(deps: { db: Db; bus: EventBus }) {
  return createFaceService({ repository: createFaceRepository(deps.db), bus: deps.bus });
}
