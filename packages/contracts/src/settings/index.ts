import { z } from "zod";
import { settingsSections } from "./sections";

export { defineSection, type SectionDefinition, type SectionInfo } from "./define";
export { settingsSections };

type Sections = typeof settingsSections;
export type SectionKey = keyof Sections;

/** 全設定のスキーマ。空のオブジェクトを parse すると全項目が初期値になる。 */
export const settingsSchema = z.object(
  Object.fromEntries(
    Object.entries(settingsSections).map(([key, section]) => [
      key,
      (section.schema as z.ZodObject).prefault({}),
    ]),
  ) as { [K in SectionKey]: z.ZodPrefault<Sections[K]["schema"]> },
);

export type Settings = z.infer<typeof settingsSchema>;

/** "<セクション>.<項目>" 形式のキー。DB にはこの単位で保存する。 */
export type SettingKey = {
  [S in SectionKey]: `${S}.${keyof Settings[S] & string}`;
}[SectionKey];

export const SETTING_KEYS = Object.entries(settingsSections).flatMap(([section, def]) =>
  Object.keys(def.fields).map((field) => `${section}.${field}`),
) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return (SETTING_KEYS as string[]).includes(key);
}

export function splitSettingKey(key: SettingKey): [section: SectionKey, field: string] {
  const [section, field] = key.split(".") as [SectionKey, string];
  return [section, field];
}

/** 項目 1 つ分の zod スキーマ */
export function getFieldSchema(key: SettingKey): z.ZodType {
  const [section, field] = splitSettingKey(key);
  return (settingsSections[section].fields as Record<string, z.ZodType>)[field] as z.ZodType;
}

export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({});

export interface ResolvedSettings {
  settings: Settings;
  /** 保存されていたが、今のスキーマでは不正だったキー(初期値で代用している) */
  invalidKeys: string[];
}

/**
 * DB に保存された上書き値から、有効な設定を組み立てる。
 * スキーマが変わって不正になった値は捨てて初期値に戻す(起動できなくなるのを防ぐ)。
 */
export function resolveSettings(overrides: Record<string, unknown>): ResolvedSettings {
  const invalidKeys: string[] = [];
  const nested: Record<string, Record<string, unknown>> = {};

  for (const [key, value] of Object.entries(overrides)) {
    if (!isSettingKey(key)) {
      invalidKeys.push(key);
      continue;
    }
    const parsed = getFieldSchema(key).safeParse(value);
    if (!parsed.success) {
      invalidKeys.push(key);
      continue;
    }
    const [section, field] = splitSettingKey(key);
    nested[section] ??= {};
    nested[section][field] = parsed.data;
  }

  return { settings: settingsSchema.parse(nested), invalidKeys };
}

/** 設定から項目 1 つ分の値を取り出す */
export function getSettingValue(settings: Settings, key: SettingKey): unknown {
  const [section, field] = splitSettingKey(key);
  return (settings[section] as Record<string, unknown>)[field];
}

// ---- API ----

/** GET /api/settings の応答 */
export interface SettingsSnapshot {
  /** 初期値と上書き値を合わせた、今有効な設定 */
  values: Settings;
  /** 初期値から変更されているキー */
  overridden: SettingKey[];
}

/** PATCH /api/settings の body */
export const settingsPatchSchema = z.object({
  /** 変更する項目(キー → 新しい値) */
  set: z.record(z.string(), z.unknown()).default({}),
  /** 初期値に戻す項目 */
  reset: z.array(z.string()).default([]),
});
export type SettingsPatch = z.input<typeof settingsPatchSchema>;

/** 項目ごとの検証エラー(キー → メッセージ) */
export type SettingsErrors = Record<string, string>;

export interface SettingRevisionDto {
  id: number;
  key: string;
  /** null は初期値 */
  before: unknown;
  after: unknown;
  changedAt: string;
}
