import type {
  HostAgentState,
  HostLogSource,
  HostLogsResponse,
  HostReleaseCheck,
  HostStatus,
  HostUpdateRun,
  HostVolume,
} from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import { createRunner } from "../../lib/runner";
import type { SettingsService } from "../settings";
import { type AgentReply, type HostAgent, HostAgentError } from "./agent";
import { fetchLatestRelease, isNewer } from "./releases";
import { nextDailyAt } from "./schedule";
import { HostActionError } from "./types";

export interface HostService {
  status(): HostStatus;
  /** acs-host に ping し、音量と更新の進み具合を読み直す(同時に呼ばれたら 1 回にまとめる) */
  refresh(): Promise<HostStatus>;
  /** GitHub のリリースを今すぐ確かめる */
  checkReleases(): Promise<HostStatus>;
  /** いちばん新しいリリースに更新する。できなければ HostActionError */
  startUpdate(): Promise<HostStatus>;
  /** 再起動・電源オフ。できなければ HostActionError */
  power(action: "reboot" | "poweroff"): Promise<HostStatus>;
  /** ログを集めて返す。できなければ HostActionError */
  logs(source: HostLogSource): Promise<HostLogsResponse>;
  start(): void;
  stop(): void;
}

interface Deps {
  settings: SettingsService;
  bus: EventBus;
  agent: HostAgent;
  /** 今のバージョン(/api/health と同じ) */
  version: string;
  fetch?: typeof fetch;
  now?: () => Date;
  /** 更新の進み具合を読み直す間隔と、定時再起動の時刻を確かめる間隔(テスト用に短くできる) */
  pollMs?: { update?: number; schedule?: number };
}

/** acs-host が断った理由を、画面に出す文にする */
const REFUSALS: Record<string, string> = {
  busy: "更新している間はできません",
  invalid: "acs-host に頼み方が正しくないと断られました",
  "no-audio":
    "音の出力が見つかりません。キオスクの画面(kiosk ユーザーの PipeWire)が動いているか確かめてください",
  failed: "acs-host が操作に失敗しました。ログ(OS)を確かめてください",
};
const refusal = (reply: AgentReply) =>
  REFUSALS[reply.code] ?? `acs-host に断られました(${reply.code})`;

/**
 * キオスク本体の操作(更新・再起動・電源オフ・音量・ログ)と、定時再起動・リリースの確認。
 * 本体には触らず、acs-host に頼む(agent.ts)。
 */
