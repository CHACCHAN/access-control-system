import type { Db } from "../../lib/db";

export interface FaceRepository {
  all(): Promise<{ memberId: string; vector: number[] }[]>;
  /** 顔を保存し、その人の顔の数を返す。その人がいなければ null */
  save(
    memberId: string,
    vectors: number[][],
    options: { replace: boolean; source: "local" | "upstream" },
  ): Promise<number | null>;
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

    save: (memberId, vectors, { replace, source }) =>
      db.$transaction(async (tx) => {
        const member = await tx.member.findUnique({
          where: { id: memberId },
          select: { id: true },
        });
        if (!member) return null;
        if (replace) await tx.faceDescriptor.deleteMany({ where: { memberId } });
        await tx.faceDescriptor.createMany({
          data: vectors.map((vector) => ({ memberId, vector, source })),
        });
        return tx.faceDescriptor.count({ where: { memberId } });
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
