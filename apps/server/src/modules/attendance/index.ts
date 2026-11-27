import type { Db } from "../../lib/db";
import type { EventBus } from "../../lib/event-bus";
import { createAttendanceRepository } from "./repository";
import { createAttendanceService } from "./service";

export type { AttendanceService } from "./types";

export function createAttendanceModule(deps: { db: Db; bus: EventBus }) {
  return createAttendanceService({
    repository: createAttendanceRepository(deps.db),
    bus: deps.bus,
  });
}