export function createHostService(deps: Deps): HostService {
  const { settings, bus, agent, version } = deps;
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const updatePollMs = deps.pollMs?.update ?? 1000;
  const schedulePollMs = deps.pollMs?.schedule ?? 30_000;

  let agentState: HostAgentState = agent.configured
    ? { state: "checking" }
    : { state: "unconfigured" };
  let release: HostReleaseCheck = { state: "never" };
  let update: HostUpdateRun | null = null;
  let volume: HostVolume = { percent: null, readAt: null, error: null };
  let power: HostStatus["power"] = null;
  let nextReboot: Date | null = null;
  let refreshing: Promise<HostStatus> | null = null;
  let running = false;
  let updateTimer: ReturnType<typeof setInterval> | undefined;
  let scheduleTimer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;

  const timeoutMs = () => settings.current().system.hostTimeoutSeconds * 1000;
  const iso = () => now().toISOString();
  const updating = () => update?.state === "running";

  function status(): HostStatus {
    return {
      version,
      agent: agentState,
      release,
      update,
      canUpdate:
        agentState.state === "ready" &&
        release.state === "ok" &&
        release.newer &&
        !updating() &&
        power === null,
      volume,
      nextRebootAt: nextReboot?.toISOString() ?? null,
      power,
    };
  }

  const emit = () => bus.emit("host.status", { status: status() });

  function requireAgent() {
    if (!agent.configured) {
      throw new HostActionError(
        "この環境では本体を操作できません(app に HOST_AGENT_DIR が渡されていません)",
        503,
      );
    }
  }

  /** acs-host に頼む。返事が来なければ「つながっていない」にして HostActionError にする */
  async function ask(action: Parameters<HostAgent["request"]>[0], arg: string | null) {
    try {
      const reply = await agent.request(action, arg, timeoutMs());
      if (agentState.state !== "ready") {
        agentState = { state: "ready", checkedAt: iso() };
      }
      return reply;
    } catch (error) {
      if (error instanceof HostAgentError) {
        if (error.kind !== "unconfigured") {
          agentState = { state: "unreachable", error: error.message, checkedAt: iso() };
          void emit();
        }
        throw new HostActionError(error.message, error.kind === "unconfigured" ? 503 : 504);
      }
      throw error;
    }
  }

  const sameUpdate = (a: HostUpdateRun | null, b: HostUpdateRun | null) =>
    JSON.stringify(a) === JSON.stringify(b);

  /** 更新の進み具合を読み直す。走っている間は、終わるまで間隔ごとに読み直す */
  async function readUpdate() {
    const next = await agent.readUpdate();
    if (!sameUpdate(next, update)) {
      update = next;
      await emit();
    }
    if (updating()) watchUpdate();
  }

  function watchUpdate() {
    if (updateTimer || !running) return;
    updateTimer = setInterval(() => {
      void (async () => {
        await readUpdate();
        if (!updating()) {
          clearInterval(updateTimer);
          updateTimer = undefined;
        }
      })();
    }, updatePollMs);
  }

  async function applyVolume(percent: number) {
    try {
      const reply = await ask("volume", String(percent));
      volume = reply.ok
        ? { percent: reply.volume ?? percent, readAt: reply.at, error: null }
        : { ...volume, error: refusal(reply) };
    } catch (error) {
      volume = { ...volume, error: error instanceof Error ? error.message : String(error) };
    }
    await emit();
  }

  async function doRefresh(): Promise<HostStatus> {
    if (!agent.configured) return status();
    try {
      const reply = await ask("ping", null);
      agentState = { state: "ready", checkedAt: reply.at };
      if (reply.volume !== undefined) {
        volume = { ...volume, percent: reply.volume, readAt: reply.at };
      }
      await readUpdate();
      await emit();
      // 本体の音量が設定と違えば合わせる(起動のあとや、ほかの方法で変えられたとき)
      const wanted = settings.current().system.volume;
      if (volume.percent !== null && volume.percent !== wanted) await applyVolume(wanted);
    } catch (error) {
      if (!(error instanceof HostActionError)) throw error;
    }
    return status();
  }

  function refresh() {
    refreshing ??= doRefresh().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function checkReleases(): Promise<HostStatus> {
    const { repository, prereleases, apiUrl, timeoutSeconds } = settings.current().update;
    release = { state: "checking" };
    await emit();
    try {
      const latest = await fetchLatestRelease({
        apiUrl,
        repository,
        prereleases,
        timeoutMs: timeoutSeconds * 1000,
        fetch: fetchImpl,
      });
      release = {
        state: "ok",
        latest,
        newer: latest !== null && isNewer(latest.version, version),
        checkedAt: iso(),
      };
    } catch (error) {
      release = {
        state: "error",
        error: error instanceof Error ? error.message : String(error),
        checkedAt: iso(),
      };
    }
    await emit();
    return status();
  }

  // 新しいリリースの確認。本体を操作できない環境(開発環境)では、頼まれたときだけ確かめる
  const releaseRunner = createRunner({
    name: "host.releases",
    task: async () => {
      await checkReleases();
      return undefined;
    },
    interval: () => settings.current().update.checkHours * 3_600_000,
  });

  async function startUpdate(): Promise<HostStatus> {
    requireAgent();
    if (updating()) throw new HostActionError("更新しています", 409);
    if (power) throw new HostActionError("再起動・電源オフを頼んだあとです", 409);
    if (release.state !== "ok" || !release.newer || !release.latest) {
      throw new HostActionError("今より新しいバージョンはありません", 409);
    }
    const target = release.latest.version;
    const reply = await ask("update", target);
    if (!reply.ok) throw new HostActionError(refusal(reply), reply.code === "busy" ? 409 : 500);
    // acs-host が update.json を書く前でも「始めた」と分かるようにしておく
    update = {
      state: "running",
      step: "fetch",
      from: version,
      to: target,
      startedAt: reply.at,
      finishedAt: null,
      reason: null,
      backup: null,
      rebootRequired: false,
    };
    await emit();
    watchUpdate();
    return status();
  }

  async function doPower(action: "reboot" | "poweroff"): Promise<HostStatus> {
    requireAgent();
    if (updating()) throw new HostActionError("更新している間はできません", 409);
    const reply = await ask(action, null);
    if (!reply.ok) throw new HostActionError(refusal(reply), reply.code === "busy" ? 409 : 500);
    power = action;
    await emit();
    return status();
  }

  async function logs(source: HostLogSource): Promise<HostLogsResponse> {
    requireAgent();
    if (source !== "update") {
      const reply = await ask("logs", `${source}.${settings.current().system.logLines}`);
      if (!reply.ok) throw new HostActionError(refusal(reply), 500);
    }
    const log = await agent.readLog(source);
    if (!log) {
      throw new HostActionError(
        source === "update" ? "まだ 1 度も更新していません" : "ログを読めません",
        404,
      );
    }
    return { source, ...log };
  }

  /** 定時再起動の時刻を決め直す */
  function planReboot() {
    const { rebootEnabled, rebootTime } = settings.current().system;
    nextReboot = rebootEnabled && agent.configured ? nextDailyAt(rebootTime, now()) : null;
  }

  // 時計が合わせ直されても外さないよう、決まった時刻を過ぎたかを間隔ごとに確かめる
  function checkSchedule() {
    if (!nextReboot || now() < nextReboot) return;
    planReboot();
    void emit();
    if (updating()) {
      console.warn("[host] 更新しているので、定時の再起動を見送りました");
      return;
    }
    console.info("[host] 定時の再起動を頼みます");
    doPower("reboot").catch((error) =>
      console.error("[host] 定時の再起動を頼めませんでした", error),
    );
  }

  return {
    status,
    refresh,
    checkReleases,
    startUpdate,
    power: doPower,
    logs,
    start() {
      if (running) return;
      running = true;
      unsubscribe = bus.on("settings.changed", ({ keys }) => {
        if (keys.includes("system.volume") && agent.configured) {
          void applyVolume(settings.current().system.volume);
        }
        if (keys.some((key) => key.startsWith("update.")) && agent.configured) {
          void releaseRunner.trigger();
        }
        if (keys.includes("system.rebootEnabled") || keys.includes("system.rebootTime")) {
          planReboot();
          void emit();
        }
      });
      planReboot();
      scheduleTimer = setInterval(checkSchedule, schedulePollMs);
      if (agent.configured) {
        void refresh();
        releaseRunner.start();
      }
    },
    stop() {
      running = false;
      unsubscribe?.();
      releaseRunner.stop();
      clearInterval(scheduleTimer);
      clearInterval(updateTimer);
      updateTimer = undefined;
    },
  };
}
