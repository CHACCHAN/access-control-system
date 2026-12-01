import type { AttendanceStatus } from "@acs/contracts";
import type { Prisma } from "../../generated/prisma/client";
import type { Db, Tx } from "../../lib/db";
import { mergeMemberInto } from "../../lib/member-merge";
import type { MirrorMember, SyncPlan } from "./plan";

export type JobKind = "attendance" | "face";

/** 送信キューの 1 件(送るのに要るメンバーの情報つき) */
export interface QueuedJob {
  id: number;
  kind: JobKind;
  memberId: string;
  /** 送るときの上流での ID。ひも付いていなければ null */
  upstreamId: string | null;
  name: string;
  payload: unknown;
  attempts: number;
  nextAttemptAt: Date;
}

/** 上流からの通知を当てはめた結果 */
export type NoticeResult = "changed" | "same" | "pending" | "unknown";

export interface UpstreamRepository {
  /** 取り込みの計画に使う、手元の全メンバー */
  mirror(): Promise<MirrorMember[]>;
  /** 上流へまだ送れていない状態の変更があるメンバー */
  pendingAttendance(): Promise<Set<string>>;
  /** 取り込みの計画を 1 つのトランザクションで当てる */
  apply(plan: SyncPlan): Promise<{ membersChanged: boolean; facesChanged: boolean }>;
  /** 上流からの状態の通知を当てる */
  applyNotice(upstreamId: string, status: AttendanceStatus): Promise<NoticeResult>;
  /** 送るのを待っている仕事(古い順) */
  queue(): Promise<QueuedJob[]>;
  /** その人の、キオスクで登録した顔 */
  localVectors(memberId: string): Promise<number[][]>;
  /** 送れた・要らなくなった仕事を消す */
  removeJobs(ids: number[]): Promise<void>;
  /** 時間をおいて送り直す */
  retryLater(id: number, next: { attempts: number; at: Date; error: string }): Promise<void>;
  /** 上流に断られたので止める(送り直すまで送らない) */
  fail(id: number, error: string): Promise<void>;
  counts(): Promise<{ pending: number; failed: number }>;
  /** 止めた仕事をすべて送り直す。数を返す */
  retryFailed(): Promise<number>;
}

const toJson = (value: unknown) => value as Prisma.InputJsonValue;

/** 状態を変えて履歴を残す。変わらなければ false */
async function setStatus(tx: Tx, memberId: string, status: AttendanceStatus) {
  const member = await tx.member.findUnique({ where: { id: memberId }, select: { status: true } });
  if (!member || member.status === status) return false;
  const at = new Date();
  await tx.member.update({ where: { id: memberId }, data: { status, statusSince: at } });
  await tx.attendanceEvent.create({
    data: { memberId, from: member.status, to: status, trigger: "upstream", at },
  });
  return true;
}

const hasPendingAttendance = async (tx: Tx, memberId: string) =>
  (await tx.upstreamJob.count({ where: { memberId, kind: "attendance", state: "pending" } })) > 0;

