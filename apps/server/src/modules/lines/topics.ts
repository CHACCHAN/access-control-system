import type { NewsHeadline, Settings, TopicsStatus } from "@acs/contracts";
import { z } from "zod";
import { createRunner } from "../../lib/runner";
import type { SettingsService } from "../settings";

/**
 * セリフに混ぜる話題: 天気(Open-Meteo)とニュースの見出し(RSS / Atom)。どちらもキーは要らない。
 * セリフを作る設定がオンのときだけ、決まった間隔で取り直す。docs/audio/lines.md
 */

type TopicsSettings = Settings["topics"];

/** WMO の天気コード → 日本語(Open-Meteo の weather_code) */
const WEATHER_LABELS: Record<number, string> = {
  0: "快晴",
  1: "晴れ",
  2: "晴れときどきくもり",
  3: "くもり",
  45: "霧",
  48: "霧",
  51: "霧雨",
  53: "霧雨",
  55: "強い霧雨",
  56: "冷たい霧雨",
  57: "冷たい霧雨",
  61: "小雨",
  63: "雨",
  65: "強い雨",
  66: "冷たい雨",
  67: "冷たい雨",
  71: "小雪",
  73: "雪",
  75: "大雪",
  77: "雪",
  80: "にわか雨",
  81: "にわか雨",
  82: "激しいにわか雨",
  85: "にわか雪",
  86: "激しいにわか雪",
  95: "雷雨",
  96: "ひょうまじりの雷雨",
  99: "ひょうまじりの雷雨",
};

const weatherLabel = (code: number | null | undefined) =>
  code === null || code === undefined ? null : (WEATHER_LABELS[code] ?? null);

const forecastSchema = z.object({
  current: z
    .object({ temperature_2m: z.number().nullable(), weather_code: z.number().nullable() })
    .optional(),
  daily: z
    .object({
      weather_code: z.array(z.number().nullable()),
      temperature_2m_max: z.array(z.number().nullable()),
      temperature_2m_min: z.array(z.number().nullable()),
      precipitation_probability_max: z.array(z.number().nullable()),
    })
    .optional(),
});
export type Forecast = z.infer<typeof forecastSchema>;

export function weatherUrl(settings: TopicsSettings) {
  const url = new URL(settings.weatherApiUrl);
  url.searchParams.set("latitude", String(settings.latitude));
  url.searchParams.set("longitude", String(settings.longitude));
  url.searchParams.set("current", "temperature_2m,weather_code");
  url.searchParams.set(
    "daily",
    "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
  );
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "2");
  return url;
}

const round = (value: number) => Math.round(value);

