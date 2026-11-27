/// <reference types="bun" />

import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "@acs/contracts";
import type { AnalyzedFace, AnalyzeResult, PrimaryFace } from "../vision/protocol";
import { judgeLook } from "./quality";

const WIDTH = 640;

/** 横の位置 x から幅 width(画素)の顔 */
const face = (x: number, width: number): AnalyzedFace => ({
  bbox: [x, 100, x + width, 100 + width],
  score: 0.9,
  kps: [],
});

const primaryOf = (f: AnalyzedFace, turn = 0): PrimaryFace => ({
  ...f,
  widthRatio: (f.bbox[2] - f.bbox[0]) / WIDTH,
  turn,
  landmarks: null,
  embedding: null,
});

const result = (faces: AnalyzedFace[], turn = 0): AnalyzeResult => ({
  width: WIDTH,
  height: 480,
  faces,
  primary: faces[0] ? primaryOf(faces[0], turn) : null,
  others: [],
  hand: null,
  ms: 0,
});

/** 既定の顔の最小サイズ 0.22 と、ほかの人として数える割合 r */
const settings = (bystanderRatio: number) => ({
  recognition: DEFAULT_SETTINGS.recognition,
  registration: { ...DEFAULT_SETTINGS.registration, bystanderRatio },
});

describe("judgeLook", () => {
  test("顔がなければ noFace、小さければ tooSmall、横向きなら turn", () => {
    expect(judgeLook(result([]), settings(0.6))).toBe("noFace");
    expect(judgeLook(result([face(0, 100)]), settings(0.6))).toBe("tooSmall");
    expect(judgeLook(result([face(0, 200)], 0.4), settings(0.6))).toBe("turn");
    expect(judgeLook(result([face(0, 200)]), settings(0.6))).toBe("ok");
  });

  test("最小サイズ × bystanderRatio 以上の顔が 2 つあれば many", () => {
    // 0.22 × 0.6 × 640 ≈ 84.5 px。後ろの人の顔が 90 px なら数え、80 px なら数えない
    expect(judgeLook(result([face(0, 200), face(400, 90)]), settings(0.6))).toBe("many");
    expect(judgeLook(result([face(0, 200), face(400, 80)]), settings(0.6))).toBe("ok");
  });

  test("bystanderRatio を変えると、数える顔の大きさが変わる", () => {
    // 1 にすると、最小サイズ(約 141 px)以上の顔だけを数える
    expect(judgeLook(result([face(0, 200), face(400, 90)]), settings(1))).toBe("ok");
    // 0 にすると、見つけた顔をすべて数える
    expect(judgeLook(result([face(0, 200), face(400, 10)]), settings(0))).toBe("many");
  });
});
