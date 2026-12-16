import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  characterVoice,
  fill,
  type LineSource,
  type LinesActivity,
  type LinesStatus,
  type LineTryRequest,
  type LineTryResponse,
  type LlmState,
  type MemberView,
  modelVoice,
  TTS_TEXT_MAX_LENGTH,
  type TtsVoice,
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
 * セリフの作り置き。人がいない間に、全員分 × 状態ごとのセリフと、キャラクタを押したときのひとこと
 * (lines.clickCount 個。名前は入れない)を LLM で作り、VOICEVOX で音声にして置いておく。
 * 読み上げたセリフは「使った」にして作り直す。作り直せるまでは前のものを使う。docs/audio/lines.md
 *
 * 作る順番:
 * 1. ないもの・古くなったもの(作ってから lines.maxAgeMinutes を過ぎた、前の日に作った)
 * 2. 使ったもの・作ったあとで設定(モデル・指示・場面・長さ)が変わったもの
 * 3. 声の設定や名前が変わって、音声だけ作り直すもの(LLM は使わない)
 * 4. もうすぐ古くなるもの
 * 同じ順番の中では、状態ごとのセリフを押したときのひとことより先に作る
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
  /**
   * キャラクタを押したときのひとことの音声。model(いま出ているモデルの ID)の声で読む。
   * 作り置きがあればそこから選び、なければ「押したときの文」から選ぶ。読むものがなければ null
   */
  click(
    model: string | undefined,
  ): Promise<{ wav: Uint8Array<ArrayBuffer>; source: LineSource } | null>;
  /** キオスクに人がいる(顔が映った・画面に触れた)。作りかけを止め、しばらく作らない */
  activity(): void;
  /** 今の設定で 1 つ作ってみる(置いておかない) */
  try(request: LineTryRequest): Promise<LineTryResponse>;
  readonly topics: TopicsService;
  start(): void;
  stop(): Promise<void>;
}

/** 作るもの: その人・その状態のセリフか、キャラクタを押したときのひとこと */
type Target = { type: "member"; member: MemberView; status: AttendanceStatus } | { type: "click" };

interface Job {
  target: Target;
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
/** 押したときのひとことの置き場所(click:0、click:1…)。メンバーの ID は UUID なので重ならない */
const CLICK_PREFIX = "click:";
const clickSlot = (n: number) => `${CLICK_PREFIX}${n}`;
const clickIndexOf = (slot: string) =>
  slot.startsWith(CLICK_PREFIX) ? Number(slot.slice(CLICK_PREFIX.length)) : null;
const CLICK: Target = { type: "click" };
/** 同じ順番なら、状態ごとのセリフを先に作る */
const CLICK_RANK_OFFSET = 0.5;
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
  /** 最後に読んだ、押したときのひとこと(続けて同じものを読まないように) */
  let lastClick: string | null = null;
  let trying = false;
  let running = false;
  let topicsOn = false;
  let published = "";

  const conf = () => settings.current();
  const enabled = () => conf().lines.enabled && conf().tts.enabled;
  const retryMs = () => conf().lines.retrySeconds * 1000;

  /** 作ったときの設定の指紋。変わったら作り直す */
  function promptKey(target: Target) {
    const lines = conf().lines;
    const source =
      target.type === "click"
        ? [lines.model, lines.clickSystemPrompt, lines.clickUserPrompt, lines.clickMaxLength]
        : [
            lines.model,
            lines.systemPrompt,
            lines.userPrompt,
            lines.situations[target.status],
            lines.maxLength,
          ];
    return Bun.hash(JSON.stringify(source)).toString(36);
  }

  /**
   * 押したときのひとことを置いておく場所。作る設定(lines.clickEnabled)か、キャラクタの
   * 「押すと反応する」がオフなら作らない
   */
  function clickSlots() {
    const { lines, character } = conf();
    if (!lines.clickEnabled || !character.enabled || !character.click) return [];
    return Array.from({ length: lines.clickCount }, (_, n) => clickSlot(n));
  }

  /**
   * その状態のセリフを読む声。キャラクタの切り替えのルールで、その状態を選んだときに出るモデルの声
   * (モデルの声を使わないなら undefined で、「読み上げ」の設定の声)
   */
  const voiceFor = (status: AttendanceStatus, at = now()) =>
    characterVoice(conf().character, status, at);

