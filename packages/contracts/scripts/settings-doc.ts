/**
 * docs/settings/settings.md の「設定項目の一覧」を、設定のスキーマ(sections.ts)から作り直す。
 *
 *   bun run docs:settings
 *
 * 一覧が古いままだと settings-doc.test.ts が失敗する。項目を足したり説明を変えたりしたら実行する。
 */
import { z } from "zod";
import { DEFAULT_SETTINGS, settingsSections } from "../src/settings";

const ROOT = new URL("../../../", import.meta.url).pathname;
export const DOC_PATH = `${ROOT}docs/settings/settings.md`;
const START = "<!-- settings-table:start -->";
const END = "<!-- settings-table:end -->";

type JsonSchema = {
  type?: string;
  title?: string;
  description?: string;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  enum?: string[];
  enumLabels?: Record<string, string>;
  unit?: string;
  step?: number;
  ui?: string;
  secret?: boolean;
  properties?: Record<string, JsonSchema>;
};

/** 表のセルに入れられるようにする */
const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", "<br>");
const code = (text: string) => `\`${text}\``;
/** zod の int() は安全な整数の上限を付けるので、範囲の指定がないのと同じに扱う */
const bounded = (value: number | undefined): value is number =>
  value !== undefined && Math.abs(value) < Number.MAX_SAFE_INTEGER;

function formatDefault(value: unknown, schema: JsonSchema): string {
  if (typeof value === "boolean") return value ? "オン" : "オフ";
  if (typeof value === "number") return schema.unit ? `${value} ${schema.unit}` : String(value);
  if (typeof value === "string") {
    if (schema.enum) return schema.enumLabels?.[value] ?? value;
    if (value === "") return "(空)";
    // 改行を含む文は行ごとに分けて見せる
    return value.split("\n").map(code).join("<br>");
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const children = schema.properties ?? {};
    return Object.entries(value)
      .map(([key, child]) => {
        const childSchema = children[key] ?? {};
        return `${childSchema.title ?? key}: ${formatDefault(child, childSchema)}`;
      })
      .join("<br>");
  }
  return code(JSON.stringify(value));
}

function formatRange(schema: JsonSchema): string {
  if (schema.type === "number" || schema.type === "integer") {
    const parts: string[] = [];
    const { minimum: min, maximum: max } = schema;
    if (bounded(min) || bounded(max)) {
      parts.push(`${bounded(min) ? min : ""}〜${bounded(max) ? max : ""}`);
    }
    if (schema.step !== undefined) parts.push(`刻み ${schema.step}`);
    else if (schema.type === "integer") parts.push("整数");
    if (schema.ui === "ttsSpeaker") parts.push("VOICEVOX の一覧から選ぶ");
    return parts.join("、");
  }
  if (schema.enum) return schema.enum.map((v) => schema.enumLabels?.[v] ?? v).join(" / ");
  if (schema.type === "string") {
    const parts: string[] = [];
    const ui: Record<string, string> = {
      url: "URL",
      time: "時刻(HH:MM)",
      color: "色",
      textarea: "複数行",
    };
    if (schema.secret) parts.push("秘密の値(キオスクへ送る値と変更履歴では伏せる)");
    if (schema.ui && ui[schema.ui]) parts.push(ui[schema.ui] as string);
    if (schema.maxLength !== undefined) parts.push(`${schema.maxLength} 文字まで`);
    return parts.join("、");
  }
  if (schema.type === "object") {
    const children = Object.values(schema.properties ?? {});
    const ranges = [...new Set(children.map(formatRange))].filter(Boolean);
    const extra = schema.ui === "cameraResolution" ? ["いまのカメラが出せる最大まで"] : [];
    if (ranges.length === 1) return [`それぞれ ${ranges[0]}`, ...extra].join("、");
    // 子ごとに範囲が違うときは、子の名前を付けて並べる
    const perChild = Object.entries(schema.properties ?? {})
      .map(([key, child]) => [child.title ?? key, formatRange(child)])
      .filter(([, range]) => range)
      .map(([title, range]) => `${title}: ${range}`);
    return [...perChild, ...extra].join("<br>");
  }
  return "";
}

/** 一覧の部分(START と END の間)の中身 */
export function renderTable(): string {
  const lines: string[] = [];
  const sections = Object.entries(settingsSections);

  lines.push("| 節 | キー | 項目数 |", "| --- | --- | --- |");
  for (const [key, section] of sections) {
    lines.push(`| ${section.title} | ${code(key)} | ${Object.keys(section.fields).length} |`);
  }

  for (const [sectionKey, section] of sections) {
    lines.push("", `### ${section.title}(${code(sectionKey)})`, "");
    if (section.description) lines.push(section.description, "");
    lines.push("| キー | 項目 | 既定値 | 範囲・選び方 | 説明 |", "| --- | --- | --- | --- | --- |");
    const defaults = DEFAULT_SETTINGS[sectionKey as keyof typeof DEFAULT_SETTINGS] as Record<
      string,
      unknown
    >;
    for (const [field, fieldSchema] of Object.entries(section.fields)) {
      const schema = z.toJSONSchema(fieldSchema as z.ZodType, { io: "input" }) as JsonSchema;
      const row = [
        code(`${sectionKey}.${field}`),
        cell(schema.title ?? field),
        cell(formatDefault(defaults[field], schema)),
        cell(formatRange(schema)),
        cell(schema.description ?? ""),
      ];
      lines.push(`| ${row.join(" | ")} |`);
    }
  }
  return lines.join("\n");
}

/** Biome で整形する(bun run lint が通る形にそろえる。表の列もそろえられる) */
async function format(text: string): Promise<string> {
  // node_modules/.bin/biome は node 用のスクリプトなので、node のない環境(bun test を直接走らせたとき)でも動くよう Bun で起動する
  const proc = Bun.spawn(
    [process.execPath, `${ROOT}node_modules/.bin/biome`, "format", `--stdin-file-path=${DOC_PATH}`],
    {
      cwd: ROOT,
      stdin: new Blob([text]),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`Biome で整形できませんでした: ${err}`);
  return out;
}

/** 文書の一覧の部分だけを差し替え、整形した全文 */
export async function renderDoc(current: string): Promise<string> {
  const start = current.indexOf(START);
  const end = current.indexOf(END);
  if (start < 0 || end < start) {
    throw new Error(`${DOC_PATH} に ${START} と ${END} がありません`);
  }
  return format(
    `${current.slice(0, start + START.length)}\n\n${renderTable()}\n\n${current.slice(end)}`,
  );
}

if (import.meta.main) {
  const current = await Bun.file(DOC_PATH).text();
  const next = await renderDoc(current);
  if (next === current) {
    console.log("設定項目の一覧は最新です");
  } else {
    await Bun.write(DOC_PATH, next);
    console.log(`${DOC_PATH} の設定項目の一覧を作り直しました`);
  }
}
