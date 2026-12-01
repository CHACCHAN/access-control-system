import { describe, expect, test } from "bun:test";
import { type IdleSettings, isSomeoneThere, nextChangeIn, screenStateAt } from "./idle";

const both: IdleSettings = {
  dimEnabled: true,
  dimAfterSeconds: 10,
  screenOffEnabled: true,
  screenOffMinutes: 2,
};

describe("screenStateAt", () => {
  test("暗くするまでは on、そのあと dim、消すまでの時間で off", () => {
    expect(screenStateAt(0, both)).toBe("on");
    expect(screenStateAt(9_999, both)).toBe("on");
    expect(screenStateAt(10_000, both)).toBe("dim");
    expect(screenStateAt(119_999, both)).toBe("dim");
    expect(screenStateAt(120_000, both)).toBe("off");
  });

  test("切ってある方は使わない", () => {
    expect(screenStateAt(60_000, { ...both, dimEnabled: false })).toBe("on");
    expect(screenStateAt(200_000, { ...both, dimEnabled: false })).toBe("off");
    expect(screenStateAt(200_000, { ...both, screenOffEnabled: false })).toBe("dim");
    expect(screenStateAt(1e9, { ...both, dimEnabled: false, screenOffEnabled: false })).toBe("on");
  });

  test("消すまでの時間の方が短ければ、暗くせずに消す", () => {
    const s = { ...both, dimAfterSeconds: 600, screenOffMinutes: 1 };
    expect(screenStateAt(60_000, s)).toBe("off");
  });
});

describe("nextChangeIn", () => {
  test("次の区切りまでの残り", () => {
    expect(nextChangeIn(0, both)).toBe(10_000);
    expect(nextChangeIn(4_000, both)).toBe(6_000);
    expect(nextChangeIn(10_000, both)).toBe(110_000);
  });

  test("もう変わらなければ null", () => {
    expect(nextChangeIn(120_000, both)).toBeNull();
    expect(nextChangeIn(0, { ...both, dimEnabled: false, screenOffEnabled: false })).toBeNull();
    expect(nextChangeIn(20_000, { ...both, screenOffEnabled: false })).toBeNull();
  });
});

describe("isSomeoneThere", () => {
  test("顔の大きさが閾値以上か、手が見えていればいる", () => {
    expect(isSomeoneThere({ widthRatio: 0.12 }, false, 0.1)).toBe(true);
    expect(isSomeoneThere({ widthRatio: 0.05 }, false, 0.1)).toBe(false);
    expect(isSomeoneThere(null, true, 0.1)).toBe(true);
    expect(isSomeoneThere(null, false, 0.1)).toBe(false);
  });

  test("閾値 0 ならどんな大きさの顔でも", () => {
    expect(isSomeoneThere({ widthRatio: 0.01 }, false, 0)).toBe(true);
  });
});
