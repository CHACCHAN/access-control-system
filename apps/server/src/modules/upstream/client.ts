import type { SettingsService } from "../settings";

/** 上流 API とのやり取りに失敗した。retryable なら、時間をおいて送り直せば通るかもしれない */
export class UpstreamRequestError extends Error {
  override name = "UpstreamRequestError";
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** 送り直しても通らない HTTP ステータスか(要求の形や ID が違うなど)。混んでいる・時間切れは送り直す */
const isPermanent = (status: number) =>
  status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429;

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface UpstreamClient {
  /** メンバー一覧を GET し、JSON を返す */
  getMembers(): Promise<unknown>;
  /** JSON を POST する */
  post(url: string, body: unknown): Promise<void>;
}

/**
 * 上流 API の HTTP クライアント。Authorization には設定の API トークンをそのまま入れ(旧実装と同じ)、
 * 設定のタイムアウトで打ち切る。失敗は UpstreamRequestError にそろえる
 */
export function createUpstreamClient(deps: {
  settings: SettingsService;
  fetch?: typeof fetch;
}): UpstreamClient {
  const fetcher = deps.fetch ?? fetch;

  async function request(url: string, init: RequestInit): Promise<string> {
    const { apiToken, requestTimeoutMs } = deps.settings.current().upstream;
    const headers = new Headers(init.headers);
    if (apiToken) headers.set("Authorization", apiToken);
    let res: Response;
    let body: string;
    try {
      res = await fetcher(url, {
        ...init,
        headers,
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      body = await res.text();
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      throw new UpstreamRequestError(
        timedOut
          ? `上流 API が ${requestTimeoutMs} ミリ秒以内に応答しませんでした`
          : `上流 API に届きません: ${reason(error)}`,
        true,
      );
    }
    if (!res.ok) {
      const detail = body.trim().slice(0, 160);
      throw new UpstreamRequestError(
        `上流 API が ${res.status} を返しました${detail ? `: ${detail}` : ""}`,
        !isPermanent(res.status),
        res.status,
      );
    }
    return body;
  }

  return {
    async getMembers() {
      const { membersEndpoint } = deps.settings.current().upstream;
      const body = await request(membersEndpoint, { headers: { Accept: "application/json" } });
      try {
        return JSON.parse(body);
      } catch {
        throw new UpstreamRequestError("上流 API の応答が JSON ではありません", false);
      }
    },

    async post(url, body) {
      await request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    },
  };
}
