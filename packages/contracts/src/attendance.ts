import { z } from "zod";

/**
 * 在室状態の内部 ID。画面に出す名前や、上流 API とやり取りする文字列は設定で持つ
 * (上流の表記が変わってもコードを直さずに済むようにするため)。
 */
export const ATTENDANCE_STATUSES = ["present", "away", "left"] as const;
export const attendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof attendanceStatusSchema>;
