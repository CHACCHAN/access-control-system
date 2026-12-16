import { describe, expect, test } from "bun:test";
import { characterVoice, pickCharacterModel, withinHours } from "./character";
import { DEFAULT_SETTINGS } from "./settings";

const base = DEFAULT_SETTINGS.character;
type Rule = (typeof base.rules)[number];
const rule = (patch: Partial<Rule>): Rule => ({
  scene: "any",
  days: [0, 1, 2, 3, 4, 5, 6],
  from: "00:00",
  to: "00:00",
  models: ["standard"],
  rotation: "minutes",
  rotationMinutes: 30,
  ...patch,
});
/** 2026-12-16(水)の、その土地の時刻 */
const at = (h: number, m = 0) => new Date(2026, 11, 16, h, m);

describe("時間帯", () => {
  test("始まりと終わりが同じなら一日中", () => {
    expect(withinHours({ from: "09:00", to: "09:00" }, at(3))).toBe(true);
  });
  test("終わりの時刻は含まない", () => {
    expect(withinHours({ from: "09:00", to: "17:00" }, at(9))).toBe(true);
    expect(withinHours({ from: "09:00", to: "17:00" }, at(17))).toBe(false);
  });
  test("終わりが早ければ、夜中の 0 時をまたぐ", () => {
    const night = { from: "22:00", to: "06:00" };
    expect(withinHours(night, at(23))).toBe(true);
    expect(withinHours(night, at(5, 59))).toBe(true);
    expect(withinHours(night, at(12))).toBe(false);
  });
});

describe("モデルを選ぶ", () => {
  test("ルールがなければ「いつものモデル」", () => {
    expect(pickCharacterModel({ ...base, model: "chibi" }, "idle", at(12))?.id).toBe("chibi");
  });

  test("上から順に調べ、最初に当てはまったルールのモデル", () => {
    const rules = [
      rule({ scene: "left", models: ["heroic"] }),
      rule({ from: "18:00", to: "06:00", models: ["chibi"] }),
    ];
    const c = { ...base, model: "standard", rules };
    expect(pickCharacterModel(c, "left", at(20))?.id).toBe("heroic");
    expect(pickCharacterModel(c, "idle", at(20))?.id).toBe("chibi");
    expect(pickCharacterModel(c, "idle", at(12))?.id).toBe("standard");
  });

  test("曜日が合わなければ当てはまらない", () => {
    // 2026-12-16 は水曜(3)
    const c = { ...base, model: "standard", rules: [rule({ days: [1, 2], models: ["chibi"] })] };
    expect(pickCharacterModel(c, "idle", at(12))?.id).toBe("standard");
  });

  test("複数のモデルは、時計で区切って交代する", () => {
    const c = {
      ...base,
      rules: [rule({ models: ["standard", "chibi", "heroic"], rotationMinutes: 30 })],
    };
    const ids = [at(9, 0), at(9, 29), at(9, 30), at(10, 0), at(10, 30)].map(
      (t) => pickCharacterModel(c, "idle", t)?.id,
    );
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
    expect(new Set(ids.slice(2)).size).toBe(3);
  });

  test("日替わりは、同じ日のうちは変わらず、次の日に変わる", () => {
    const c = { ...base, rules: [rule({ models: ["standard", "chibi"], rotation: "daily" })] };
    const today = pickCharacterModel(c, "idle", at(0, 1))?.id;
    expect(pickCharacterModel(c, "idle", at(23, 59))?.id).toBe(today);
    expect(pickCharacterModel(c, "idle", new Date(2026, 11, 17, 0, 1))?.id).not.toBe(today);
  });

  test("一覧から消えたモデルは飛ばし、どれも使えないルールは無視する", () => {
    const c = {
      ...base,
      model: "standard",
      rules: [rule({ models: ["gone"] }), rule({ models: ["gone", "heroic"] })],
    };
    expect(pickCharacterModel(c, "idle", at(12))?.id).toBe("heroic");
  });
});

describe("声", () => {
  const models = base.models.map((m) =>
    m.id === "heroic" ? { ...m, ownVoice: true, speaker: 13, pitchScale: -0.05 } : m,
  );
  const c = { ...base, models, rules: [rule({ scene: "left", models: ["heroic"] })] };

  test("ルールで選ばれたモデルの声を使う", () => {
    expect(characterVoice(c, "left", at(12))).toEqual({
      speaker: 13,
      speedScale: 1,
      pitchScale: -0.05,
      intonationScale: 1,
    });
  });

  test("「このモデルの声を使う」がオフなら、読み上げの設定の声", () => {
    expect(characterVoice(c, "present", at(12))).toBeUndefined();
  });

  test("キャラクタを出していなければ、読み上げの設定の声", () => {
    expect(characterVoice({ ...c, enabled: false }, "left", at(12))).toBeUndefined();
  });
});
