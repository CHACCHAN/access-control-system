import { z } from "zod";

/**
 * 起動に必要な値だけを env から読む。アプリの動作に関わる値は settings モジュール(DB)に置く。
 */
const envSchema = z.object({
  /**
   * 待ち受けるアドレス。既定の 127.0.0.1 なら、同じマシン(コンテナ)の中からしか届かない。
   * 設定画面に認証がないので、LAN には出さない。本番の compose はホストのネットワークで動かすので
   * 既定のままにする。ブリッジのネットワークで compose の ports から公開するときだけ 0.0.0.0 にし、
   * 公開先を 127.0.0.1 に絞る(docs/system/production.md)
   */
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  APP_VERSION: z.string().default("dev"),
  /** 顔認識のモデルを置くディレクトリ。本番では volume を bind する */
  MODELS_DIR: z.string().min(1).default("data/models"),
  /** VOICEVOX Engine の URL */
  VOICEVOX_URL: z.url().default("http://localhost:50021"),
  /** セリフを作る LLM(llama.cpp の llama-server)の URL。docs/audio/lines.md */
  LLM_URL: z.url().default("http://localhost:8080"),
  /**
   * 作り置きのセリフと音声を置く Redis(例: redis://127.0.0.1:6379)。
   * 指定しないと app のメモリに置く(再起動で消える)。空の文字列は指定なしと同じ
   */
  REDIS_URL: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.url().optional(),
  ),
  /**
   * ビルドしたキオスクの画面(apps/kiosk/dist)の置き場所。指定すると app が画面も配信する(本番用)。
   * 開発中は Vite が画面を配信するので指定しない。空の文字列は指定なしと同じ
   */
  KIOSK_DIST_DIR: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().optional(),
  ),
  /**
   * 本番機の acs-host とやり取りするフォルダ(requests/ に依頼を置き、state/ から返事を読む)。
   * 指定しないと本体(更新・再起動・音量・ログ)は操作できない(開発環境)。docs/system/host-agent.md
   */
  HOST_AGENT_DIR: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`環境変数が不正です:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
