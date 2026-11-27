import type { EventBus } from "../../lib/event-bus";
import type { AttendanceRepository } from "./repository";
import type { AttendanceService } from "./types";

export function createAttendanceService(deps: {
  repository: AttendanceRepository;
  bus: EventBus;
}): AttendanceService {
  return {
    async change(memberId, change) {
      const result = await deps.repository.change(memberId, change);
      if (!result) return null;
      // 上流とつながったら、ここで送信キューに積む(docs/overview/design-plan.md の上流 API とのミラーと送信キュー)
      if (result.changed) await deps.bus.emit("members.changed", {});
      return { status: result.status, since: result.since.toISOString() };
    },
  };
}