export function createUpstreamRepository(db: Db): UpstreamRepository {
  return {
    async mirror() {
      const rows = await db.member.findMany({
        select: {
          id: true,
          upstreamId: true,
          name: true,
          status: true,
          iconUrl: true,
          raw: true,
          faces: {
            where: { source: "upstream" },
            select: { vector: true },
            orderBy: { id: "asc" },
          },
        },
      });
      return rows.map(({ faces, ...row }) => ({
        ...row,
        upstreamVectors: faces.map((face) => face.vector),
      }));
    },

    async pendingAttendance() {
      const rows = await db.upstreamJob.findMany({
        where: { kind: "attendance", state: "pending" },
        select: { memberId: true },
        distinct: ["memberId"],
      });
      return new Set(rows.map((row) => row.memberId));
    },

    apply: (plan) =>
      db.$transaction(
        async (tx) => {
          let membersChanged = false;
          let facesChanged = false;

          for (const { from, into } of plan.merge) {
            const { faces } = await mergeMemberInto(tx, from, into);
            membersChanged = true;
            if (faces > 0) facesChanged = true;
          }

          for (const { record, status } of plan.create) {
            await tx.member.create({
              data: {
                upstreamId: record.username,
                name: record.name,
                status,
                iconUrl: record.iconUrl,
                raw: toJson(record.raw),
                ...(record.vector
                  ? { faces: { create: [{ vector: record.vector, source: "upstream" }] } }
                  : {}),
              },
            });
            membersChanged = true;
            if (record.vector) facesChanged = true;
          }

          for (const update of plan.update) {
            await tx.member.update({
              where: { id: update.id },
              data: {
                name: update.name,
                iconUrl: update.iconUrl,
                raw: toJson(update.raw),
                ...(update.link ? { upstreamId: update.upstreamId } : {}),
              },
            });
            membersChanged = true;
            // 計画を作ったあとに状態が変えられて送信待ちになっていたら、手元を優先する
            if (update.status && !(await hasPendingAttendance(tx, update.id))) {
              await setStatus(tx, update.id, update.status);
            }
            if (update.vector !== undefined) {
              await tx.faceDescriptor.deleteMany({
                where: { memberId: update.id, source: "upstream" },
              });
              if (update.vector) {
                await tx.faceDescriptor.create({
                  data: { memberId: update.id, vector: update.vector, source: "upstream" },
                });
              }
              facesChanged = true;
            }
          }

          if (plan.remove.length > 0) {
            const removedFaces = await tx.faceDescriptor.count({
              where: { memberId: { in: plan.remove } },
            });
            await tx.member.deleteMany({ where: { id: { in: plan.remove } } });
            membersChanged = true;
            if (removedFaces > 0) facesChanged = true;
          }
          return { membersChanged, facesChanged };
        },
        // 人数が多くても取り込みが途中で打ち切られないように長めに取る(既定は 5 秒)
        { timeout: 60_000 },
      ),

    applyNotice: (upstreamId, status) =>
      db.$transaction(async (tx) => {
        const member = await tx.member.findUnique({ where: { upstreamId }, select: { id: true } });
        if (!member) return "unknown";
        if (await hasPendingAttendance(tx, member.id)) return "pending";
        return (await setStatus(tx, member.id, status)) ? "changed" : "same";
      }),

    async queue() {
      const rows = await db.upstreamJob.findMany({
        where: { state: "pending" },
        orderBy: { id: "asc" },
        include: { member: { select: { upstreamId: true, name: true } } },
      });
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind as JobKind,
        memberId: row.memberId,
        upstreamId: row.member.upstreamId,
        name: row.member.name,
        payload: row.payload,
        attempts: row.attempts,
        nextAttemptAt: row.nextAttemptAt,
      }));
    },

    async localVectors(memberId) {
      const rows = await db.faceDescriptor.findMany({
        where: { memberId, source: "local" },
        select: { vector: true },
        orderBy: { id: "asc" },
      });
      return rows.map((row) => row.vector);
    },

    async removeJobs(ids) {
      if (ids.length > 0) await db.upstreamJob.deleteMany({ where: { id: { in: ids } } });
    },

    async retryLater(id, { attempts, at, error }) {
      await db.upstreamJob.updateMany({
        where: { id },
        data: { attempts, nextAttemptAt: at, lastError: error },
      });
    },

    async fail(id, error) {
      await db.upstreamJob.updateMany({
        where: { id },
        data: { state: "failed", lastError: error, attempts: { increment: 1 } },
      });
    },

    async counts() {
      const [pending, failed] = await Promise.all([
        db.upstreamJob.count({ where: { state: "pending" } }),
        db.upstreamJob.count({ where: { state: "failed" } }),
      ]);
      return { pending, failed };
    },

    async retryFailed() {
      const { count } = await db.upstreamJob.updateMany({
        where: { state: "failed" },
        data: { state: "pending", attempts: 0, nextAttemptAt: new Date(), lastError: null },
      });
      return count;
    },
  };
}
