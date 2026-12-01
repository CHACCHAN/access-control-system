import type { Db } from "../../lib/db";

export interface FaceRepository {
  all(): Promise<{ memberId: string; vector: number[] }[]>;
  /**
   * 顔を保存し、その人の顔の数を返す。その人がいなければ null。
   * outbox がオンで、その人が上流とひも付いていれば、同じトランザクションで上流への送信キューにも積む
   */
  save(
    memberId: string,
    vectors: number[][],
    options: { replace: boolean; source: "local" | "upstream"; outbox: boolean },
  ): Promise<{ count: number; queued: boolean } | null>;
  /** その人の、キオスクで登録した顔を消し、消した数を返す。その人がいなければ null */
  removeLocal(memberId: string): Promise<number | null>;
}

export function createFaceRepository(db: Db): FaceRepository {
  return {
    all: () =>
      db.faceDescriptor.findMany({
        select: { memberId: true, vector: true },
        orderBy: { id: "asc" },
      }),

    save: (memberId, vectors, { replace, source, outbox }) =>
      db.$transaction(async (tx) => {
        const member = await tx.member.findUnique({
          where: { id: memberId },
          select: { id: true, upstreamId: true },
        });
        if (!member) return null;
        // 入れ替えるのはこの端末で撮った顔だけ。上流から届いた顔は取り込みが入れ替える
        if (replace) await tx.faceDescriptor.deleteMany({ where: { memberId, source } });
        await tx.faceDescriptor.createMany({
          data: vectors.map((vector) => ({ memberId, vector, source })),
        });
        const queued = outbox && member.upstreamId !== null;
        // 送るもの(その人の顔の平均)は送るときに作るので、ここでは印だけ積む
        if (queued) await tx.upstreamJob.create({ data: { kind: "face", memberId, payload: {} } });
        return { count: await tx.faceDescriptor.count({ where: { memberId } }), queued };
      }),

    removeLocal: (memberId) =>
      db.$transaction(async (tx) => {
        const member = await tx.member.findUnique({
          where: { id: memberId },
          select: { id: true },
        });
        if (!member) return null;
        const { count } = await tx.faceDescriptor.deleteMany({
          where: { memberId, source: "local" },
        });
        return count;
      }),
  };
}