  /** 声の指紋。変わったら音声を作り直す */
  function voiceKey(voice: TtsVoice | undefined) {
    const t = { ...conf().tts, ...voice };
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

  /**
   * 作り置きの音声を読む声。押したときのひとことは、歩き回っているときに出るモデルの声で作っておく
   * (押したときに別のモデルが出ていれば、その声で読み直す)
   */
  const voiceOf = (target: Target, at = now()) =>
    target.type === "click"
      ? characterVoice(conf().character, "idle", at)
      : voiceFor(target.status, at);
  /** 音声に入れた名前(押したときのひとことには入れない) */
  const nameOf = (target: Target) => (target.type === "click" ? "" : target.member.name);

  const audioCurrent = (line: StoredLine, target: Target) =>
    line.audio !== null &&
    line.audio.voice === voiceKey(voiceOf(target)) &&
    line.audio.name === nameOf(target);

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
        if (!line.used && line.prompt === promptKey({ type: "member", member, status: state })) {
          fresh++;
        }
      }
    }
    const click = { total: 0, ready: 0, fresh: 0 };
    if (conf().lines.enabled) {
      const slots = clickSlots();
      click.total = slots.length;
      for (const slot of slots) {
        const line = index?.get(slot);
        if (!line || !usable(line, at)) continue;
        click.ready++;
        if (!line.used && line.prompt === promptKey(CLICK)) click.fresh++;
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
      click,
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

  /** いなくなった人のセリフと、作っておく数を減らしたぶんの押したときのひとことを消す */
  async function cleanup() {
    if (!index) return;
    const ids = new Set(members.map((member) => member.id));
    const count = conf().lines.clickCount;
    const isGone = (slot: string) => {
      const n = clickIndexOf(slot);
      return n === null ? !ids.has(memberOf(slot)) : !(n < count);
    };
    const gone = [...index.keys()].filter(isGone);
    for (const slot of failures.keys()) if (isGone(slot)) failures.delete(slot);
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
    // キャラクタの切り替えのルールで声が変わるかもしれないので、分が変わるたびに音声を確かめる
    const { character } = conf();
    if (character.enabled && character.rules.length > 0) {
      wake = Math.min(wake, Math.floor(time / 60_000 + 1) * 60_000);
    }
    const targets: { slot: string; target: Target }[] = [
      ...members.flatMap((member) =>
        ATTENDANCE_STATUSES.map((state) => ({
          slot: slotOf(member.id, state),
          target: { type: "member", member, status: state } as const,
        })),
      ),
      ...clickSlots().map((slot) => ({ slot, target: CLICK })),
    ];
    let best: { job: Job; rank: number; created: string } | null = null;
    for (const { slot, target } of targets) {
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
      else if (line.used || line.prompt !== promptKey(target)) rank = 1;
      else if (!audioCurrent(line, target)) {
        rank = 2;
        kind = "audio";
      } else if (time - created >= refreshMs) rank = 3;
      else {
        wake = Math.min(wake, created + refreshMs);
        continue;
      }
      if (target.type === "click") rank += CLICK_RANK_OFFSET;
      const candidate = { job: { target, slot, kind }, rank, created: line?.createdAt ?? "" };
      // 同じ順位なら古いものから
      if (!best || rank < best.rank || (rank === best.rank && candidate.created < best.created)) {
        best = candidate;
      }
    }
    return best ? { job: best.job } : { delay: Math.max(1000, wake - time) };
  }

  /** LLM で 1 つ作る(検査まで) */
  async function generate(
    target: { type: "click" } | { type: "member"; status: AttendanceStatus },
    signal: AbortSignal,
  ) {
    const lines = conf().lines;
    const click = target.type === "click";
    const maxLength = click ? lines.clickMaxLength : lines.maxLength;
    const topic = topics.pick(lines);
    const at = now();
    const user = buildUserPrompt(click ? lines.clickUserPrompt : lines.userPrompt, {
      situation: click ? "" : lines.situations[target.status],
      date: formatDate(at),
      time: formatTime(at),
      weather: topic.weather,
      news: topic.news?.title ?? null,
      maxLength,
    });
    const started = performance.now();
    const raw = await llm.chat({
      model: lines.model,
      system: click ? lines.clickSystemPrompt : lines.systemPrompt,
      user,
      // 状態ごとのセリフの text には {name} がそのまま入る
      maxLength: click ? maxLength : maxLength + NAME.length,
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
      parsed: parseLine(raw, maxLength, !click),
      elapsedMs: Math.round(performance.now() - started),
      weather: topic.weather,
      news: topic.news?.title ?? null,
    };
  }

  async function run(job: Job, signal: AbortSignal) {
    const { target, slot } = job;
    if (!index) return;
    const name = nameOf(target);
    if (job.kind === "audio") {
      const line = index.get(slot);
      if (!line) return;
      const voice = voiceOf(target);
      const wav = await tts.synthesize(fill(line.text, { name }), voice, { cache: false });
      const updated: StoredLine = { ...line, audio: { voice: voiceKey(voice), name } };
      await store.save(slot, updated, wav);
      index.set(slot, updated);
      return;
    }
    // 作っている間に設定が変わったら、作ったものを作り直す側に回す
    const prompt = promptKey(target);
    const { parsed } = await generate(target, signal);
    if (parsed.line === null) throw new LineProblemError(`使えないセリフでした: ${parsed.problem}`);
    const voice = voiceOf(target);
    const wav = await tts.synthesize(fill(parsed.line, { name }), voice, { cache: false });
    const entry: StoredLine = {
      text: parsed.line,
      createdAt: now().toISOString(),
      used: false,
      prompt,
      audio: { voice: voiceKey(voice), name },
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
    const voices = (key: string) => key.startsWith("tts.") || key.startsWith("character.");
    if (keys.some((key) => key.startsWith("lines.") || voices(key))) {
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
      const voice = voiceFor(state);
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
        if (audioCurrent(line, { type: "member", member, status: state })) {
          wav = await store.audio(slot).catch(() => null);
        }
        wav ??= await tts.synthesize(fill(line.text, { name: member.name }), voice, {
          cache: false,
        });
        return { wav, source: "generated" };
      }
      return {
        wav: await tts.synthesize(template.slice(0, TTS_TEXT_MAX_LENGTH), voice),
        source: "template",
      };
    },

    activity() {
      lastActiveAt = now().getTime();
      if (conf().lines.idleOnly) job?.abort();
    },

    async click(modelId) {
      const current = conf();
      if (!current.tts.enabled) return null;
      const { character } = current;
      // いま出ているモデルの声。一覧にないモデルなら、歩き回っているときに出るモデルの声
      const shown = character.models.find((m) => m.id === modelId);
      const voice = !character.enabled
        ? undefined
        : shown
          ? modelVoice(shown)
          : characterVoice(character, "idle", now());

      if (index && current.lines.enabled) {
        const at = now();
        const ready = clickSlots().flatMap((slot) => {
          const line = index?.get(slot);
          return line && usable(line, at) ? [{ slot, line }] : [];
        });
        // まだ読んでいないものから選ぶ。続けて同じものは読まない(ほかにあれば)
        const unread = ready.filter((c) => !c.line.used);
        const pool = (unread.length > 0 ? unread : ready).filter(
          (c, _, all) => all.length === 1 || c.slot !== lastClick,
        );
        const pick = pool[Math.floor(Math.random() * pool.length)];
        if (pick) {
          lastClick = pick.slot;
          if (!pick.line.used) {
            const used = { ...pick.line, used: true };
            index.set(pick.slot, used);
            store
              .save(pick.slot, used)
              .catch((error) => fail(`作り置きを書けません: ${messageOf(error)}`));
            void runner.trigger();
          }
          let wav: Uint8Array<ArrayBuffer> | null = null;
          if (pick.line.audio?.voice === voiceKey(voice)) {
            wav = await store.audio(pick.slot).catch(() => null);
          }
          wav ??= await tts.synthesize(pick.line.text, voice);
          return { wav, source: "generated" };
        }
      }

      const phrases = character.clickPhrases
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const choices = phrases.filter((p) => phrases.length === 1 || p !== lastClick);
      const phrase = choices[Math.floor(Math.random() * choices.length)];
      if (!phrase) return null;
      lastClick = phrase;
      return {
        wav: await tts.synthesize(phrase.slice(0, TTS_TEXT_MAX_LENGTH), voice),
        source: "template",
      };
    },

    async try(request) {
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
        const click = request.kind === "click";
        const result = await generate(
          click ? CLICK : { type: "member", status: request.status },
          signal,
        );
        const { line } = result.parsed;
        return {
          text: line === null ? null : click ? line : fill(line, { name: request.name }),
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
