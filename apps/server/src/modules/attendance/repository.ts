import type { AttendanceStatus, StatusChange } from "@acs/contracts";
import type { Db } from "../../lib/db";

export interface AttendanceRepository {
  /**
   * 状態を変え、履歴を残す(1 トランザクション)。同じ状態なら何もしない。
   * その人がいなければ null
   */
  change(
    memberId: string,
    change: StatusChange,
  ): Promise<{ status: AttendanceStatus; since: Date; changed: boolean } | null>;
}

export function createAttendanceRepository(db: Db): AttendanceRepository {
  return {
    change: (memberId, { status, trigger }) =>
      db.$transaction(async (tx) => {
        const member = await tx.member.findUnique({
          where: { id: memberId },
          select: { status: true, statusSince: true },
        });
        if (!member) return null;
        if (member.status === status) {
          return { status, since: member.statusSince, changed: false };
        }
        const since = new Date();
        await tx.member.update({ where: { id: memberId }, data: { status, statusSince: since } });
        await tx.attendanceEvent.create({
          data: { memberId, from: member.status, to: status, trigger, at: since },
        });
        return { status, since, changed: true };
      }),
  };
}
