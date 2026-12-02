import { z } from "zod";

/**
 * llama.cpp の llama-server(ルーターモード)とのやり取り。
 * ルーターモードでは、モデルを Hugging Face から取得させ(POST /models)、使うときに読み込ませる
 * (リクエストの model で選ぶ)。docs/audio/lines.md
 */

/** 頼んだモデルの様子 */
export type LlmModelState =
  /** まだ取得していない */
  | { state: "missing" }
  | { state: "downloading"; done: number; total: number }
  /** 取得が途中で止まった(もう一度頼むと続きから取る) */
  | { state: "incomplete" }
  /** 取得済み(読み込みは使うときにサーバーが行う) */
  | { state: "available" }
  /** 読み込めなかった */
  | { state: "failed"; error: string };

export interface ChatRequest {
  model: string;
  system: string;
  user: string;
  /** 返す JSON の text の長さの上限(文字) */
  maxLength: number;
  temperature: number;
  topP: number;
  maxTokens: number;
  signal: AbortSignal;
}

export interface LlmClient {
  /** LLM のサーバーに届かなければ LlmUnreachableError */
  modelState(model: string, signal: AbortSignal): Promise<LlmModelState>;
  /** 取得を始めさせる(終わるのを待たない) */
  download(model: string, signal: AbortSignal): Promise<void>;
  /** 作った文(JSON の文字列のまま)。断られたら Error、届かなければ LlmUnreachableError */
  chat(request: ChatRequest): Promise<string>;
}

/** LLM のサーバーに届かない(止まっている・起動中) */
export class LlmUnreachableError extends Error {
  override name = "LlmUnreachableError";
}

const modelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      status: z
        .object({
          value: z.string(),
          progress: z
            .record(z.string(), z.object({ done: z.number(), total: z.number() }))
            .optional(),
          failed: z.boolean().optional(),
          exit_code: z.number().optional(),
        })
        .optional(),
    }),
  ),
});

const chatSchema = z.object({
  choices: z
    .array(z.object({ message: z.object({ content: z.string().nullable().optional() }) }))
    .min(1),
});

/** 失敗の応答から、理由の文を取り出す({ error: { message } } か { error: "..." }) */
async function reasonOf(res: Response) {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const error = body?.error;
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | undefined)?.message;
  return typeof message === "string" ? message : `HTTP ${res.status}`;
}

export function createLlmClient(baseUrl: string, fetchImpl: typeof fetch = fetch): LlmClient {
  const base = baseUrl.replace(/\/+$/, "");

  async function call(path: string, init: RequestInit) {
    try {
      return await fetchImpl(`${base}${path}`, init);
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new LlmUnreachableError(
        `LLM のサーバー(${base})に届きません: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    async modelState(model, signal) {
      const res = await call("/models", { signal });
      // ルーターモードでない(1 つのモデルを指定して起動した)サーバーには /models がない。そのモデルを使う
      if (res.status === 404) return { state: "available" };
      if (!res.ok) throw new LlmUnreachableError(`LLM のサーバーが ${res.status} を返しました`);
      const { data } = modelsSchema.parse(await res.json());
      const entry = data.find((item) => item.id === model);
      if (!entry) return { state: "missing" };
      const status = entry.status;
      switch (status?.value) {
        case "downloading": {
          const files = Object.values(status.progress ?? {});
          return {
            state: "downloading",
            done: files.reduce((sum, file) => sum + file.done, 0),
            total: files.reduce((sum, file) => sum + file.total, 0),
          };
        }
        case "incomplete":
          return { state: "incomplete" };
        default:
          if (status?.failed) {
            return {
              state: "failed",
              error: `モデルを読み込めませんでした(終了コード ${status.exit_code ?? "不明"})`,
            };
          }
          return { state: "available" };
      }
    },

    async download(model, signal) {
      const res = await call("/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
        signal,
      });
      if (!res.ok) throw new Error(`モデルの取得を始められません: ${await reasonOf(res)}`);
    },

    async chat(request) {
      const res = await call("/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: request.model,
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.user },
          ],
          temperature: request.temperature,
          top_p: request.topP,
          max_tokens: request.maxTokens,
          stream: false,
          // 返す形を JSON に縛る(llama.cpp が文法に直して守らせる)
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "line",
              schema: {
                type: "object",
                properties: {
                  text: { type: "string", minLength: 1, maxLength: request.maxLength },
                },
                required: ["text"],
                additionalProperties: false,
              },
            },
          },
        }),
        signal: request.signal,
      });
      if (!res.ok) throw new Error(`LLM に断られました: ${await reasonOf(res)}`);
      const body = chatSchema.parse(await res.json());
      return body.choices[0]?.message.content ?? "";
    },
  };
}
