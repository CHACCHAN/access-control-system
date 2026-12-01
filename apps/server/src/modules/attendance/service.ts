import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import type { AttendanceRepository } from "./repository";
import type { AttendanceService } from "./types";

export function createAttendanceService(deps: {
  repository: AttendanceRepository;
  settings: SettingsService;
  bus: EventBus;
}): AttendanceService {
  return {
    async change(memberId, change) {
      const upstream = deps.settings.current().upstream;
      // 送り先がなければ積まない(あとで URL を入れたときに、古い変更がまとめて送られないように)
      const outbox = upstream.enabled && upstream.attendanceEndpoint.trim() !== "";
      const result = await deps.repository.change(memberId, change, { outbox });
      if (!result) return null;
      if (result.changed) await deps.bus.emit("members.changed", {});
      if (result.queued) await deps.bus.emit("upstream.enqueued", {});
      return { status: result.status, since: result.since.toISOString() };
    },
  };
}
