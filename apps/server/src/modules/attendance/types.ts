import type { AttendanceStatus, StatusChange } from "@acs/contracts";

/** attendance モジュールの公開インターフェース */
export interface AttendanceService {
  /** 在室状態を変える。その人がいなければ null */
  change(
    memberId: string,
    change: StatusChange,
  ): Promise<{ status: AttendanceStatus; since: string } | null>;
}
