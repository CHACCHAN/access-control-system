import { z } from "zod";
import { type AttendanceStatus, attendanceStatusSchema } from "./attendance";

/**
 * キオスクに出すメンバー。上流 API から取り込んだ人(upstreamId あり)と、
 * この端末で追加した人(upstreamId が null)がいる(docs/server/upstream.md)。
 */
export interface MemberView {
  id: string;
  name: string;
  status: AttendanceStatus;
  /** 今の状態になった時刻(ISO 8601) */
  since: string;
  iconUrl: string | null;
  /** 上流のメンバーとひも付いていれば、その ID */
  upstreamId: string | null;
  /** 登録済みの顔の数 */
  faceCount: number;
}

/** ArcFace(w600k_r50)の出力の次元数 */
export const FACE_VECTOR_LENGTH = 512;

/**
 * 顔ベクトルの長さ(ノルム)の下限。これ以下(すべて 0 など)では向きが決まらず、
 * サーバーで長さ 1 にそろえられない(apps/server/src/modules/face/service.ts の normalize)
 */
export const MIN_FACE_VECTOR_NORM = 1e-6;

export const faceVectorSchema = z
  .array(z.number().refine(Number.isFinite, "数値ではない値が入っています"))
  .length(FACE_VECTOR_LENGTH)
  .refine(
    (vector) => Math.hypot(...vector) > MIN_FACE_VECTOR_NORM,
    "すべて 0 の顔ベクトルは登録できません",
  );

export const memberNameSchema = z.string().trim().min(1, "名前を入れてください").max(64);

export const memberCreateSchema = z.object({ name: memberNameSchema });

export const memberUpdateSchema = z.object({ name: memberNameSchema });

export const statusChangeSchema = z.object({
  status: attendanceStatusSchema,
  /**
   * 何で変えたか(履歴に残す)。tap は本人確認の画面のボタン、gesture は手の形、
   * board は待ち受けの一覧でメンバーを押して変えたとき(顔認識を通っていない)
   */
  trigger: z.enum(["tap", "gesture", "board"]),
});
export type StatusChange = z.infer<typeof statusChangeSchema>;

/**
 * この端末だけのメンバーか(上流 API とひも付いていない)。
 * このメンバーだけ、キオスクから名前の変更・顔のデータの削除・メンバーの削除ができる。
 * 上流のメンバーは上流が正本なので、ここで消しても次の同期で戻ってしまう
 */
export const isLocalMember = (member: Pick<MemberView, "upstreamId">) => member.upstreamId === null;

/** 顔の登録。replace のときは、その人のこの端末で登録した顔をすべて入れ替える(上流から届いた顔は残す) */
export const faceRegisterSchema = z.object({
  vectors: z.array(faceVectorSchema).min(1).max(20),
  replace: z.boolean().default(true),
});
export type FaceRegister = z.infer<typeof faceRegisterSchema>;

/** 照合に使う顔ベクトルの一覧。キオスクはこれを手元に持って照合する */
export interface FaceGallery {
  faces: { memberId: string; vectors: number[][] }[];
}
