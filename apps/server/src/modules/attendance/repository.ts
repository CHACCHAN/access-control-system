import type { AttendanceStatus, StatusChange } from "@acs/contracts";
import type { Db } from "../../lib/db";

export interface AttendanceRepository {
  /**
   * 状態を変え、履歴を残す(1 トランザクション)。同じ状態なら何もしない。
   * outbox がオンで、その人が上流とひも付いていれば、同じトランザクションで上流への送信キューにも積む
   * (送信キューは upstream モジュールが送る。docs/server/upstream.md)。その人がいなければ null
   */
  change(
    memberId: string,
    change: StatusChange,
    options: { outbox: boolean },
  ): Promise<{ status: AttendanceStatus; since: Date; changed: boolean; queued: boolean } | null>;
}

export function createAttendanceRepository(db: Db): AttendanceRepository {
  return {
    change: (memberId, { status, trigger }, { outbox }) =>
      db.$transaction(async (tx) => {
        const member = await tx.member.findUnique({
          where: { id: memberId },
          select: { status: true, statusSince: true, upstreamId: true },
        });
        if (!member) return null;
        if (member.status === status) {
          return { status, since: member.statusSince, changed: false, queued: false };
        }
        const since = new Date();
        await tx.member.update({ where: { id: memberId }, data: { status, statusSince: since } });
        await tx.attendanceEvent.create({
          data: { memberId, from: member.status, to: status, trigger, at: since },
        });
        const queued = outbox && member.upstreamId !== null;
        if (queued) {
          await tx.upstreamJob.create({
            data: { kind: "attendance", memberId, payload: { status } },
          });
        }
        return { status, since, changed: true, queued };
      }),
  };
}
