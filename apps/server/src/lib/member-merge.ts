import type { Tx } from "./db";

/**
 * この端末で追加したメンバー(from)を、上流のメンバー(into)にまとめる。トランザクションの中で呼ぶ。
 * 顔と状態の履歴を into に移してから from を消す。移した顔の数を返す。
 * members モジュール(手で選んだとき)と upstream モジュール(名前が一致したとき)の両方が使う
 */
export async function mergeMemberInto(tx: Tx, fromId: string, intoId: string) {
  const { count: faces } = await tx.faceDescriptor.updateMany({
    where: { memberId: fromId },
    data: { memberId: intoId },
  });
  await tx.attendanceEvent.updateMany({ where: { memberId: fromId }, data: { memberId: intoId } });
  await tx.member.delete({ where: { id: fromId } });
  return { faces };
}
