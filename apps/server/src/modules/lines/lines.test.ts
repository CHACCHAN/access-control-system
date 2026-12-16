import { afterEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  type LinesStatus,
  type MemberView,
  type Settings,
  type TopicsStatus,
} from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import type { MembersService } from "../members";
import type { SettingsService } from "../settings";
import type { TtsService } from "../tts";
import { type ChatRequest, createLlmClient, type LlmClient, LlmUnreachableError } from "./llm";
import { buildUserPrompt, checkLine, formatDate, formatTime, parseLine } from "./prompt";
import { createLinesService, type LinesService } from "./service";
import { createMemoryLineStore, type LineStore } from "./store";
import {
  describeWeather,
  filterHeadlines,
  parseFeed,
  splitWords,
  type TopicsService,
} from "./topics";

// ---- プロンプトと検査 ----

describe("LLM に渡す文", () => {
  const template =
    "場面: {situation}\n日付: {date}\n天気: {weather}\nニュース: {news}\n{maxLength} 文字で {name} を入れて";
  const input = {
    situation: "迎える",
    date: "12月3日(木)",
    time: "午後3時20分",
    weather: "晴れ",
    news: "新しい衛星",
    maxLength: 40,
  };

  test("置き場所を埋め、{name} はそのまま残す", () => {
    expect(buildUserPrompt(template, input)).toBe(
      "場面: 迎える\n日付: 12月3日(木)\n天気: 晴れ\nニュース: 新しい衛星\n40 文字で {name} を入れて",
    );
  });

  test("天気やニュースを渡さないときは、その行を省く", () => {
    expect(buildUserPrompt(template, { ...input, weather: null, news: null })).toBe(
      "場面: 迎える\n日付: 12月3日(木)\n40 文字で {name} を入れて",
    );
  });

  test("日付と時刻は日本語の書き方にする", () => {
    const at = new Date(2026, 11, 3, 15, 5);
    expect(formatDate(at)).toBe("12月3日(木)");
    expect(formatTime(at)).toBe("午後3時5分");
    expect(formatTime(new Date(2026, 11, 3, 0, 30))).toBe("午前0時30分");
  });
});

describe("セリフの検査", () => {
  test("JSON の text を取り出し、改行をつなげる", () => {
    expect(parseLine('{"text":"{name}さん、\\nおかえり!"}', 30)).toEqual({
      line: "{name}さん、おかえり!",
      problem: null,
    });
  });

  test("読めない JSON は使わない", () => {
    expect(parseLine('{"text":"{name}さん', 30).problem).toContain("JSON");
  });

  test("{name} はちょうど 1 つ。ほかの { } ・長すぎ・URL・絵文字は使わない", () => {
    expect(checkLine("おかえりなさい", 30)).toContain("ありません");
    expect(checkLine("{name}さん、{name}さん", 30)).toContain("2 つ以上");
    expect(checkLine("{name}さん、{weather}", 30)).toContain("{ }");
    expect(checkLine("{name}さん、あいうえおかきくけこ", 10)).toContain("長すぎます");
    // {name} は長さに数えない
    expect(checkLine("{name}さん、あいうえおかき", 10)).toBeNull();
    expect(checkLine("{name}さん https://example.com", 60)).toContain("URL");
    expect(checkLine("{name}さん🎉", 60)).toContain("絵文字");
  });

  test("押したときのひとことは、名前の置き場所を含まないものだけ使う", () => {
    expect(checkLine("わっ、びっくりした", 30, false)).toBeNull();
    expect(checkLine("{name}さん、こんにちは", 30, false)).toContain("名前は使えません");
    expect(checkLine("わっ{weather}", 30, false)).toContain("{ }");
    expect(parseLine('{"text":"くすぐったいよ"}', 30, false)).toEqual({
      line: "くすぐったいよ",
      problem: null,
    });
  });
});

// ---- 話題 ----

