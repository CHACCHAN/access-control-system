import type { MemberView } from "@acs/contracts";

/** キオスクに表示するメンバー。サーバーの MemberView の時刻を Date にしたもの */
export interface Member extends Omit<MemberView, "since"> {
  /** 今の状態になった時刻 */
  since: Date;
}

export const toMember = (view: MemberView): Member => ({ ...view, since: new Date(view.since) });
