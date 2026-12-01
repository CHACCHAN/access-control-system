import type { MemberView } from "@acs/contracts";

/** members モジュールの公開インターフェース */
export interface MembersService {
  list(): Promise<MemberView[]>;
  /** キオスクで人を追加する(上流とはまだひも付かない) */
  create(name: string): Promise<MemberView>;
  /** 名前を変える。上流 API のメンバーなら UpstreamMemberError */
  rename(id: string, name: string): Promise<MemberView | null>;
  /** 人を消す。登録した顔と状態の履歴も消える。上流 API のメンバーなら UpstreamMemberError */
  remove(id: string): Promise<boolean>;
  /**
   * この端末のメンバーを、上流のメンバーにまとめる(顔と履歴を移して消す)。まとめた先を返す。
   * どちらかがいなければ null。まとめられない組み合わせなら MergeError
   */
  merge(fromId: string, intoId: string): Promise<MemberView | null>;
}

/** まとめられない組み合わせ(上流のメンバーを動かそうとした、まとめ先が上流のメンバーでない) */
export class MergeError extends Error {
  override name = "MergeError";
}

/** 上流 API のメンバーは上流が正本なので、キオスクからは名前の変更も削除もしない(次の同期で戻ってしまう) */
export class UpstreamMemberError extends Error {
  constructor() {
    super("上流 API のメンバーは、上流で変えてください");
    this.name = "UpstreamMemberError";
  }
}