describe("ニュースの見出し", () => {
  test("RSS の CDATA と文字参照を読む", () => {
    const xml = `<?xml version="1.0"?><rss><channel><title>Yahoo!ニュース・トピックス - IT</title>
      <item><title><![CDATA[新しい&amp;速い CPU]]></title><pubDate>Thu, 03 Dec 2026 01:00:00 GMT</pubDate></item>
      <item><title>&#x30ED;&#12508;ットが走る</title></item>
      <item><description>見出しなし</description></item>
    </channel></rss>`;
    const { source, items } = parseFeed(xml);
    expect(source).toBe("Yahoo!ニュース・トピックス - IT");
    expect(items).toEqual([
      { title: "新しい&速い CPU", source, publishedAt: "2026-12-03T01:00:00.000Z" },
      { title: "ロボットが走る", source, publishedAt: null },
    ]);
  });

  test("Atom も読む", () => {
    const xml = `<feed><title>Feed</title><entry><title type="text">見出し</title><updated>2026-12-03T00:00:00Z</updated></entry></feed>`;
    expect(parseFeed(xml).items).toEqual([
      { title: "見出し", source: "Feed", publishedAt: "2026-12-03T00:00:00.000Z" },
    ]);
  });

  test("使わない言葉・古いもの・重なるものを外す", () => {
    const now = new Date("2026-12-03T12:00:00Z");
    const item = (title: string, publishedAt: string | null) => ({
      title,
      source: "s",
      publishedAt,
    });
    const { kept, excluded } = filterHeadlines(
      [
        item("新しい衛星", "2026-12-03T10:00:00Z"),
        item("新しい衛星", "2026-12-03T10:00:00Z"),
        item("大きな事故", "2026-12-03T10:00:00Z"),
        item("おととしの話", "2026-12-01T10:00:00Z"),
        item("日時のない話", null),
      ],
      { newsExclude: "事故、 火災\n地震", newsMaxAgeHours: 24 },
      now,
    );
    expect(kept.map((k) => k.title)).toEqual(["新しい衛星", "日時のない話"]);
    expect(excluded).toBe(2);
    expect(splitWords("a, b、c\n\nd ")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("天気の文", () => {
  const forecast = {
    current: { temperature_2m: 12.4, weather_code: 61 },
    daily: {
      weather_code: [3, 0],
      temperature_2m_max: [15.6, 14],
      temperature_2m_min: [8.2, 7],
      precipitation_probability_max: [70, 10],
    },
  };
  const topics = DEFAULT_SETTINGS.topics;

  test("選んだ項目だけを場所の名前と一緒に書く", () => {
    expect(
      describeWeather(forecast, { ...topics, weatherPlace: "習志野", weatherTomorrow: true }),
    ).toBe(
      "習志野の天気。今は小雨、気温12度。今日の最高気温は16度、最低気温は8度。今日の降水確率は70%。明日は快晴",
    );
    expect(
      describeWeather(forecast, {
        ...topics,
        weatherPlace: "",
        weatherNow: false,
        weatherToday: false,
        weatherRain: true,
      }),
    ).toBe("今日の降水確率は70%");
  });

  test("1 つも選んでいなければ null", () => {
    const none = {
      ...topics,
      weatherNow: false,
      weatherToday: false,
      weatherRain: false,
      weatherTomorrow: false,
    };
    expect(describeWeather(forecast, none)).toBeNull();
  });
});

// ---- LLM のサーバーとのやり取り ----

describe("LLM のクライアント", () => {
  test("/models の様子を読む(取得中は進み具合を足し合わせる)", async () => {
    const fetcher = (async () =>
      Response.json({
        data: [
          {
            id: "a/b:Q4",
            status: {
              value: "downloading",
              progress: { x: { done: 1, total: 4 }, y: { done: 2, total: 6 } },
            },
          },
          { id: "c/d:Q4", status: { value: "unloaded", failed: true, exit_code: 1 } },
          { id: "e/f:Q4", status: { value: "unloaded" } },
        ],
      })) as unknown as typeof fetch;
    const client = createLlmClient("http://llm/", fetcher);
    const signal = AbortSignal.timeout(1000);
    expect(await client.modelState("a/b:Q4", signal)).toEqual({
      state: "downloading",
      done: 3,
      total: 10,
    });
    expect((await client.modelState("c/d:Q4", signal)).state).toBe("failed");
    expect(await client.modelState("e/f:Q4", signal)).toEqual({ state: "available" });
    expect(await client.modelState("g/h:Q4", signal)).toEqual({ state: "missing" });
  });

  test("/models がない(1 つのモデルで起動した)サーバーは、そのまま使える", async () => {
    const fetcher = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    const client = createLlmClient("http://llm", fetcher);
    expect(await client.modelState("a/b", AbortSignal.timeout(1000))).toEqual({
      state: "available",
    });
  });

  test("返す形を JSON スキーマで縛って頼み、届かなければ LlmUnreachableError", async () => {
    let body: Record<string, unknown> = {};
    const fetcher = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return Response.json({ choices: [{ message: { content: '{"text":"x"}' } }] });
    }) as unknown as typeof fetch;
    const request: ChatRequest = {
      model: "a/b:Q4",
      system: "sys",
      user: "usr",
      maxLength: 46,
      temperature: 0.9,
      topP: 0.95,
      maxTokens: 160,
      signal: AbortSignal.timeout(1000),
    };
    expect(await createLlmClient("http://llm", fetcher).chat(request)).toBe('{"text":"x"}');
    expect(body.model).toBe("a/b:Q4");
    expect(body.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { schema: { properties: { text: { maxLength: 46 } }, required: ["text"] } },
    });

    const down = (async () => {
      throw new TypeError("connect ECONNREFUSED");
    }) as unknown as typeof fetch;
    await expect(createLlmClient("http://llm", down).chat(request)).rejects.toBeInstanceOf(
      LlmUnreachableError,
    );
  });
});

// ---- サービス ----

function fakeSettings(patch: (s: Settings) => void = () => {}) {
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.lines.enabled = true;
  settings.tts.enabled = true;
  settings.lines.idleAfterSeconds = 20;
  // 押したときのひとことは、それを見るテストだけで作る
  settings.lines.clickEnabled = false;
  patch(settings);
  const service: SettingsService = {
    current: () => settings,
    snapshot: () => ({ values: settings, overridden: [] }),
    patch: async () => ({ ok: true, snapshot: { values: settings, overridden: [] } }),
    revisions: async () => [],
  };
  return { settings, service };
}

const member = (id: string, name: string): MemberView => ({
  id,
  name,
  status: "left",
  since: "2026-12-03T00:00:00Z",
  iconUrl: null,
  upstreamId: null,
  faceCount: 1,
});

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

interface FakeLlm extends LlmClient {
  requests: ChatRequest[];
  /** 次の chat を止めておく(人が来たときに止まるかを見る) */
  hold: boolean;
  reply: (n: number) => string;
}

function fakeLlm(): FakeLlm {
  const llm: FakeLlm = {
    requests: [],
    hold: false,
    reply: (n) => JSON.stringify({ text: `{name}さん、セリフ${n}` }),
    modelState: async () => ({ state: "available" }),
    download: async () => {},
    async chat(request) {
      llm.requests.push(request);
      if (llm.hold) {
        await new Promise((_, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason), {
            once: true,
          });
        });
      }
      return llm.reply(llm.requests.length);
    },
  };
  return llm;
}

