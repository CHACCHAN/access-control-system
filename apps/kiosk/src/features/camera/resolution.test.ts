import { describe, expect, test } from "bun:test";
import { aspectLabel, clampSize, type SizeLimits, sizeChoices, sizeLimits } from "./resolution";

const schema: SizeLimits = { min: { width: 160, height: 120 }, max: { width: 3840, height: 2160 } };
const labels = (choices: ReturnType<typeof sizeChoices>) =>
  choices.map((c) => `${c.size.width}x${c.size.height}${c.isMax ? "*" : ""}`);

describe("sizeLimits", () => {
  test("カメラの最大で上限を狭める", () => {
    expect(sizeLimits(schema, { width: 1280, height: 720 })).toEqual({
      min: schema.min,
      max: { width: 1280, height: 720 },
    });
  });

  test("カメラの最大がスキーマの範囲を超えていれば、スキーマの範囲に収める", () => {
    expect(sizeLimits(schema, { width: 4096, height: 3072 }).max).toEqual({
      width: 3840,
      height: 2160,
    });
    expect(sizeLimits(schema, { width: 100, height: 80 }).max).toEqual({ width: 160, height: 120 });
  });

  test("カメラの最大が分からなければスキーマの範囲のまま", () => {
    expect(sizeLimits(schema, null)).toBe(schema);
  });
});

describe("sizeChoices", () => {
  test("720p のカメラでは 1280×720 までを出し、最大に印を付ける", () => {
    const max = { width: 1280, height: 720 };
    expect(labels(sizeChoices(sizeLimits(schema, max), max))).toEqual([
      "320x240",
      "640x360",
      "640x480",
      "800x600",
      "1280x720*",
    ]);
  });

  test("よく使う大きさにない最大は、最後に足す", () => {
    const max = { width: 1280, height: 1024 };
    expect(labels(sizeChoices(sizeLimits(schema, max), max))).toEqual([
      "320x240",
      "640x360",
      "640x480",
      "800x600",
      "1280x720",
      "1280x960",
      "1280x1024*",
    ]);
  });

  test("カメラの最大が分からなければ、よく使う大きさをすべて出す", () => {
    expect(sizeChoices(schema, null)).toHaveLength(10);
    expect(sizeChoices(schema, null).some((c) => c.isMax)).toBe(false);
  });
});

describe("clampSize", () => {
  const limits = sizeLimits(schema, { width: 1280, height: 720 });

  test("上限と下限に収め、整数にする", () => {
    expect(clampSize({ width: 1920, height: 1080 }, limits)).toEqual({ width: 1280, height: 720 });
    expect(clampSize({ width: 100, height: 600.4 }, limits)).toEqual({ width: 160, height: 600 });
  });

  test("入力の途中の空(NaN)はそのまま", () => {
    expect(clampSize({ width: Number.NaN, height: 2000 }, limits)).toEqual({
      width: Number.NaN,
      height: 720,
    });
  });
});

describe("aspectLabel", () => {
  test("よくある比", () => {
    expect(aspectLabel({ width: 640, height: 480 })).toBe("4:3");
    expect(aspectLabel({ width: 1920, height: 1080 })).toBe("16:9");
    expect(aspectLabel({ width: 1280, height: 1024 })).toBe("5:4");
    expect(aspectLabel({ width: 1280, height: 800 })).toBe("16:10");
  });

  test("きりの悪い比と不正な値は null", () => {
    expect(aspectLabel({ width: 1366, height: 768 })).toBeNull();
    expect(aspectLabel({ width: Number.NaN, height: 480 })).toBeNull();
    expect(aspectLabel({ width: 0, height: 480 })).toBeNull();
  });
});
