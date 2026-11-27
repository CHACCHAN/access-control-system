import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  DEFAULT_SETTINGS,
  getFieldSchema,
  resolveSettings,
  SETTING_KEYS,
  settingsSections,
} from "./index";

describe("settings schema", () => {
  test("すべての項目に初期値と表示名がある", () => {
    for (const key of SETTING_KEYS) {
      const schema = getFieldSchema(key);
      expect(schema.safeParse(undefined).success, `${key} に default がない`).toBe(true);
      expect(z.toJSONSchema(schema).title, `${key} に title がない`).toBeString();
    }
  });

  test("セクションに表示名がある", () => {
    for (const section of Object.values(settingsSections)) {
      expect(section.title.length).toBeGreaterThan(0);
    }
  });

  test("上書きがなければ初期値になる", () => {
    expect(resolveSettings({})).toEqual({ settings: DEFAULT_SETTINGS, invalidKeys: [] });
  });

  test("上書きした項目だけ変わる", () => {
    const { settings, invalidKeys } = resolveSettings({ "recognition.matchThreshold": 0.7 });
    expect(invalidKeys).toEqual([]);
    expect(settings.recognition.matchThreshold).toBe(0.7);
    expect(settings.recognition.matchMargin).toBe(DEFAULT_SETTINGS.recognition.matchMargin);
  });

  test("入れ子の項目は足りない部分を初期値で補う", () => {
    const { settings } = resolveSettings({ "gesture.statusMap": { rock: "none" } });
    expect(settings.gesture.statusMap).toEqual({
      rock: "none",
      scissors: "away",
      paper: "left",
      thumbsUp: "none",
    });
  });

  test("ボタンの文字と状態の表示名は空にできない", () => {
    for (const key of [
      "confirmText.reject",
      "registerText.start",
      "registerText.retake",
    ] as const) {
      expect(getFieldSchema(key).safeParse("").success, key).toBe(false);
      expect(getFieldSchema(key).safeParse("  ").success, key).toBe(false);
    }
    // 空にするとボタンごと出さない項目は、空を許す
    expect(getFieldSchema("registerText.back").safeParse("").success).toBe(true);
    const labels = getFieldSchema("status.labels").safeParse({ present: "" });
    expect(labels.success).toBe(false);
    if (!labels.success) expect(labels.error.issues[0]?.message).toBe("空にできません");
  });

  test("不正な値と知らないキーは捨てて初期値に戻す", () => {
    const { settings, invalidKeys } = resolveSettings({
      "recognition.matchThreshold": 5,
      "gesture.enabled": "yes",
      "removed.key": 1,
    });
    expect(invalidKeys.sort()).toEqual([
      "gesture.enabled",
      "recognition.matchThreshold",
      "removed.key",
    ]);
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });
});
