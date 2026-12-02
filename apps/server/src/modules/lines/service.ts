import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  fill,
  type LineSource,
  type LinesActivity,
  type LinesStatus,
  type LineTryRequest,
  type LineTryResponse,
  type LlmState,
  type MemberView,
  TTS_TEXT_MAX_LENGTH,
} from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import { createRunner } from "../../lib/runner";
import type { MembersService } from "../members";
import type { SettingsService } from "../settings";
import { type TtsService, TtsUnavailableError } from "../tts/types";
import { type LlmClient, LlmUnreachableError } from "./llm";
import { buildUserPrompt, formatDate, formatTime, localDay, NAME, parseLine } from "./prompt";
import type { LineStore, StoredLine } from "./store";
import type { TopicsService } from "./topics";
import { LineProblemError, LinesError } from "./types";

/**
 * セリフの作り置き。人がいない間に、全員分 × 状態ごとのセリフを LLM で作り、VOICEVOX で音声にして置いておく。
 * 読み上げたセリフは「使った」にして作り直す。作り直せるまでは前のものを使う。docs/audio/lines.md
 *
 * 作る順番:
 * 1. ないもの・古くなったもの(作ってから lines.maxAgeMinutes を過ぎた、前の日に作った)
 * 2. 使ったもの・作ったあとで設定(モデル・指示・場面・長さ)が変わったもの
 * 3. 声の設定や名前が変わって、音声だけ作り直すもの(LLM は使わない)
 * 4. もうすぐ古くなるもの
 */

export interface LinesService {
  status(): LinesStatus;
  /**
   * その人・その状態で読み上げる音声。使えるセリフがあればそれを、なければ「読み上げ」の状態ごとの文を読む。
   * 「読み上げ」の文が空の状態は読み上げない(null)。いない人なら LinesError(404)
   */
  speak(
    memberId: string,
    status: AttendanceStatus,
  ): Promise<{ wav: Uint8Array<ArrayBuffer>; source: LineSource } | null>;
  /** キオスクに人がいる(顔が映った・画面に触れた)。作りかけを止め、しばらく作らない */
  activity(): void;
  /** 今の設定で 1 つ作ってみる(置いておかない) */
  try(request: LineTryRequest): Promise<LineTryResponse>;
  readonly topics: TopicsService;
  start(): void;
  stop(): Promise<void>;
}

interface Job {
  member: MemberView;
  status: AttendanceStatus;
  slot: string;
  /** generate は LLM で作る。audio は音声だけ作り直す */
  kind: "generate" | "audio";
}

/** この回数続けて失敗したら、lines.retrySeconds だけ休む(設定の誤りで CPU を使い続けないように) */
const FAILURE_STREAK_LIMIT = 3;
/** 作ってから lines.maxAgeMinutes のこの割合を過ぎたら、手が空いていれば先に作り直す */
const REFRESH_RATIO = 0.8;

const slotOf = (memberId: string, status: AttendanceStatus) => `${memberId}:${status}`;
const memberOf = (slot: string) => slot.slice(0, slot.lastIndexOf(":"));
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isTimeout = (error: unknown) =>
  error instanceof DOMException && error.name === "TimeoutError";

