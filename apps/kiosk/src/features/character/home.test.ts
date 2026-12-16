import { describe, expect, test } from "bun:test";
import { homeArea, homePlacement } from "./home";

describe("homeArea", () => {
  const home = { left: 1000, top: 48, right: 1860, bottom: 1032 };

  test("床の部品の上の端までに収める(下のメニューに重ねない)", () => {
    const floor = { left: 1000, top: 740, right: 1860, bottom: 900 };
    expect(homeArea(home, floor, null)).toEqual({ left: 1000, top: 48, right: 1860, bottom: 740 });
  });

  test("床がなければ home の下の端まで", () => {
    expect(homeArea(home, null, null)?.bottom).toBe(1032);
  });

  test("right なら右半分、left なら左半分", () => {
    expect(homeArea(home, null, "right")).toMatchObject({ left: 1430, right: 1860 });
    expect(homeArea(home, null, "left")).toMatchObject({ left: 1000, right: 1430 });
  });

  test("床が home の下にあっても、床の上の端まで伸ばす(見出しだけに印を付けたとき)", () => {
    const header = { left: 56, top: 48, right: 1864, bottom: 330 };
    const floor = { left: 56, top: 736, right: 1864, bottom: 896 };
    expect(homeArea(header, floor, "right")).toEqual({
      left: 960,
      top: 48,
      right: 1864,
      bottom: 736,
    });
  });

  test("高さか幅がなければ null", () => {
    expect(homeArea(home, { ...home, top: 40 }, null)).toBeNull();
    expect(homeArea({ ...home, right: home.left }, null, null)).toBeNull();
  });
});

describe("homePlacement", () => {
  const area = { left: 0.1, right: 0.8, top: 0.45, bottom: -0.2 };

  test("足もとは下の端、身長は高さの size 倍", () => {
    const placed = homePlacement(area, 0.9, 0.5);
    expect(placed.feetY).toBeCloseTo(-0.2);
    expect(placed.height).toBeCloseTo(0.65 * 0.9);
  });

  test("align で横の位置を決める(体が枠の端に着く)", () => {
    const height = 0.65 * 0.9;
    const half = height * 0.25;
    expect(homePlacement(area, 0.9, 0.5).x).toBeCloseTo(0.45);
    expect(homePlacement(area, 0.9, 1).x).toBeCloseTo(0.8 - half);
    expect(homePlacement(area, 0.9, 0).x).toBeCloseTo(0.1 + half);
    // 範囲の外の値は端に留める
    expect(homePlacement(area, 0.9, 2).x).toBeCloseTo(0.8 - half);
  });

  test("枠が細ければ、体の幅が収まるまで小さくし、真ん中に置く", () => {
    const placed = homePlacement({ left: 0, right: 0.1, top: 0.5, bottom: -0.5 }, 1, 1);
    expect(placed.height).toBeCloseTo(0.2);
    expect(placed.x).toBeCloseTo(0.05);
  });
});