const decode = (wav: Uint8Array) => new TextDecoder().decode(wav);

function fakeTts() {
  const calls: { text: string; cache: boolean | undefined; speaker: number | undefined }[] = [];
  const tts: TtsService = {
    speakers: async () => [],
    async synthesize(text, voice, options) {
      calls.push({ text, cache: options?.cache, speaker: voice?.speaker });
      return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
    },
  };
  return { tts, calls };
}

const fakeTopics: TopicsService = {
  status: (): TopicsStatus => ({ weather: { state: "never" }, news: { state: "never" } }),
  refresh: async () => ({ weather: { state: "never" }, news: { state: "never" } }),
  pick: () => ({ weather: null, news: null }),
  start: () => {},
  stop: () => {},
};

async function until(check: () => boolean, label: string) {
  const deadline = Date.now() + 2000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`待ちきれませんでした: ${label}`);
    await Bun.sleep(2);
  }
}

describe("セリフの作り置き", () => {
  let service: LinesService | null = null;
  afterEach(async () => {
    await service?.stop();
    service = null;
  });

  function setup(
    options: { patch?: (s: Settings) => void; members?: MemberView[]; store?: LineStore } = {},
  ) {
    const { settings, service: settingsService } = fakeSettings(options.patch);
    const bus = new EventBus();
    let list = options.members ?? [member(A, "山田"), member(B, "佐藤")];
    const members = {
      list: async () => list,
    } as unknown as MembersService;
    const llm = fakeLlm();
    const { tts, calls } = fakeTts();
    const store = options.store ?? createMemoryLineStore();
    let clock = new Date(2026, 11, 3, 10, 0).getTime();
    const statuses: LinesStatus[] = [];
    bus.on("lines.status", ({ status }) => {
      statuses.push(status);
    });
    service = createLinesService({
      settings: settingsService,
      bus,
      members,
      tts,
      llm,
      store,
      topics: fakeTopics,
      now: () => new Date(clock),
      pollMs: 5,
    });
    return {
      settings,
      bus,
      llm,
      calls,
      store,
      statuses,
      lines: service,
      setMembers: (next: MemberView[]) => {
        list = next;
      },
      advance: (ms: number) => {
        clock += ms;
      },
    };
  }

  test("人がいなければ全員分 × 状態ごとに作り、音声も作って置く", async () => {
    const t = setup();
    t.lines.start();
    await until(() => t.lines.status().fresh === 6, "6 つそろう");
    expect(t.lines.status()).toMatchObject({ total: 6, ready: 6, fresh: 6, store: "memory" });
    await until(() => t.lines.status().activity === "done", "終わる");
    expect(t.llm.requests).toHaveLength(6);
    // 名前は LLM に渡さない
    expect(
      t.llm.requests.every((r) => !r.user.includes("山田") && !r.system.includes("山田")),
    ).toBe(true);
    // 作り置きの音声は tts のキャッシュに入れない
    expect(t.calls.every((c) => c.cache === false)).toBe(true);
    expect(t.calls.map((c) => c.text)).toContain("山田さん、セリフ1");
  });

  test("読み上げは作り置きの音声を使い、使ったものは作り直す", async () => {
    const t = setup();
    t.lines.start();
    await until(() => t.lines.status().activity === "done", "そろう");
    const synthesized = t.calls.length;

    const first = await t.lines.speak(A, "present");
    expect(first?.source).toBe("generated");
    expect(decode(first?.wav ?? new Uint8Array())).toMatch(/^山田さん、セリフ\d$/);
    // 置いておいた音声を返したので、VOICEVOX には頼んでいない
    expect(t.calls.length).toBe(synthesized);

    // 使ったものは作り直す。できるまでは前のものを使う
    await until(() => t.llm.requests.length === 7, "作り直す");
    await until(() => t.lines.status().fresh === 6, "作り直し終わる");
    const second = await t.lines.speak(A, "present");
    expect(decode(second?.wav ?? new Uint8Array())).toBe("山田さん、セリフ7");
  });

  test("キャラクタの切り替えのルールで選ばれるモデルの声で読み、声が変わったら音声を作り直す", async () => {
    const t = setup({
      patch: (s) => {
        s.character.models = s.character.models.map((m) =>
          m.id === "heroic" ? { ...m, ownVoice: true, speaker: 13 } : m,
        );
        // 帰宅を選んだときは、10 時台だけマッチョ
        s.character.rules = [
          {
            scene: "left",
            days: [0, 1, 2, 3, 4, 5, 6],
            from: "10:00",
            to: "11:00",
            models: ["heroic"],
            rotation: "minutes",
            rotationMinutes: 30,
          },
        ];
      },
    });
    t.lines.start();
    await until(() => t.lines.status().activity === "done", "そろう");
    const left = t.calls.filter((c) => c.text.includes("セリフ") && c.speaker === 13);
    expect(left).toHaveLength(2);
    expect(t.calls.filter((c) => c.speaker === undefined)).toHaveLength(4);

    // 置いておいた音声がいまの声と同じなので、そのまま返す
    const synthesized = t.calls.length;
    await t.lines.speak(A, "left");
    expect(t.calls.length).toBe(synthesized);

    // 11 時を過ぎると、帰宅のセリフは「読み上げ」の設定の声で作り直す
    t.advance(60 * 60_000);
    await until(
      () => t.calls.slice(synthesized).filter((c) => c.speaker === undefined).length >= 2,
      "作り直す",
    );
    const result = await t.lines.speak(B, "left");
    expect(result?.source).toBe("generated");
  });

  test("作り置きがなければ「読み上げ」の文を読み、その文が空の状態は読み上げない", async () => {
    const t = setup({
      patch: (s) => {
        s.lines.enabled = false;
        s.tts.phrases.away = "";
      },
    });
    t.lines.start();
    const result = await t.lines.speak(A, "present");
    expect(result?.source).toBe("template");
    expect(decode(result?.wav ?? new Uint8Array())).toBe(
      DEFAULT_SETTINGS.tts.phrases.present.replace("{name}", "山田"),
    );
    expect(await t.lines.speak(A, "away")).toBeNull();
    await expect(t.lines.speak("00000000-0000-4000-8000-0000000000ff", "present")).rejects.toThrow(
      "いません",
    );
    expect(t.llm.requests).toHaveLength(0);
  });

  test("人が来たら作りかけを止め、いなくなるまで待つ", async () => {
    const t = setup();
    t.llm.hold = true;
    t.lines.start();
    await until(() => t.llm.requests.length === 1, "作り始める");
    t.lines.activity();
    await until(() => t.lines.status().activity === "waiting", "待つ");
    expect(t.lines.status().fresh).toBe(0);
    expect(t.lines.status().lastError).toBeNull();

    // 決めた時間が過ぎたら、また作る
    t.llm.hold = false;
    t.advance(21_000);
    t.bus.emit("settings.changed", { keys: ["lines.idleAfterSeconds"] });
    await until(() => t.lines.status().fresh === 6, "作り終わる");
  });

  test("使えないセリフは捨て、続けて失敗したら休む", async () => {
    const t = setup({ patch: (s) => (s.lines.maxLength = 10) });
    t.llm.reply = () => JSON.stringify({ text: "おかえりなさい" });
    t.lines.start();
    await until(() => t.llm.requests.length === 3, "3 回試す");
    await until(() => t.lines.status().lastError !== null, "失敗を残す");
    expect(t.lines.status().lastError?.message).toContain("{name}");
    await Bun.sleep(20);
    // 3 回続けて失敗したので休んでいる
    expect(t.llm.requests).toHaveLength(3);
    expect(t.lines.status().fresh).toBe(0);
  });

  test("名前が変わったら音声だけ作り直し、いなくなった人の分は消す", async () => {
    const t = setup();
    t.lines.start();
    await until(() => t.lines.status().activity === "done", "そろう");
    const asked = t.llm.requests.length;

    t.setMembers([member(A, "山本")]);
    await t.bus.emit("members.changed", {});
    await until(
      () => t.calls.filter((c) => c.text.startsWith("山本")).length === 3,
      "音声を作り直す",
    );
    await until(() => t.lines.status().activity === "done", "終わる");
    expect(t.llm.requests.length).toBe(asked);
    expect([...(await t.store.all()).keys()].every((slot) => slot.startsWith(A))).toBe(true);
    expect(t.lines.status().total).toBe(3);
  });

  test("指示を変えたら作り直すが、それまでは前のセリフを使う", async () => {
    const t = setup();
    t.lines.start();
    await until(() => t.lines.status().activity === "done", "そろう");
    t.llm.hold = true;
    t.settings.lines.systemPrompt = "新しい指示 {name}";
    await t.bus.emit("settings.changed", { keys: ["lines.systemPrompt"] });
    await until(() => t.llm.requests.length === 7, "作り直し始める");
    expect(t.lines.status()).toMatchObject({ ready: 6, fresh: 0 });
    expect((await t.lines.speak(B, "left"))?.source).toBe("generated");
  });

  test("日をまたいだセリフは使わない", async () => {
    const t = setup();
    t.lines.start();
    await until(() => t.lines.status().activity === "done", "そろう");
    t.llm.hold = true;
    t.advance(14 * 3_600_000);
    expect(t.lines.status().ready).toBe(0);
    expect((await t.lines.speak(A, "present"))?.source).toBe("template");
  });

  test("LLM に届かなければ待ち、モデルがなければ取得させる", async () => {
    const t = setup();
    let state: "missing" | "downloading" | "available" = "missing";
    const downloads: string[] = [];
    t.llm.modelState = async () => {
      if (state === "downloading") return { state: "downloading", done: 5, total: 10 };
      return { state };
    };
    t.llm.download = async (model) => {
      downloads.push(model);
      state = "downloading";
    };
    t.lines.start();
    await until(() => t.lines.status().llm.state === "downloading", "取得する");
    expect(downloads).toEqual([DEFAULT_SETTINGS.lines.model]);
    await until(
      () => t.statuses.some((s) => s.llm.state === "downloading" && s.llm.done === 5),
      "進み具合を知らせる",
    );
    state = "available";
    await until(() => t.lines.status().fresh === 6, "作る");

    t.llm.modelState = async () => {
      throw new LlmUnreachableError("届きません");
    };
    await t.bus.emit("settings.changed", { keys: ["lines.model"] });
    await until(() => t.lines.status().llm.state === "unreachable", "届かない");
  });

  /** 押したときのひとことの指示なら名前のない文を、それ以外は名前のある文を返す */
  const replyByPrompt = (llm: FakeLlm) => (n: number) =>
    llm.requests.at(-1)?.system === DEFAULT_SETTINGS.lines.clickSystemPrompt
      ? JSON.stringify({ text: `わっ${n}` })
      : JSON.stringify({ text: `{name}さん、セリフ${n}` });

  test("押したときのひとことも作り、押すと作り置きから読んで、読んだものから作り直す", async () => {
    const t = setup({
      patch: (s) => {
        s.lines.clickEnabled = true;
        s.lines.clickCount = 2;
      },
    });
    t.llm.reply = replyByPrompt(t.llm);
    t.lines.start();
    await until(() => t.lines.status().activity === "done", "そろう");
    expect(t.lines.status().click).toEqual({ total: 2, ready: 2, fresh: 2 });
    // 状態ごとのセリフを先に作る
    expect(t.llm.requests).toHaveLength(8);
    expect(t.llm.requests.slice(6).every((r) => r.maxLength === 30)).toBe(true);
    expect([...(await t.store.all()).keys()]).toEqual(
      expect.arrayContaining(["click:0", "click:1"]),
    );
    const synthesized = t.calls.length;

    const first = await t.lines.click("standard");
    expect(first?.source).toBe("generated");
    const text = decode(first?.wav ?? new Uint8Array());
    expect(text).toMatch(/^わっ\d$/);
    // 同じ声なので、置いておいた音声を返した
    expect(t.calls.length).toBe(synthesized);
    // 続けて押すと、もう 1 つの方を読む
    const second = await t.lines.click("standard");
    expect(decode(second?.wav ?? new Uint8Array())).not.toBe(text);

    await until(() => t.llm.requests.length === 10, "読んだものを作り直す");
    await until(() => t.lines.status().click.fresh === 2, "作り直し終わる");
  });

  test("押したときに別の声のモデルが出ていれば、その声で読み直す", async () => {
    const t = setup({
      patch: (s) => {
        s.lines.clickEnabled = true;
        s.lines.clickCount = 1;
        const chibi = s.character.models.find((m) => m.id === "chibi");
        if (chibi) Object.assign(chibi, { ownVoice: true, speaker: 7 });
      },
    });
    t.llm.reply = replyByPrompt(t.llm);
    t.lines.start();
    await until(() => t.lines.status().activity === "done", "そろう");
    const result = await t.lines.click("chibi");
    expect(result?.source).toBe("generated");
    expect(t.calls.at(-1)).toMatchObject({ speaker: 7 });
  });

  test("作り置きがなければ「押したときの文」から選び、空なら読まない", async () => {
    const t = setup({
      patch: (s) => {
        s.lines.enabled = false;
        s.character.clickPhrases = "わっ\n\n  ";
      },
    });
    const result = await t.lines.click("standard");
    expect(result?.source).toBe("template");
    expect(decode(result?.wav ?? new Uint8Array())).toBe("わっ");
    t.settings.character.clickPhrases = "";
    expect(await t.lines.click("standard")).toBeNull();
    t.settings.tts.enabled = false;
    t.settings.character.clickPhrases = "わっ";
    expect(await t.lines.click("standard")).toBeNull();
  });

  test("作っておく数を減らしたら、多いぶんを消す", async () => {
    const t = setup({
      patch: (s) => {
        s.lines.clickEnabled = true;
        s.lines.clickCount = 3;
      },
    });
    t.llm.reply = replyByPrompt(t.llm);
    t.lines.start();
    await until(() => t.lines.status().click.ready === 3, "そろう");
    t.settings.lines.clickCount = 1;
    await t.bus.emit("settings.changed", { keys: ["lines.clickCount"] });
    await until(() => t.lines.status().click.total === 1, "数が変わる");
    const clicks = async () =>
      [...(await t.store.all()).keys()].filter((slot) => slot.startsWith("click:"));
    const deadline = Date.now() + 2000;
    while ((await clicks()).length !== 1 && Date.now() < deadline) await Bun.sleep(2);
    expect(await clicks()).toEqual(["click:0"]);
  });

  test("試しに作るときは、作り置きを止めて先に作る", async () => {
    const t = setup();
    t.llm.hold = true;
    t.lines.start();
    await until(() => t.llm.requests.length === 1, "作り置きを始める");
    t.llm.hold = false;
    const result = await t.lines.try({ status: "away", name: "テスト" });
    expect(result.text).toMatch(/^テストさん、セリフ\d$/);
    expect(result.problem).toBeNull();
    expect(t.llm.requests[1]?.user).toContain(DEFAULT_SETTINGS.lines.situations.away);
  });

  test("押したときのひとことも試せる(名前を入れない)", async () => {
    const t = setup();
    t.llm.reply = replyByPrompt(t.llm);
    const result = await t.lines.try({ kind: "click" });
    expect(result.text).toMatch(/^わっ\d$/);
    expect(t.llm.requests.at(-1)?.system).toBe(DEFAULT_SETTINGS.lines.clickSystemPrompt);
  });
});
