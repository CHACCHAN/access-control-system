import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { HOST_UPDATE_STEPS, type HostLogSource, type HostUpdateRun } from "@acs/contracts";
import { z } from "zod";

/**
 * 本番機の acs-host(prod/host/acs-host)とのやり取り。docs/system/host-agent.md
 *
 * - 依頼: <dir>/requests/<id>.<操作>[.<引数>] という空のファイルを置く。名前だけで伝える
 * - 返事: acs-host が <dir>/state/results/<id>.json に書く(state はコンテナには読み取り専用で渡す)
 *
 * acs-host は名前を正規表現で確かめ、決まった操作しかしない。ここでも引数の形を確かめてから置く。
 */

export type HostAction = "ping" | "volume" | "logs" | "update" | "reboot" | "poweroff";

const replySchema = z.object({
  id: z.string(),
  ok: z.boolean(),
  /** done・started(更新を始めた)・invalid・busy(更新中)・no-audio・failed */
  code: z.string(),
  at: z.string(),
  volume: z.number().int().min(0).max(100).optional(),
});
export type AgentReply = z.infer<typeof replySchema>;

const updateSchema = z.object({
  state: z.enum(["running", "succeeded", "failed", "rolledBack"]),
  step: z.enum(HOST_UPDATE_STEPS),
  from: z.string(),
  to: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  reason: z.string().nullable(),
  backup: z.string().nullable(),
  // 2.0 の acs-host は書かない
  rebootRequired: z.boolean().default(false),
}) satisfies z.ZodType<HostUpdateRun, unknown>;

const volumeSchema = z.object({ percent: z.number().int().min(0).max(100), at: z.string() });

/** 依頼の引数の形(acs-host と同じ) */
const ARG_PATTERNS: Record<HostAction, RegExp | null> = {
  ping: null,
  reboot: null,
  poweroff: null,
  volume: /^(100|[1-9]?[0-9])$/,
  logs: /^(app|postgres|voicevox|redis|llm|kiosk|chromium|sway|system)\.[1-9][0-9]{0,3}$/,
  update: /^v?[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.+-]+)?$/,
};

export class HostAgentError extends Error {
  constructor(
    message: string,
    /** unconfigured: 渡されていない、unreachable: 依頼を置けない、timeout: 返事が来ない */
    readonly kind: "unconfigured" | "unreachable" | "timeout",
  ) {
    super(message);
  }
}

export interface HostAgent {
  /** HOST_AGENT_DIR を渡されているか(本番機か) */
  readonly configured: boolean;
  /** 依頼を置き、返事を待つ。返事が来なければ HostAgentError(timeout)。置いた依頼は取り消す */
  request(action: HostAction, arg: string | null, timeoutMs: number): Promise<AgentReply>;
  /** 最後の(今の)更新の進み具合。1 度も更新していなければ null */
  readUpdate(): Promise<HostUpdateRun | null>;
  /** acs-host が最後に読んだ音量 */
  readVolume(): Promise<{ percent: number; at: string } | null>;
  /** 集めたログ(update は更新の記録)。まだなければ null */
  readLog(source: HostLogSource): Promise<{ text: string; collectedAt: string } | null>;
}

/** 依頼の id。時刻と乱数(acs-host は [0-9a-z]{1,20}-[0-9a-z]{1,20} だけを受け付ける) */
function requestId() {
  const random = crypto.getRandomValues(new Uint32Array(2));
  return `${Date.now().toString(36)}-${Array.from(random, (n) => n.toString(36)).join("")}`;
}

const readText = (path: string) => readFile(path, "utf8").catch(() => null);

async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
  const text = await readText(path);
  if (text === null) return null;
  const parsed = schema.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : null;
}

export function createFileAgent(dir: string, options: { pollMs?: number } = {}): HostAgent {
  const pollMs = options.pollMs ?? 200;
  const state = (...path: string[]) => join(dir, "state", ...path);

  return {
    configured: true,

    async request(action, arg, timeoutMs) {
      const pattern = ARG_PATTERNS[action];
      if (pattern ? !(arg && pattern.test(arg)) : arg !== null) {
        throw new Error(`acs-host への依頼の引数が正しくありません: ${action} ${arg ?? ""}`);
      }
      const id = requestId();
      const path = join(dir, "requests", `${id}.${action}${arg ? `.${arg}` : ""}`);
      try {
        await writeFile(path, "", { flag: "wx" });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? String(error);
        throw new HostAgentError(
          `acs-host への依頼を置けません(${code})。依頼のフォルダが app から書ける形でつながっているか確かめてください`,
          "unreachable",
        );
      }

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const reply = await readJson(state("results", `${id}.json`), replySchema).catch(() => null);
        if (reply) return reply;
        await Bun.sleep(pollMs);
      }
      // あとで acs-host が動き出したときに、古い依頼(再起動など)を行わないよう取り消す
      await rm(path, { force: true }).catch(() => {});
      throw new HostAgentError(
        "acs-host が応答しません。本番機で acs-host.path が動いているか確かめてください",
        "timeout",
      );
    },

    readUpdate: () => readJson(state("update.json"), updateSchema).catch(() => null),

    readVolume: () => readJson(state("volume.json"), volumeSchema).catch(() => null),

    async readLog(source) {
      const path = source === "update" ? state("update.log") : state("logs", `${source}.log`);
      const [text, info] = await Promise.all([readText(path), stat(path).catch(() => null)]);
      if (text === null || !info) return null;
      return { text, collectedAt: info.mtime.toISOString() };
    },
  };
}

/** HOST_AGENT_DIR がないとき(開発環境など)。何を頼んでも断る */
export const unconfiguredAgent: HostAgent = {
  configured: false,
  request: () =>
    Promise.reject(
      new HostAgentError(
        "この環境では本体を操作できません(app に HOST_AGENT_DIR が渡されていません)",
        "unconfigured",
      ),
    ),
  readUpdate: async () => null,
  readVolume: async () => null,
  readLog: async () => null,
};
