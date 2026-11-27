/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { createTracker, heldMembers, holdMember, observeMatch, resetStreak } from "./tracker";

const rules = { stableFrames: 2, confirmingId: null, switchToNewFace: true };

describe("連続一致", () => {
  test("同じ人と stableFrames 回続けて一致したら開く", () => {
    const t = createTracker();
    expect(observeMatch(t, "a", 1, rules)).toBeNull();
    expect(observeMatch(t, "a", 2, rules)).toBe("a");
    // 開いたら数え直す
    expect(t.streak).toEqual({ memberId: null, count: 0 });
  });

  test("間に一致しない回や別の人があれば数え直す", () => {
    const t = createTracker();
    observeMatch(t, "a", 1, rules);
    expect(observeMatch(t, null, 2, rules)).toBeNull();
    expect(observeMatch(t, "a", 3, rules)).toBeNull();
    expect(observeMatch(t, "b", 4, rules)).toBeNull();
    expect(observeMatch(t, "a", 5, rules)).toBeNull();
    expect(observeMatch(t, "a", 6, rules)).toBe("a");
  });

  test("本人確認の最中は、同じ人では開き直さず、別の人なら切り替える", () => {
    const t = createTracker();
    const confirming = { ...rules, confirmingId: "a" };
    for (let i = 0; i < 5; i++) expect(observeMatch(t, "a", i, confirming)).toBeNull();
    expect(observeMatch(t, "b", 5, confirming)).toBeNull();
    expect(observeMatch(t, "b", 6, confirming)).toBe("b");
    // switchToNewFace が無効なら切り替えない
    const t2 = createTracker();
    const noSwitch = { ...confirming, switchToNewFace: false };
    for (let i = 0; i < 5; i++) expect(observeMatch(t2, "b", i, noSwitch)).toBeNull();
  });
});

describe("呼ばない時間", () => {
  test("期限が切れたら呼ぶ人に戻る", () => {
    const t = createTracker();
    holdMember(t, "a", 3, 1000);
    expect(heldMembers(t, 3999)).toEqual(new Set(["a"]));
    expect(heldMembers(t, 4000)).toEqual(new Set());
    expect(t.holds.size).toBe(0);
  });

  test("呼ばない時間が 0 秒でも、閉じたあと stableFrames 回続けて一致するまで開かない", () => {
    const t = createTracker();
    const confirming = { ...rules, confirmingId: "a" };
    // 本人確認の画面を出している間も、その人との一致は数え続けている
    observeMatch(t, "a", 100, rules);
    for (let i = 1; i <= 10; i++) observeMatch(t, "a", 100 + i * 400, confirming);
    // 状態を入れて閉じ、0 秒だけ呼ばない
    holdMember(t, "a", 0, 5000);
    expect(heldMembers(t, 5001).has("a")).toBe(false);
    // 閉じる前に撮っていたコマは数えない
    expect(observeMatch(t, "a", 4900, rules)).toBeNull();
    expect(observeMatch(t, "a", 5100, rules)).toBeNull();
    expect(observeMatch(t, "a", 5500, rules)).toBe("a");
  });

  test("stableFrames が 1 なら、閉じたあとに撮った最初の一致で開く", () => {
    const t = createTracker();
    const once = { ...rules, stableFrames: 1 };
    holdMember(t, "a", 0, 5000);
    expect(observeMatch(t, "a", 4999, once)).toBeNull();
    expect(observeMatch(t, "a", 5000, once)).toBe("a");
  });

  test("resetStreak で数え直す(立ち去りで閉じたとき)", () => {
    const t = createTracker();
    observeMatch(t, "a", 1, rules);
    resetStreak(t);
    expect(observeMatch(t, "a", 2, rules)).toBeNull();
  });
});
