import { fill } from "@acs/contracts";
import { z } from "zod";

/**
 * LLM に渡す文の組み立てと、返ってきたセリフの検査。
 * 名前は LLM に渡さない。LLM には {name} と書かせ、読み上げる直前に名前を入れる。
 */

export interface PromptInput {
  situation: string;
  /** 例: 12月3日(木) */
  date: string;
  /** 例: 午後3時20分 */
  time: string;
  /** 渡さないときは null。その置き場所がある行ごと省く */
  weather: string | null;
  news: string | null;
  maxLength: number;
}

/** {situation} などを入れる。天気やニュースを渡さないときは、その置き場所がある行を省く。{name} はそのまま残す */
export function buildUserPrompt(template: string, input: PromptInput) {
  const kept = template.split("\n").filter((line) => {
    if (input.weather === null && line.includes("{weather}")) return false;
    if (input.news === null && line.includes("{news}")) return false;
    return true;
  });
  return fill(kept.join("\n"), {
    situation: input.situation,
    date: input.date,
    time: input.time,
    maxLength: input.maxLength,
    ...(input.weather === null ? {} : { weather: input.weather }),
    ...(input.news === null ? {} : { news: input.news }),
  });
}

const parts = (format: Intl.DateTimeFormat, date: Date) => {
  const list = format.formatToParts(date);
  return (type: Intl.DateTimeFormatPartTypes) => list.find((p) => p.type === type)?.value ?? "";
};

const DATE_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  weekday: "short",
});
const TIME_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h11",
});

/** 例: 12月3日(木)。タイムゾーンは app の TZ(本番の compose で Asia/Tokyo) */
export function formatDate(date: Date) {
  const part = parts(DATE_FORMAT, date);
  return `${part("month")}月${part("day")}日(${part("weekday")})`;
}

/** 例: 午後3時20分 */
export function formatTime(date: Date) {
  const part = parts(TIME_FORMAT, date);
  return `${part("dayPeriod")}${part("hour")}時${Number(part("minute"))}分`;
}

/** その日を表す文字列(app の TZ)。日をまたいだセリフを作り直すのに使う */
export function localDay(date: Date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

const contentSchema = z.object({ text: z.string() });

/** 名前の置き場所 */
export const NAME = "{name}";

/**
 * LLM が返した JSON から、セリフを取り出して検査する。使えないときは problem に理由を入れる。
 * withName が true なら {name} を 1 回だけ、false なら 1 回も含まないものだけ使う
 */
export function parseLine(
  raw: string,
  maxLength: number,
  withName = true,
): { line: string; problem: null } | { line: null; problem: string } {
  let text: string;
  try {
    text = contentSchema.parse(JSON.parse(raw)).text;
  } catch {
    return { line: null, problem: "JSON として読めません(途中で打ち切られた可能性があります)" };
  }
  // 改行はつなげる(読み上げには要らない)
  const line = text.replace(/\s*\n\s*/g, "").trim();
  const problem = checkLine(line, maxLength, withName);
  return problem === null ? { line, problem: null } : { line: null, problem };
}

/**
 * セリフが使えるか。使えなければ理由。withName が true なら {name} を 1 回だけ含むこと、
 * false(キャラクタを押したときのひとこと)なら含まないこと
 */
export function checkLine(line: string, maxLength: number, withName = true): string | null {
  if (line === "") return "空です";
  const names = line.split(NAME).length - 1;
  if (withName && names === 0) return "名前の置き場所({name})がありません";
  if (withName && names > 1) return "名前の置き場所({name})が 2 つ以上あります";
  if (!withName && names > 0) return "名前の置き場所({name})があります(名前は使えません)";
  const rest = line.replace(NAME, "");
  if (/[{}｛｝]/.test(rest)) return withName ? "{name} のほかに { } があります" : "{ } があります";
  const length = [...rest].length;
  if (length > maxLength) return `長すぎます(${length} 文字。上限は ${maxLength} 文字)`;
  if (/https?:\/\/|www\./i.test(rest)) return "URL が入っています";
  if (/\p{Extended_Pictographic}/u.test(rest)) return "絵文字が入っています";
  return null;
}
