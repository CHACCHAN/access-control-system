import type { Db } from "../../lib/db";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createAttendanceRepository } from "./repository";
import { createAttendanceService } from "./service";

export type { AttendanceService } from "./types";

export function createAttendanceModule(deps: { db: Db; settings: SettingsService; bus: EventBus }) {
  return createAttendanceService({
    repository: createAttendanceRepository(deps.db),
    settings: deps.settings,
    bus: deps.bus,
  });
}
