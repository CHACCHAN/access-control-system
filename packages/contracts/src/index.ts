/**
 * サーバーとキオスクで共有する zod スキーマと型(設定・API・イベント)。
 * 設定スキーマは設定画面の自動生成にも使う(docs/architecture.md 8 章)。
 */
import { z } from "zod";

// 検証メッセージを日本語にする(サーバー・キオスク共通)
z.config(z.locales.ja());

export * from "./attendance";
export * from "./events";
export * from "./monitor";
export * from "./settings";

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
