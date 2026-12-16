import { z } from "zod";
import { attendanceStatusSchema } from "./attendance";

/**
 * 読み上げるセリフの作り置き。本番機の LLM(llama.cpp の llama-server)で、人ごと・状態ごとに
 * セリフを作り、VOICEVOX の音声と一緒に Redis に置いておく(docs/audio/lines.md)。
 */

/** POST /api/lines/speak: その人・その状態のセリフを読んだ音声(WAV)を返す */
export const lineSpeakSchema = z.object({
  memberId: z.uuid(),
  status: attendanceStatusSchema,
});
export type LineSpeakRequest = z.infer<typeof lineSpeakSchema>;

/** /api/lines/speak の応答の X-Line-Source: 作り置きを使ったか、「読み上げ」の文を使ったか */
export type LineSource = "generated" | "template";

/**
 * POST /api/lines/click: キャラクタを押したときのひとことを読んだ音声(WAV)を返す。
 * model は、いま出ているモデルの ID(その声で読む)。読まないときは 204
 */
export const lineClickSchema = z.object({
  model: z.string().max(64).optional(),
});
export type LineClickRequest = z.infer<typeof lineClickSchema>;

/**
 * POST /api/lines/try: 今の設定で 1 つ作ってみる(設定画面の「試しに作る」)。
 * kind を省くか status なら状態ごとのセリフ、click ならキャラクタを押したときのひとこと
 */
export const lineTrySchema = z.union([
  z.object({
    kind: z.literal("status").optional(),
    status: attendanceStatusSchema,
    /** {name} に入れる名前 */
    name: z.string().trim().min(1).max(40),
  }),
  z.object({ kind: z.literal("click") }),
]);
export type LineTryRequest = z.infer<typeof lineTrySchema>;

export interface LineTryResponse {
  /** 名前を入れたセリフ。使えないものだったときは null */
  text: string | null;
  /** LLM が返したそのままの文 */
  raw: string;
  /** 使えなかった理由(長すぎる・{name} がないなど)。使えるときは null */
  problem: string | null;
  /** 作るのにかかった時間 */
  elapsedMs: number;
  /** LLM に渡した天気(渡さなかったら null) */
  weather: string | null;
  /** LLM に渡したニュースの見出し(渡さなかったら null) */
  news: string | null;
}

/** LLM のサーバーとモデルの様子 */
export type LlmState =
  /** セリフを作る設定がオフ */
  | { state: "off" }
  | { state: "checking" }
  /** モデルを取得している */
  | { state: "downloading"; done: number; total: number }
  | { state: "ready"; checkedAt: string }
  /** LLM のサーバーに届かない(コンテナが止まっている・起動中) */
  | { state: "unreachable"; error: string; checkedAt: string }
  /** モデルを取得・読み込みできない */
  | { state: "failed"; error: string; checkedAt: string };

/** いま何をしているか */
export type LinesActivity =
  /** セリフを作る設定か、読み上げがオフ */
  | "off"
  /** LLM の用意を待っている */
  | "preparing"
  /** 人がいるので待っている */
  | "waiting"
  | "generating"
  /** 全員分そろっている */
  | "done";

export interface LinesStatus {
  enabled: boolean;
  /** 読み上げ(tts.enabled)がオンか。オフならセリフも作らない */
  ttsEnabled: boolean;
  model: string;
  llm: LlmState;
  activity: LinesActivity;
  /** 作り置きをどこに置いているか(REDIS_URL がなければ app のメモリ。再起動で消える) */
  store: "redis" | "memory";
  /** 人数 × 状態の数 */
  total: number;
  /** 使えるセリフがある数(使ったあとで、まだ作り直していないものを含む) */
  ready: number;
  /** まだ使っていない、新しいセリフの数 */
  fresh: number;
  /** キャラクタを押したときのひとこと(作る設定がオフなら total は 0) */
  click: { total: number; ready: number; fresh: number };
  lastGeneratedAt: string | null;
  /** 最後に失敗したこと(うまく作れたら消す) */
  lastError: { message: string; at: string } | null;
}

/** ニュースの見出し */
export interface NewsHeadline {
  title: string;
  /** フィードの名前 */
  source: string;
  publishedAt: string | null;
}

/** 天気とニュースを取った結果 */
export interface TopicsStatus {
  weather:
    | { state: "never" }
    /** summary は LLM に渡す文(選んだ項目が 1 つも取れなければ null) */
    | { state: "ok"; summary: string | null; fetchedAt: string }
    | { state: "error"; error: string; checkedAt: string };
  news:
    | { state: "never" }
    /** headlines は使う見出し。excluded は使わない言葉・古さで外した数。failed は取れなかったフィード */
    | {
        state: "ok";
        headlines: NewsHeadline[];
        excluded: number;
        failed: { url: string; error: string }[];
        fetchedAt: string;
      }
    | { state: "error"; error: string; checkedAt: string };
}
