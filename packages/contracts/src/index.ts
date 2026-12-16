/**
 * サーバーとキオスクで共有する zod スキーマと型(設定・API・イベント)。
 * 設定スキーマは設定画面の自動生成にも使う(docs/settings/settings.md)。
 */
import { z } from "zod";

// 検証メッセージを日本語にする(サーバー・キオスク共通)
z.config(z.locales.ja());

export * from "./attendance";
export * from "./character";
export * from "./events";
export * from "./host";
export * from "./json-template";
export * from "./lines";
export * from "./members";
export * from "./monitor";
export * from "./settings";
export * from "./text";
export * from "./tts";
export * from "./upstream";
export * from "./vision";

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** このソフトウェアについて(設定の「更新」に出す)。値はルートの package.json と env から作る */
export interface AboutResponse {
  name: string;
  description: string;
  /** env の APP_VERSION(リリースのイメージで入る)。なければ package.json の version */
  version: string;
  author: string;
  license: string;
  repository: string | null;
  /** サーバーを動かしている Bun のバージョン */
  runtime: string;
  /** サーバーが起動した時刻(ISO 8601) */
  startedAt: string;
}
