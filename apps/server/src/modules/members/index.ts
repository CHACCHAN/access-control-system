import type { Db } from "../../lib/db";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createMembersRepository } from "./repository";
import { createMembersService } from "./service";

export type { MembersService } from "./types";

export function createMembersModule(deps: { db: Db; settings: SettingsService; bus: EventBus }) {
  return createMembersService({ ...deps, repository: createMembersRepository(deps.db) });
}
