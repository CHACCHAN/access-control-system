import type { AttendanceStatus } from "@acs/contracts";
import type { Db } from "../../lib/db";
import { mergeMemberInto } from "../../lib/member-merge";

/** DB から読んだメンバー(顔の数つき) */
export interface MemberRecord {
  id: string;
  upstreamId: string | null;
  name: string;
  status: AttendanceStatus;
  statusSince: Date;
  iconUrl: string | null;
  faceCount: number;
}

const withFaceCount = { _count: { select: { faces: true } } } as const;

type Row = Omit<MemberRecord, "faceCount"> & { _count: { faces: number } };

const toRecord = ({ _count, ...row }: Row): MemberRecord => ({ ...row, faceCount: _count.faces });

export interface MembersRepository {
  list(): Promise<MemberRecord[]>;
  find(id: string): Promise<MemberRecord | null>;
  create(data: { name: string; status: AttendanceStatus }): Promise<MemberRecord>;
  rename(id: string, name: string): Promise<MemberRecord | null>;
  /** 消せたら、その人の顔の数を返す */
  remove(id: string): Promise<{ faceCount: number } | null>;
  /**
   * この端末のメンバー(from)を上流のメンバー(into)にまとめる。顔と履歴を移して from を消す。
   * どちらかがいない、from が上流のメンバー、into がこの端末のメンバーなら、その理由を返す
   */
  merge(
    fromId: string,
    intoId: string,
  ): Promise<
    { ok: true; faces: number } | { ok: false; reason: "missing" | "notLocal" | "notUpstream" }
  >;
}

export function createMembersRepository(db: Db): MembersRepository {
  return {
    async list() {
      const rows = await db.member.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: withFaceCount,
      });
      return rows.map(toRecord);
    },

    async find(id) {
      const row = await db.member.findUnique({ where: { id }, include: withFaceCount });
      return row ? toRecord(row) : null;
    },

    async create(data) {
      return toRecord(await db.member.create({ data, include: withFaceCount }));
    },

    async rename(id, name) {
      const { count } = await db.member.updateMany({ where: { id }, data: { name } });
      if (count === 0) return null;
      const row = await db.member.findUnique({ where: { id }, include: withFaceCount });
      return row ? toRecord(row) : null;
    },

    merge: (fromId, intoId) =>
      db.$transaction(async (tx) => {
        const [from, into] = await Promise.all([
          tx.member.findUnique({ where: { id: fromId }, select: { upstreamId: true } }),
          tx.member.findUnique({ where: { id: intoId }, select: { upstreamId: true } }),
        ]);
        if (!from || !into) return { ok: false as const, reason: "missing" as const };
        if (from.upstreamId !== null) return { ok: false as const, reason: "notLocal" as const };
        if (into.upstreamId === null) return { ok: false as const, reason: "notUpstream" as const };
        const { faces } = await mergeMemberInto(tx, fromId, intoId);
        return { ok: true as const, faces };
      }),

    async remove(id) {
      return db.$transaction(async (tx) => {
        const row = await tx.member.findUnique({ where: { id }, include: withFaceCount });
        if (!row) return null;
        await tx.member.delete({ where: { id } });
        return { faceCount: row._count.faces };
      });
    },
  };
}
