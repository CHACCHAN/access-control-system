import { z } from "zod";

/**
 * 起動に必要な値だけを env から読む。アプリの動作に関わる値は settings モジュール(DB)に置く。
 */
const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  APP_VERSION: z.string().default("dev"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`環境変数が不正です:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