/** LLM に渡す天気の文。選んだ項目が 1 つも取れなければ null */
export function describeWeather(forecast: Forecast, settings: TopicsSettings): string | null {
  const parts: string[] = [];
  const now = forecast.current;
  const daily = forecast.daily;
  if (settings.weatherNow && now) {
    const label = weatherLabel(now.weather_code);
    const temp = now.temperature_2m;
    if (label && temp !== null) parts.push(`今は${label}、気温${round(temp)}度`);
    else if (label) parts.push(`今は${label}`);
    else if (temp !== null) parts.push(`今の気温は${round(temp)}度`);
  }
  if (settings.weatherToday && daily) {
    const max = daily.temperature_2m_max[0];
    const min = daily.temperature_2m_min[0];
    if (max != null && min != null)
      parts.push(`今日の最高気温は${round(max)}度、最低気温は${round(min)}度`);
  }
  if (settings.weatherRain && daily) {
    const rain = daily.precipitation_probability_max[0];
    if (rain != null) parts.push(`今日の降水確率は${round(rain)}%`);
  }
  if (settings.weatherTomorrow && daily) {
    const label = weatherLabel(daily.weather_code[1]);
    if (label) parts.push(`明日は${label}`);
  }
  if (parts.length === 0) return null;
  const place = settings.weatherPlace.trim();
  return `${place ? `${place}の天気。` : ""}${parts.join("。")}`;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeXml(raw: string) {
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  const text = cdata ? (cdata[1] ?? "") : raw;
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&(\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const tagText = (xml: string, tag: string) => {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? decodeXml(match[1] ?? "") : null;
};

/** RSS 2.0 か Atom の見出し。読めないものは飛ばす */
export function parseFeed(xml: string): { source: string; items: NewsHeadline[] } {
  const head = xml.split(/<item[\s>]|<entry[\s>]/i)[0] ?? "";
  const source = tagText(head, "title") ?? "";
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  const items: NewsHeadline[] = [];
  for (const block of blocks) {
    const title = tagText(block, "title");
    if (!title) continue;
    const date =
      tagText(block, "pubDate") ?? tagText(block, "published") ?? tagText(block, "updated");
    const time = date ? new Date(date) : null;
    items.push({
      title,
      source,
      publishedAt: time && !Number.isNaN(time.getTime()) ? time.toISOString() : null,
    });
  }
  return { source, items };
}

/** カンマ・読点・改行で区切った言葉 */
export const splitWords = (value: string) =>
  value
    .split(/[,、\n]/)
    .map((word) => word.trim())
    .filter((word) => word !== "");

/** 使わない言葉を含むもの・古いもの・重なるものを外す。外した数も返す */
export function filterHeadlines(
  items: NewsHeadline[],
  settings: Pick<TopicsSettings, "newsExclude" | "newsMaxAgeHours">,
  now: Date,
) {
  const words = splitWords(settings.newsExclude);
  const oldest = now.getTime() - settings.newsMaxAgeHours * 3_600_000;
  const seen = new Set<string>();
  const kept: NewsHeadline[] = [];
  let excluded = 0;
  for (const item of items) {
    if (seen.has(item.title)) continue;
    seen.add(item.title);
    const tooOld = item.publishedAt !== null && new Date(item.publishedAt).getTime() < oldest;
    if (tooOld || words.some((word) => item.title.includes(word))) {
      excluded++;
      continue;
    }
    kept.push(item);
  }
  return { kept, excluded };
}

export interface TopicsService {
  status(): TopicsStatus;
  /** 今すぐ取り直す(設定画面の「取り直す」) */
  refresh(): Promise<TopicsStatus>;
  /** セリフ 1 つ分の話題。割合(0〜100)で、天気とニュースをそれぞれ入れるかを決める */
  pick(chance: { weatherPercent: number; newsPercent: number }): {
    weather: string | null;
    news: NewsHeadline | null;
  };
  start(): void;
  stop(): void;
}

export function createTopicsService(deps: {
  settings: SettingsService;
  fetch?: typeof fetch;
  now?: () => Date;
  random?: () => number;
}): TopicsService {
  const { settings } = deps;
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const random = deps.random ?? Math.random;

  let weather: TopicsStatus["weather"] = { state: "never" };
  let news: TopicsStatus["news"] = { state: "never" };
  /** 取った天気(項目の選び方を変えたらすぐ文を作り直せるように、元の値を残す) */
  let forecast: Forecast | null = null;
  let headlines: NewsHeadline[] = [];

  const current = () => settings.current().topics;
  const signal = () => AbortSignal.timeout(current().timeoutSeconds * 1000);

  function describe() {
    if (weather.state !== "ok" || !forecast) return;
    weather = { ...weather, summary: describeWeather(forecast, current()) };
  }

  async function loadWeather() {
    const at = now().toISOString();
    try {
      const res = await fetchImpl(weatherUrl(current()), { signal: signal() });
      if (!res.ok) throw new Error(`天気の API が ${res.status} を返しました`);
      forecast = forecastSchema.parse(await res.json());
      weather = { state: "ok", summary: null, fetchedAt: at };
      describe();
    } catch (error) {
      weather = {
        state: "error",
        error: `天気を取れません: ${error instanceof Error ? error.message : String(error)}`,
        checkedAt: at,
      };
    }
  }

  async function loadNews() {
    const at = now().toISOString();
    const feeds = splitWords(current().newsFeeds.replace(/\s+/g, "\n")).filter((url) =>
      /^https?:\/\//.test(url),
    );
    if (feeds.length === 0) {
      headlines = [];
      news = { state: "ok", headlines: [], excluded: 0, failed: [], fetchedAt: at };
      return;
    }
    const results = await Promise.all(
      feeds.map(async (url) => {
        try {
          const res = await fetchImpl(url, {
            signal: signal(),
            headers: { "User-Agent": "acs-kiosk" },
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return { url, items: parseFeed(await res.text()).items };
        } catch (error) {
          return { url, error: error instanceof Error ? error.message : String(error) };
        }
      }),
    );
    const failed = results.flatMap((result) =>
      "error" in result ? [{ url: result.url, error: result.error ?? "" }] : [],
    );
    if (failed.length === feeds.length) {
      news = {
        state: "error",
        error: `ニュースを取れません: ${failed.map((f) => f.error).join(" / ")}`,
        checkedAt: at,
      };
      return;
    }
    const all = results.flatMap((result) => ("items" in result ? (result.items ?? []) : []));
    const { kept, excluded } = filterHeadlines(all, current(), now());
    headlines = kept;
    news = { state: "ok", headlines: kept, excluded, failed, fetchedAt: at };
  }

  const weatherRunner = createRunner({
    name: "lines.weather",
    task: async () => {
      await loadWeather();
      return undefined;
    },
    interval: () => current().weatherRefreshMinutes * 60_000,
  });
  const newsRunner = createRunner({
    name: "lines.news",
    task: async () => {
      await loadNews();
      return undefined;
    },
    interval: () => current().newsRefreshMinutes * 60_000,
  });

  return {
    status: () => ({ weather, news }),
    async refresh() {
      await Promise.all([loadWeather(), loadNews()]);
      return { weather, news };
    },
    pick({ weatherPercent, newsPercent }) {
      describe();
      const summary = weather.state === "ok" ? weather.summary : null;
      const useWeather = summary !== null && random() * 100 < weatherPercent;
      const useNews = headlines.length > 0 && random() * 100 < newsPercent;
      const index = Math.floor(random() * headlines.length);
      return {
        weather: useWeather ? summary : null,
        news: useNews ? (headlines[Math.min(index, headlines.length - 1)] ?? null) : null,
      };
    },
    start() {
      weatherRunner.start();
      newsRunner.start();
    },
    stop() {
      weatherRunner.stop();
      newsRunner.stop();
    },
  };
}
