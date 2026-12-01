import { z } from "zod";

/** 直近の全件同期で数えたもの */
export interface UpstreamSyncResult {
  /** 上流の一覧の人数 */
  received: number;
  /** 新しく追加した人 */
  created: number;
  /** 名前・写真・状態・顔のどれかを変えた人 */
  updated: number;
  /** この端末のメンバーを上流のメンバーにひも付けた人 */
  linked: number;
  /** この端末のメンバーを、すでにいる上流のメンバーにまとめた人 */
  merged: number;
  /** 上流にいなくなったので消した人 */
  removed: number;
  /** 読めなかったので飛ばした件数 */
  skipped: number;
  /** 気をつけてほしいこと(読めなかった理由など)。画面にそのまま出す */
  notes: string[];
}

/** 上流 API とのつながり(GET /api/upstream と WebSocket の upstream.status) */
export interface UpstreamStatus {
  /** 設定の upstream.enabled がオンで、メンバー一覧の URL が入っているか */
  active: boolean;
  sync: {
    state: "off" | "idle" | "syncing" | "error";
    /** 最後に取り込めた時刻(ISO 8601) */
    lastSuccessAt: string | null;
    /** 最後に取り込もうとした時刻 */
    lastAttemptAt: string | null;
    /** 最後の取り込みが失敗したときの理由 */
    error: string | null;
    result: UpstreamSyncResult | null;
  };
  socket: {
    state: "off" | "connecting" | "connected" | "disconnected";
    /** つながらなかったときの理由 */
    error: string | null;
    /** 最後に通知を受け取った時刻 */
    lastEventAt: string | null;
  };
  queue: {
    /** 送るのを待っている件数 */
    pending: number;
    /** 上流に断られて止めている件数(送り直すまで送らない) */
    failed: number;
    /** 最後に送れなかったときの理由 */
    lastError: string | null;
    /** 最後に送れた時刻 */
    lastSentAt: string | null;
  };
}

/** この端末のメンバーを、上流のメンバーにまとめる(POST /api/members/:id/merge) */
export const memberMergeSchema = z.object({ into: z.uuid() });
export type MemberMerge = z.infer<typeof memberMergeSchema>;
