import { describe, expect, test } from "bun:test";
import { burstEnd, gatherDissolve, grainAt, makeGrain, scatterDissolve } from "./particles";

/** 決まった順に値を返す乱数(同じ結果を何度でも出すため) */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

describe("粒の入れ替え", () => {
  test("消える側の粒は、離れるまでは体の上で見えず、離れてから上へ舞い上がって消える", () => {
    const rng = seeded(3);
    for (let i = 0; i < 50; i++) {
      const grain = makeGrain("scatter", [0.1, 0.2, 0], rng);
      const before = grainAt("scatter", grain, grain.start - 0.01, 1, 0.4);
      expect(before.alpha).toBe(0);
      expect(before.x).toBeCloseTo(0.1);
      const mid = grainAt("scatter", grain, grain.start + grain.end * 0.5, 1, 0.4);
      expect(mid.alpha).toBeGreaterThan(0);
      expect(mid.y).toBeGreaterThan(0.2);
      const after = grainAt("scatter", grain, grain.start + grain.end + 0.01, 1, 0.4);
      expect(after.alpha).toBe(0);
      expect(grain.start + grain.end).toBeLessThanOrEqual(burstEnd("scatter"));
    }
  });

  test("現れる側の粒は、離れた所から集まり、着いた所が体の上になる", () => {
    const rng = seeded(7);
    for (let i = 0; i < 50; i++) {
      const grain = makeGrain("gather", [-0.2, 0.1, 0], rng);
      const early = grainAt("gather", grain, grain.start + 0.001, 1.2, 0.4);
      expect(Math.hypot(early.x + 0.2, early.y - 0.1)).toBeGreaterThan(0.02);
      const arrived = grainAt("gather", grain, grain.end, 1.2, 0.4);
      expect(arrived.x).toBeCloseTo(-0.2, 3);
      expect(arrived.y).toBeCloseTo(0.1, 3);
      expect(arrived.alpha).toBeGreaterThan(0.9);
      expect(grainAt("gather", grain, burstEnd("gather"), 1.2, 0.4).alpha).toBe(0);
    }
  });

  test("モデルは、粒が離れきると消えきり、粒が着ききると現れきる", () => {
    expect(scatterDissolve(0)).toBe(0);
    expect(scatterDissolve(0.5)).toBeGreaterThan(0.5);
    expect(scatterDissolve(1)).toBe(1);
    expect(gatherDissolve(0)).toBe(1);
    expect(gatherDissolve(0.3)).toBe(1);
    expect(gatherDissolve(0.8)).toBeLessThan(0.5);
    expect(gatherDissolve(1)).toBe(0);
  });
});
