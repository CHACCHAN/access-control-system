import { describe, expect, test } from "bun:test";
import { type LookConfig, lookAngles, mouthOpen } from "./look";

const cfg: LookConfig = {
  maxAngle: Math.PI / 4,
  distance: 3,
  spread: 1,
  height: 0.7,
  aspect: 16 / 10,
};
const head = { x: 0, y: -0.1 };

describe("顔を向ける", () => {
  test("真ん前の人には、正面のまま見上げる", () => {
    const { yaw, pitch } = lookAngles({ x: 0.5, y: 0.5 }, head, 0, cfg);
    expect(yaw).toBeCloseTo(0, 9);
    expect(pitch).toBeGreaterThan(0);
  });

  test("画面の右に立つ人には右を、左に立つ人には左を向く", () => {
    expect(lookAngles({ x: 0.9, y: 0.5 }, head, 0, cfg).yaw).toBeGreaterThan(0);
    expect(lookAngles({ x: 0.1, y: 0.5 }, head, 0, cfg).yaw).toBeLessThan(0);
  });

  test("体が横を向いていても、首は人の方へ向き、上限を超えない", () => {
    // 右を向いて歩いている(体の向き 70°)ときに真ん前の人を見ると、首は左へ回る
    const { yaw } = lookAngles({ x: 0.5, y: 0.5 }, head, (70 * Math.PI) / 180, cfg);
    expect(yaw).toBeCloseTo(-cfg.maxAngle, 9);
  });

  test("上下は上限の半分まで", () => {
    const { pitch } = lookAngles({ x: 0.5, y: 0.5 }, head, 0, { ...cfg, distance: 0.1 });
    expect(pitch).toBeCloseTo(cfg.maxAngle / 2, 9);
  });
});

describe("口の動き", () => {
  test("声が大きくなったら開け、小さくなったら閉じる(間はそのまま)", () => {
    expect(mouthOpen(false, 0.05, 0.03)).toBe(true);
    expect(mouthOpen(false, 0.025, 0.03)).toBe(false);
    expect(mouthOpen(true, 0.025, 0.03)).toBe(true);
    expect(mouthOpen(true, 0.01, 0.03)).toBe(false);
  });
});
