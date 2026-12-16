import { describe, expect, test } from "bun:test";
import {
  type BrainConfig,
  type BrainState,
  createBrain,
  haltBrain,
  pickTarget,
  resumeBrain,
  stepBrain,
} from "./brain";

const config: BrainConfig = {
  minX: -1,
  maxX: 1,
  speed: 0.2,
  pauseMin: 1,
  pauseMax: 1,
  minWalk: 0.2,
  walkYaw: Math.PI / 2,
  turnRate: Math.PI,
  motion: true,
};

/** 決まった値を順に返す乱数 */
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
};

/** dt 秒ずつ seconds 秒ぶん進める */
function run(seconds: number, cfg = config, rng = seq(0.5), dt = 1 / 30) {
  let state = createBrain(0, cfg, rng);
  let moved = 0;
  for (let t = 0; t < seconds; t += dt) {
    const next = stepBrain(state, cfg, dt, rng);
    state = next.state;
    moved += next.moved;
  }
  return { state, moved };
}

describe("次に向かう場所", () => {
  test("いまの場所から minWalk 以上離れた所を選ぶ", () => {
    for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
      const target = pickTarget(0, config, () => r);
      expect(Math.abs(target)).toBeGreaterThanOrEqual(0.4 - 1e-9);
      expect(target).toBeGreaterThanOrEqual(-1);
      expect(target).toBeLessThanOrEqual(1);
    }
  });

  test("離れた所がなければ、遠い方の端へ向かう", () => {
    const wide = { ...config, minWalk: 1 };
    expect(pickTarget(-0.2, wide, () => 0.5)).toBe(1);
    expect(pickTarget(0.3, wide, () => 0.5)).toBe(-1);
  });
});

describe("歩き回る", () => {
  test("立ち止まってから歩き出し、範囲の外には出ない", () => {
    const rng = seq(0.1, 0.9, 0.3, 0.7);
    let state = createBrain(0, config, rng);
    let walked = false;
    for (let i = 0; i < 30 * 60; i++) {
      state = stepBrain(state, config, 1 / 30, rng).state;
      if (state.mode === "walk") walked = true;
      expect(state.x).toBeGreaterThanOrEqual(-1);
      expect(state.x).toBeLessThanOrEqual(1);
    }
    expect(walked).toBe(true);
  });

  test("止まっている間は正面を向き、歩くときは進む向きへ体を向ける", () => {
    const rng = seq(0.9);
    let state = createBrain(0, config, rng);
    state = stepBrain(state, config, 1.01, rng).state;
    expect(state.mode).toBe("walk");
    for (let i = 0; i < 30; i++) state = stepBrain(state, config, 1 / 30, rng).state;
    expect(Math.sign(state.yaw)).toBe(Math.sign(state.targetX - state.x));
    expect(Math.abs(state.yaw)).toBeCloseTo(Math.PI / 2, 5);
  });

  test("向きを変え終わるまでは進まない", () => {
    const rng = seq(0.9);
    const slow = { ...config, turnRate: 0.5 };
    let state = createBrain(0, slow, rng);
    state = stepBrain(state, slow, 1.01, rng).state;
    const { moved } = stepBrain(state, slow, 0.1, rng);
    expect(moved).toBe(0);
  });

  test("目的地を越えずに止まり、また立ち止まる", () => {
    const rng = seq(0.5);
    let state = createBrain(0, config, rng);
    // 左右とも 0.6 ずつ選べる所があり、0.5 の乱数はその境目なので、右の 0.4 を選ぶ
    while (state.mode === "rest") state = stepBrain(state, config, 1 / 30, rng).state;
    expect(state.targetX).toBeCloseTo(0.4, 9);
    let farthest = 0;
    while (state.mode === "walk") {
      state = stepBrain(state, config, 1 / 30, rng).state;
      farthest = Math.max(farthest, state.x);
    }
    expect(farthest).toBeCloseTo(0.4, 9);
    expect(state.x).toBeCloseTo(0.4, 9);
    expect(state.restLeft).toBe(1);
  });

  test("アニメーションを切ると歩き出さない", () => {
    const { state, moved } = run(10, { ...config, motion: false });
    expect(state.mode).toBe("rest");
    expect(moved).toBe(0);
  });

  test("範囲の外にいたら、歩いて中に戻る", () => {
    const rng = seq(0.5);
    const narrow = { ...config, maxX: 0.5 };
    let state = createBrain(0.9, config, rng);
    const first = stepBrain(state, narrow, 1 / 30, rng).state;
    // 瞬間移動はせず、範囲の端へ向かって歩き出す
    expect(first.x).toBe(0.9);
    expect(first.mode).toBe("walk");
    expect(first.targetX).toBe(0.5);
    state = first;
    for (let t = 0; t < 10 && state.x > 0.5; t += 1 / 30) {
      state = stepBrain(state, narrow, 1 / 30, rng).state;
    }
    expect(state.x).toBe(0.5);
  });

  test("アニメーションを切っているときは、その場で範囲の中へ移す", () => {
    const rng = seq(0.5);
    const off = { ...config, maxX: 0.5, motion: false };
    const next = stepBrain(createBrain(0.9, off, rng), off, 1 / 30, rng).state;
    expect(next.x).toBe(0.5);
  });
});

describe("立ち止まらせる", () => {
  test("歩いている途中でも止まって正面を向き、再開するまで歩き出さない", () => {
    const rng = seq(0.5);
    let state: BrainState = { ...createBrain(0, config, rng), mode: "walk", targetX: 0.8, pace: 1 };
    state = haltBrain(state);
    for (let t = 0; t < 30; t += 1 / 30) state = stepBrain(state, config, 1 / 30, rng).state;
    expect(state.mode).toBe("rest");
    expect(state.x).toBe(0);
    expect(state.yaw).toBe(0);
    state = resumeBrain(state, 1);
    for (let t = 0; t < 1.2; t += 1 / 30) state = stepBrain(state, config, 1 / 30, rng).state;
    expect(state.mode).toBe("walk");
  });

  test("範囲の外で立ち止まらせても、歩いて戻らない", () => {
    const rng = seq(0.5);
    const narrow = { ...config, maxX: 0.5 };
    let state = haltBrain(createBrain(0.9, config, rng));
    for (let t = 0; t < 2; t += 1 / 30) state = stepBrain(state, narrow, 1 / 30, rng).state;
    expect(state.x).toBe(0.9);
  });
});
