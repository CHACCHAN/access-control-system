/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { followCenter, smoothToward } from "./follow";

const video = { width: 640, height: 480 };
/** 本人確認の画面のカメラの枠(縦長) */
const view = { width: 780, height: 980 };

describe("followCenter", () => {
  test("映像の中央の顔は、枠の横の中央、指定の高さに置く", () => {
    const [x, y] = followCenter([300, 220, 340, 260], video, view, 1.6, 0.5);
    expect(x).toBeCloseTo(0.5);
    expect(y).toBeCloseTo(0.5);
    // 顔を枠の上寄り(0.4)に置くなら、中心は顔より下になる
    const [, lower] = followCenter([300, 220, 340, 260], video, view, 1.6, 0.4);
    expect(lower).toBeGreaterThan(0.5);
  });

  test("映像は左右を反転して描くので、横の位置は反転して渡す", () => {
    // 映像の左寄り(x = 0.4)の顔
    const [x] = followCenter([236, 220, 276, 260], video, view, 1.6, 0.5);
    expect(x).toBeCloseTo(0.6);
  });

  test("映像の外を映さないよう、端の顔では中心を内側にとどめる", () => {
    // 枠に映る範囲: 横は (780/980) / (640/480) / 1.6 ≈ 0.373、縦は 1 / 1.6 = 0.625
    const spanX = 780 / 980 / (640 / 480) / 1.6;
    const [x, y] = followCenter([0, 0, 40, 40], video, view, 1.6, 0.5);
    expect(x).toBeCloseTo(1 - spanX / 2);
    expect(y).toBeCloseTo(0.625 / 2);
  });

  test("拡大しないとき(1 倍)は、映像の縦いっぱいが映るので縦は中央のまま", () => {
    const [, y] = followCenter([300, 20, 340, 60], video, view, 1, 0.45);
    expect(y).toBeCloseTo(0.5);
  });
});

describe("smoothToward", () => {
  test("followSeconds でおよそ追いつき、近づいたら目標に合わせる", () => {
    const after = smoothToward([0, 0], [1, 1], 1, 1);
    expect(after[0]).toBeCloseTo(0.95, 2);
    let p = smoothToward([0, 0], [1, 1], 0, 1);
    expect(p).toEqual([0, 0]);
    for (let i = 0; i < 600; i++) p = smoothToward(p, [1, 1], 1 / 60, 1);
    expect(p).toEqual([1, 1]);
  });

  test("0 秒ならすぐに目標へ動く", () => {
    expect(smoothToward([0, 0], [0.3, 0.7], 0.016, 0)).toEqual([0.3, 0.7]);
  });
});