export function createLinesService(deps: {
  settings: SettingsService;
  bus: EventBus;
  members: MembersService;
  tts: TtsService;
  llm: LlmClient;
  store: LineStore;
  topics: TopicsService;
  now?: () => Date;
  /** モデルを取得している間に、進み具合を確かめる間隔 */
  pollMs?: number;
}): LinesService {
  const { settings, llm, store, topics, tts } = deps;
  const now = deps.now ?? (() => new Date());
  const pollMs = deps.pollMs ?? 3000;

  /** 作り置き(store の写し)。読めていなければ null */
  let index: Map<string, StoredLine> | null = null;
  let members: MemberView[] = [];
  let llmState: LlmState = { state: "off" };
  /** 用意できたと確かめたモデル */
  let readyModel: string | null = null;
  let activityState: LinesActivity = "off";
  /** 最後に人がいた時刻(ミリ秒) */
  let lastActiveAt = 0;
  let lastGeneratedAt: string | null = null;
  let lastError: LinesStatus["lastError"] = null;
  /** 失敗したセリフと、次に作ってよい時刻 */
  const failures = new Map<string, number>();
  let streak = 0;
  /** 作っている途中の LLM の呼び出し(人が来たら止める) */
  let job: AbortController | null = null;
  let trying = false;
  let running = false;
  let topicsOn = false;
  let published = "";

  const conf = () => settings.current();
  const enabled = () => conf().lines.enabled && conf().tts.enabled;
  const retryMs = () => conf().lines.retrySeconds * 1000;

  /** 作ったときの設定の指紋。変わったら作り直す */
  function promptKey(status: AttendanceStatus) {
    const lines = conf().lines;
    const source = [
      lines.model,
      lines.systemPrompt,
      lines.userPrompt,
      lines.situations[status],
      lines.maxLength,
    ];
    return Bun.hash(JSON.stringify(source)).toString(36);
  }

  /** 声の設定の指紋。変わったら音声を作り直す */
  function voiceKey() {
    const t = conf().tts;
    return JSON.stringify([
      t.speaker,
      t.speedScale,
      t.volumeScale,
      t.pitchScale,
      t.intonationScale,
    ]);
  }

  /** まだ使えるか(作ってから lines.maxAgeMinutes 以内で、同じ日に作った) */
  function usable(line: StoredLine, at: Date) {
    const created = new Date(line.createdAt);
    const age = at.getTime() - created.getTime();
    return age < conf().lines.maxAgeMinutes * 60_000 && localDay(created) === localDay(at);
  }

  const audioCurrent = (line: StoredLine, name: string) =>
    line.audio !== null && line.audio.voice === voiceKey() && line.audio.name === name;

  function fail(message: string) {
    lastError = { message, at: now().toISOString() };
  }

  function status(): LinesStatus {
    const at = now();
    let ready = 0;
    let fresh = 0;
    for (const member of members) {
      for (const state of ATTENDANCE_STATUSES) {
        const line = index?.get(slotOf(member.id, state));
        if (!line || !usable(line, at)) continue;
        ready++;
        if (!line.used && line.prompt === promptKey(state)) fresh++;
      }
    }
    return {
      enabled: conf().lines.enabled,
      ttsEnabled: conf().tts.enabled,
      model: conf().lines.model,
      llm: enabled() ? llmState : { state: "off" },
      activity: enabled() ? activityState : "off",
      store: store.kind,
      total: members.length * ATTENDANCE_STATUSES.length,
      ready,
      fresh,
      lastGeneratedAt,
      lastError,
    };
  }

  /** 状態が変わっていたらキオスクに知らせる */
  function publish() {
    const next = status();
    const json = JSON.stringify(next);
    if (json === published) return;
    published = json;
    void deps.bus.emit("lines.status", { status: next });
  }

  /** モデルが使えるようになっていれば true、まだなら次に確かめるまでのミリ秒 */
  async function ensureModel(): Promise<true | number> {
    const { model, timeoutSeconds } = conf().lines;
    const checkedAt = now().toISOString();
    try {
      const signal = AbortSignal.timeout(timeoutSeconds * 1000);
      const state = await llm.modelState(model, signal);
      switch (state.state) {
        case "available":
          if (llmState.state !== "ready" || readyModel !== model) {
            llmState = { state: "ready", checkedAt };
            readyModel = model;
          }
          return true;
        case "missing":
        case "incomplete":
          await llm.download(model, signal);
          llmState = { state: "downloading", done: 0, total: 0 };
          return pollMs;
        case "downloading":
          llmState = state;
          return pollMs;
        case "failed":
          // 読み込めなかったモデルも、頼めばもう一度読み込む。続けて失敗すれば休む
          llmState = { state: "failed", error: state.error, checkedAt };
          readyModel = null;
          return true;
      }
    } catch (error) {
      readyModel = null;
      llmState =
        error instanceof LlmUnreachableError
          ? { state: "unreachable", error: error.message, checkedAt }
          : { state: "failed", error: messageOf(error), checkedAt };
      return retryMs();
    }
  }

  /** 人がいなくなったとみなすまでのミリ秒(0 ならもういない) */
  function idleWait() {
    const lines = conf().lines;
    if (!lines.idleOnly) return 0;
    return Math.max(0, lastActiveAt + lines.idleAfterSeconds * 1000 - now().getTime());
  }

  /** いなくなった人のセリフを消す */
  async function cleanup() {
    if (!index) return;
    const ids = new Set(members.map((member) => member.id));
    const gone = [...index.keys()].filter((slot) => !ids.has(memberOf(slot)));
    for (const slot of failures.keys()) if (!ids.has(memberOf(slot))) failures.delete(slot);
    if (gone.length === 0) return;
    await store.remove(gone);
    for (const slot of gone) index.delete(slot);
  }

  /** 次に作るもの。なければ、次に確かめるまでのミリ秒 */
  function nextJob(at: Date): { job: Job } | { delay: number } {
    const time = at.getTime();
    const refreshMs = conf().lines.maxAgeMinutes * 60_000 * REFRESH_RATIO;
    // 次の日になったら全部作り直す
    let wake = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime();
    let best: { job: Job; rank: number; created: string } | null = null;
    for (const member of members) {
      for (const state of ATTENDANCE_STATUSES) {
        const slot = slotOf(member.id, state);
        const retryAt = failures.get(slot) ?? 0;
        if (retryAt > time) {
          wake = Math.min(wake, retryAt);
          continue;
        }
        const line = index?.get(slot);
        const created = new Date(line?.createdAt ?? 0).getTime();
        let rank: number;
        let kind: Job["kind"] = "generate";
        if (!line || !usable(line, at)) rank = 0;
        else if (line.used || line.prompt !== promptKey(state)) rank = 1;
        else if (!audioCurrent(line, member.name)) {
          rank = 2;
          kind = "audio";
        } else if (time - created >= refreshMs) rank = 3;
        else {
          wake = Math.min(wake, created + refreshMs);
          continue;
        }
        const candidate = {
          job: { member, status: state, slot, kind },
          rank,
          created: line?.createdAt ?? "",
        };
        // 同じ順位なら古いものから
        if (!best || rank < best.rank || (rank === best.rank && candidate.created < best.created)) {
          best = candidate;
        }
      }
    }
    return best ? { job: best.job } : { delay: Math.max(1000, wake - time) };
  }

  /** LLM で 1 つ作る(検査まで) */
  async function generate(status: AttendanceStatus, signal: AbortSignal) {
    const lines = conf().lines;
    const topic = topics.pick(lines);
    const at = now();
    const user = buildUserPrompt(lines.userPrompt, {
      situation: lines.situations[status],
      date: formatDate(at),
      time: formatTime(at),
      weather: topic.weather,
      news: topic.news?.title ?? null,
      maxLength: lines.maxLength,
    });
    const started = performance.now();
    const raw = await llm.chat({
      model: lines.model,
      system: lines.systemPrompt,
      user,
      // 返す text には {name} がそのまま入る
      maxLength: lines.maxLength + NAME.length,
      temperature: lines.temperature,
      topP: lines.topP,
      maxTokens: lines.maxTokens,
      signal,
    });
    // 返ってきたなら、モデルは読み込めている
    if (llmState.state !== "ready") {
      llmState = { state: "ready", checkedAt: now().toISOString() };
      readyModel = lines.model;
    }
    return {
      raw,
      parsed: parseLine(raw, lines.maxLength),
      elapsedMs: Math.round(performance.now() - started),
      weather: topic.weather,
      news: topic.news?.title ?? null,
    };
  }

  async function run(job: Job, signal: AbortSignal) {
    const { member, status, slot } = job;
    if (!index) return;
    if (job.kind === "audio") {
      const line = index.get(slot);
      if (!line) return;
      const voice = voiceKey();
      const wav = await tts.synthesize(fill(line.text, { name: member.name }), undefined, {
        cache: false,
      });
      const updated: StoredLine = { ...line, audio: { voice, name: member.name } };
      await store.save(slot, updated, wav);
      index.set(slot, updated);
      return;
    }
    // 作っている間に設定が変わったら、作ったものを作り直す側に回す
    const prompt = promptKey(status);
    const { parsed } = await generate(status, signal);
    if (parsed.line === null) throw new LineProblemError(`使えないセリフでした: ${parsed.problem}`);
    const voice = voiceKey();
    const wav = await tts.synthesize(fill(parsed.line, { name: member.name }), undefined, {
      cache: false,
    });
    const entry: StoredLine = {
      text: parsed.line,
      createdAt: now().toISOString(),
      used: false,
      prompt,
      audio: { voice, name: member.name },
    };
    await store.save(slot, entry, wav);
    index.set(slot, entry);
  }

  /** 1 つ作る。次に呼ぶまでのミリ秒を返す(undefined なら runner の interval) */
  async function step(): Promise<number | undefined> {
    if (!enabled()) {
      job?.abort();
      llmState = { state: "off" };
      activityState = "off";
      publish();
      return undefined;
    }
    if (trying) return 1000;
    if (!index) {
      try {
        index = await store.all();
      } catch (error) {
        fail(`作り置きを読めません(${store.kind}): ${messageOf(error)}`);
        activityState = "preparing";
        publish();
        return retryMs();
      }
    }
    const ready = await ensureModel();
    if (ready !== true) {
      activityState = "preparing";
      publish();
      return ready;
    }
    members = await deps.members.list();
    try {
      await cleanup();
    } catch (error) {
      fail(`作り置きを消せません: ${messageOf(error)}`);
    }
    const wait = idleWait();
    if (wait > 0) {
      activityState = "waiting";
      publish();
      return wait;
    }
    const next = nextJob(now());
    if ("delay" in next) {
      activityState = "done";
      publish();
      return next.delay;
    }

    activityState = "generating";
    publish();
    const controller = new AbortController();
    job = controller;
    const { slot } = next.job;
    try {
      const timeout = AbortSignal.timeout(conf().lines.timeoutSeconds * 1000);
      await run(next.job, AbortSignal.any([controller.signal, timeout]));
      streak = 0;
      failures.delete(slot);
      lastError = null;
      lastGeneratedAt = now().toISOString();
      return 0;
    } catch (error) {
      // 人が来た・設定でオフにした。次の回で待つ
      if (controller.signal.aborted) return 0;
      streak++;
      failures.set(slot, now().getTime() + retryMs());
      if (isTimeout(error)) {
        fail(`${conf().lines.timeoutSeconds} 秒以内に作れませんでした`);
      } else {
        fail(messageOf(error));
      }
      if (error instanceof LlmUnreachableError) {
        readyModel = null;
        llmState = { state: "unreachable", error: error.message, checkedAt: now().toISOString() };
        return retryMs();
      }
      if (error instanceof TtsUnavailableError || streak >= FAILURE_STREAK_LIMIT) return retryMs();
      return 0;
    } finally {
      if (job === controller) job = null;
      publish();
    }
  }

  const runner = createRunner({ name: "lines", task: step, interval: () => 60_000 });

  /** 天気とニュースは、セリフを作るときだけ取りに行く */
  function syncTopics() {
    const on = running && enabled();
    if (on && !topicsOn) topics.start();
    if (!on && topicsOn) topics.stop();
    topicsOn = on;
  }

  deps.bus.on("settings.changed", ({ keys }) => {
    if (keys.some((key) => key.startsWith("lines.") || key.startsWith("tts."))) {
      if (!enabled()) job?.abort();
      // 設定を直したら、失敗したものもすぐ作り直す
      failures.clear();
      streak = 0;
      syncTopics();
      void runner.trigger();
    }
    if (topicsOn && keys.some((key) => key.startsWith("topics."))) void topics.refresh();
  });
  /** 人数(status の total)を合わせる。増えた人の分は作り始める */
  async function loadMembers() {
    try {
      members = await deps.members.list();
      publish();
    } catch (error) {
      console.warn("[lines] メンバーを読めませんでした", error);
    }
  }

  deps.bus.on("members.changed", async () => {
    await loadMembers();
    if (running && enabled()) void runner.trigger();
  });

  return {
    status,
    topics,

    async speak(memberId, state) {
      const current = conf();
      const member = (await deps.members.list()).find((m) => m.id === memberId);
      if (!member) throw new LinesError("その人はいません", 404);
      const template = fill(current.tts.phrases[state], { name: member.name }).trim();
      // 「読み上げ」の文が空の状態は読み上げない
      if (!template) return null;

      const slot = slotOf(member.id, state);
      const line = current.lines.enabled ? index?.get(slot) : undefined;
      if (index && line && usable(line, now())) {
        if (!line.used) {
          const used = { ...line, used: true };
          index.set(slot, used);
          store
            .save(slot, used)
            .catch((error) => fail(`作り置きを書けません: ${messageOf(error)}`));
          void runner.trigger();
        }
        let wav: Uint8Array<ArrayBuffer> | null = null;
        if (audioCurrent(line, member.name)) wav = await store.audio(slot).catch(() => null);
        wav ??= await tts.synthesize(fill(line.text, { name: member.name }), undefined, {
          cache: false,
        });
        return { wav, source: "generated" };
      }
      return {
        wav: await tts.synthesize(template.slice(0, TTS_TEXT_MAX_LENGTH)),
        source: "template",
      };
    },

    activity() {
      lastActiveAt = now().getTime();
      if (conf().lines.idleOnly) job?.abort();
    },

    async try({ status: state, name }) {
      if (!enabled()) {
        throw new LinesError("「セリフを作る」と読み上げをオンにすると試せます", 409);
      }
      if (trying) throw new LinesError("ほかのセリフを試している途中です", 409);
      trying = true;
      // 作り置きの途中なら止めて、こちらを先にする
      job?.abort();
      try {
        await runner.idle();
        const ready = await ensureModel();
        publish();
        if (ready !== true) {
          throw new LinesError(
            llmState.state === "downloading"
              ? "モデルを取得している途中です。終わってから試してください"
              : "LLM の用意ができていません",
            503,
          );
        }
        const signal = AbortSignal.timeout(conf().lines.timeoutSeconds * 1000);
        const result = await generate(state, signal);
        return {
          text: result.parsed.line === null ? null : fill(result.parsed.line, { name }),
          raw: result.raw,
          problem: result.parsed.problem,
          elapsedMs: result.elapsedMs,
          weather: result.weather,
          news: result.news,
        };
      } catch (error) {
        if (error instanceof LinesError) throw error;
        if (error instanceof LlmUnreachableError) throw new LinesError(error.message, 503);
        if (isTimeout(error)) {
          throw new LinesError(`${conf().lines.timeoutSeconds} 秒以内に作れませんでした`, 503);
        }
        throw new LinesError(messageOf(error), 503);
      } finally {
        trying = false;
        publish();
        void runner.trigger();
      }
    },

    start() {
      if (running) return;
      running = true;
      syncTopics();
      void loadMembers();
      runner.start();
    },

    async stop() {
      running = false;
      job?.abort();
      runner.stop();
      syncTopics();
      await runner.idle();
      store.close();
    },
  };
}
