import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, type Settings } from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { createTtsService } from "./service";
import { TtsUnavailableError } from "./types";

function fakeSettings(tts: Partial<Settings["tts"]> = {}): SettingsService {
  const current = { ...DEFAULT_SETTINGS, tts: { ...DEFAULT_SETTINGS.tts, ...tts } };
  return {
    current: () => current,
    snapshot: () => ({ values: current, defaults: DEFAULT_SETTINGS, overridden: [] }) as never,
    patch: async () => {
      throw new Error("not used");
    },
    revisions: async () => [],
  };
}

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** VOICEVOX のふりをする。audio_query は固定の query を返し、synthesis は受け取った値を WAV の代わりに返す */
function fakeVoicevox(options: { down?: boolean; status?: number } = {}) {
  const calls: Call[] = [];
  const fetcher = (async (input: string, init?: RequestInit) => {
    if (options.down) throw new TypeError("fetch failed");
    const url = new URL(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init?.method ?? "GET", path: `${url.pathname}${url.search}`, body });
    if (options.status) return new Response("bad", { status: options.status });
    if (url.pathname === "/speakers") {
      return Response.json([
        {
          name: "ずんだもん",
          styles: [
            { name: "ノーマル", id: 3, type: "talk" },
            { name: "ささやき", id: 22, type: "talk" },
          ],
        },
        { name: "波音リツ", styles: [{ name: "ノーマル", id: 9 }] },
        { name: "歌う人", styles: [{ name: "歌", id: 3000, type: "sing" }] },
      ]);
    }
    if (url.pathname === "/audio_query") {
      return Response.json({ accent_phrases: [], speedScale: 1, outputSamplingRate: 24000 });
    }
    if (url.pathname === "/synthesis") return new Response(JSON.stringify(body));
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

const text = (wav: Uint8Array) => new TextDecoder().decode(wav);

describe("tts", () => {
  test("話す声だけを、話者とスタイルの組で返す", async () => {
    const { fetcher } = fakeVoicevox();
    const tts = createTtsService({
      bus: new EventBus(),
      settings: fakeSettings(),
      baseUrl: "http://vv:50021/",
      fetch: fetcher,
    });
    expect(await tts.speakers()).toEqual([
      { id: 3, name: "ずんだもん", style: "ノーマル" },
      { id: 22, name: "ずんだもん", style: "ささやき" },
      { id: 9, name: "波音リツ", style: "ノーマル" },
    ]);
  });

  test("設定の声で読み方を作り、速さなどを当てはめて音声にする", async () => {
    const { calls, fetcher } = fakeVoicevox();
    const settings = fakeSettings({ speaker: 22, speedScale: 1.2, pitchScale: 0.05 });
    const tts = createTtsService({
      settings,
      bus: new EventBus(),
      baseUrl: "http://vv:50021",
      fetch: fetcher,
    });
    const wav = await tts.synthesize("山田さん、こんにちは");

    expect(calls.map((c) => `${c.method} ${c.path.split("?")[0]}`)).toEqual([
      "POST /audio_query",
      "POST /synthesis",
    ]);
    const query = new URLSearchParams(calls[0]?.path.split("?")[1]);
    expect(query.get("text")).toBe("山田さん、こんにちは");
    expect(query.get("speaker")).toBe("22");
    expect(calls[1]?.path).toBe("/synthesis?speaker=22");
    expect(JSON.parse(text(wav))).toMatchObject({
      accent_phrases: [],
      outputSamplingRate: 24000,
      speedScale: 1.2,
      pitchScale: 0.05,
      volumeScale: 1,
      intonationScale: 1,
    });
  });

  test("同じ声・同じ文は覚えておき、上限を超えたら古いものから捨てる", async () => {
    const { calls, fetcher } = fakeVoicevox();
    const settings = fakeSettings({ cacheEntries: 2 });
    const tts = createTtsService({
      settings,
      bus: new EventBus(),
      baseUrl: "http://vv",
      fetch: fetcher,
    });
    const synths = () => calls.filter((c) => c.path.startsWith("/synthesis")).length;

    await tts.synthesize("A");
    await tts.synthesize("A");
    expect(synths()).toBe(1);
    // 声を変えれば別の音声
    await tts.synthesize("A", { speaker: 9 });
    expect(synths()).toBe(2);
    await tts.synthesize("B");
    expect(synths()).toBe(3);
    // 上限 2 なので、いちばん古い「A(設定の声)」は捨てられている
    await tts.synthesize("A");
    expect(synths()).toBe(4);
  });

  test("VOICEVOX に届かない・失敗したときは TtsUnavailableError にする", async () => {
    const down = createTtsService({
      bus: new EventBus(),
      settings: fakeSettings(),
      baseUrl: "http://vv",
      fetch: fakeVoicevox({ down: true }).fetcher,
    });
    expect(down.speakers()).rejects.toBeInstanceOf(TtsUnavailableError);
    const failing = createTtsService({
      bus: new EventBus(),
      settings: fakeSettings(),
      baseUrl: "http://vv",
      fetch: fakeVoicevox({ status: 422 }).fetcher,
    });
    expect(failing.synthesize("A")).rejects.toThrow("422");
  });

  test("覚えておく数を下げたら、その場で古いものから捨てる", async () => {
    const { calls, fetcher } = fakeVoicevox();
    const settings = fakeSettings({ cacheEntries: 5 });
    const bus = new EventBus();
    const tts = createTtsService({ settings, bus, baseUrl: "http://vv", fetch: fetcher });
    const synths = () => calls.filter((c) => c.path.startsWith("/synthesis")).length;

    await tts.synthesize("A");
    await tts.synthesize("B");
    await tts.synthesize("C");
    expect(synths()).toBe(3);

    settings.current().tts.cacheEntries = 1;
    await bus.emit("settings.changed", { keys: ["tts.cacheEntries"] });
    // 上限を戻しても、捨てたものは戻らない(変えた時点で捨てている)
    settings.current().tts.cacheEntries = 5;
    await tts.synthesize("C");
    expect(synths()).toBe(3);
    await tts.synthesize("A");
    expect(synths()).toBe(4);
  });

  test("覚えておく数を 0 にしたら、覚えていた音声も使わない", async () => {
    const { calls, fetcher } = fakeVoicevox();
    const settings = fakeSettings({ cacheEntries: 2 });
    const tts = createTtsService({
      settings,
      bus: new EventBus(),
      baseUrl: "http://vv",
      fetch: fetcher,
    });
    const synths = () => calls.filter((c) => c.path.startsWith("/synthesis")).length;

    await tts.synthesize("A");
    settings.current().tts.cacheEntries = 0;
    await tts.synthesize("A");
    expect(synths()).toBe(2);
  });

  test("待つ時間は audio_query と synthesis を合わせて 1 回分", async () => {
    // 1 回の呼び出しは 0.2 秒。待つ時間 0.3 秒なら 1 回分は間に合うが、2 回分は間に合わない
    const slow = (async (input: string, init?: RequestInit) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 200);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(init.signal?.reason);
        });
      });
      const path = new URL(input).pathname;
      if (path === "/speakers") return Response.json([]);
      if (path === "/audio_query") return Response.json({ accent_phrases: [] });
      return new Response("wav");
    }) as typeof fetch;
    const tts = createTtsService({
      settings: fakeSettings({ timeoutSeconds: 0.3 }),
      bus: new EventBus(),
      baseUrl: "http://vv",
      fetch: slow,
    });

    expect(await tts.speakers()).toEqual([]);
    const error = await tts.synthesize("A").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TtsUnavailableError);
    expect((error as Error).message).toContain("0.3 秒以内");
  });
});
