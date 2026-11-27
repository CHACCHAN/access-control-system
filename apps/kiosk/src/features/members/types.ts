import type { AttendanceStatus } from "@acs/contracts";

/** キオスクに表示するメンバー。upstream モジュールができたらサーバーから受け取る */
export interface Member {
  id: string;
  name: string;
  status: AttendanceStatus;
  /** 今の状態になった時刻 */
  since: Date;
  iconUrl?: string;
}
