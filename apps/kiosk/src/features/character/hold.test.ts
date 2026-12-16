import { describe, expect, test } from "bun:test";
import {
  type Body,
  type BodyConfig,
  grabBody,
  hasRecovered,
  type LandedBody,
  leapBody,
  releaseBody,
  stepFlying,
  stepHeld,
  stepLanded,
  type Vec2,
  viewBody,
} from "./hold";

const cfg: BodyConfig = {
  height: 0.4,
  comHeight: 0.2,
  gravity: 4,
  damping: 0.6,
  bounce: 0.3,
  recoverSeconds: 1,
  minX: -0.8,
  maxX: 0.8,
  ceilingY: 0.45,
  floorY: -0.47,
};

const DT = 1 / 30;
const feet: Vec2 = { x: 0, y: cfg.floorY };
const TAU = Math.PI * 2;
/** 傾きを -π〜π に収める */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 掴んだまま seconds 秒、支点を pivotAt(t) に動かす */
function hold(body: ReturnType<typeof grabBody>, seconds: number, pivotAt: (t: number) => Vec2) {
  let b = body;
  for (let t = DT; t <= seconds + 1e-9; t += DT) b = stepHeld(b, pivotAt(t), cfg, DT);
  return b;
}

/** 離してから立ち直るまで進める。途中の体をすべて返す */
function fall(body: Body, limitSeconds = 20) {
  const trail: Body[] = [body];
  let b = body;
  for (let t = 0; t < limitSeconds; t += DT) {
    if (b.mode === "fly") b = stepFlying(b, cfg, DT);
    else if (b.mode === "land") {
      if (hasRecovered(b, cfg)) break;
      b = stepLanded(b, cfg, DT);
    } else throw new Error("掴んだままです");
    trail.push(b);
  }
  return trail;
}

describe("掴む", () => {
  test("掴んだ点は指の位置から離れない", () => {
    const point = { x: 0.03, y: feet.y + 0.35 };
    let body = grabBody(feet, 0, point, { x: 0, y: 0 }, cfg, 0.01);
    body = hold(body, 2, (t) => ({ x: 0.03 + 0.2 * Math.sin(t), y: point.y + 0.1 * t }));
    const view = viewBody(body, cfg);
    // 足もとから掴んだ点までを傾けて足すと、支点に戻る
    const c = Math.cos(view.roll);
    const s = Math.sin(view.roll);
    const gx = view.x + body.grab.x * c - body.grab.y * s;
    const gy = view.y + body.grab.x * s + body.grab.y * c;
    expect(gx).toBeCloseTo(body.pivot.x, 9);
    expect(gy).toBeCloseTo(body.pivot.y, 9);
  });

  test("頭を掴むと、まっすぐ垂れ下がる", () => {
    const point = { x: 0, y: feet.y + 0.38 };
    let body = grabBody(feet, 0, point, { x: 0, y: 0 }, cfg, 0.02);
    body = hold(body, 15, () => point);
    expect(Math.abs(wrap(body.roll))).toBeLessThan(0.05);
    expect(body.com.y).toBeLessThan(point.y);
  });

  test("足を掴むと、逆さまにぶら下がる", () => {
    const point = { x: 0, y: feet.y + 0.02 };
    let body = grabBody(feet, 0, point, { x: 0, y: 0 }, cfg, 0.02);
    body = hold(body, 15, () => point);
    expect(Math.abs(wrap(body.roll))).toBeGreaterThan(Math.PI - 0.1);
    expect(body.com.y).toBeLessThan(point.y);
  });

  test("横へ動かすと、体が遅れて振れる", () => {
    const point = { x: 0, y: feet.y + 0.38 };
    let body = grabBody(feet, 0, point, { x: 0, y: 0 }, cfg);
    // 右へ急に動かすと、重心が左に残って体が傾く(反時計回り = 正)
    body = hold(body, 0.2, (t) => ({ x: t * 2, y: point.y }));
    expect(body.com.x).toBeLessThan(body.pivot.x);
    expect(wrap(body.roll)).toBeLessThan(0);
  });
});

describe("離す", () => {
  test("勢いを付けて離すと、その向きへ飛んで床に着地し、立ち直る", () => {
    const point = { x: 0, y: 0.1 };
    let body = grabBody(feet, 0, point, { x: 0, y: 0 }, cfg);
    body = hold(body, 0.3, (t) => ({ x: t * 1.5, y: 0.1 }));
    const trail = fall(releaseBody(body, 1, cfg));
    const last = trail.at(-1) as LandedBody;
    expect(last.mode).toBe("land");
    expect(hasRecovered(last, cfg)).toBe(true);
    expect(last.x).toBeGreaterThan(body.pivot.x);
    expect(Math.abs(wrap(last.roll))).toBeLessThan(0.05);
  });

  test("強さ 0 で離すと、ほぼ真下に落ちる", () => {
    const point = { x: 0.2, y: 0.2 };
    let body = grabBody({ x: 0.2, y: feet.y }, 0, point, { x: 0, y: 0 }, cfg);
    body = hold(body, 0.3, (t) => ({ x: 0.2 + t, y: 0.2 }));
    const flying = releaseBody(body, 0, cfg);
    const last = fall(flying).at(-1) as LandedBody;
    // 重心の真下に、まっすぐ立って着地する
    expect(Math.abs(last.x - flying.com.x)).toBeLessThan(0.04);
  });

  test("強く投げても、画面の外へは出ない", () => {
    const point = { x: -0.5, y: 0.1 };
    let body = grabBody({ x: -0.5, y: feet.y }, 0, point, { x: 0, y: 0 }, cfg);
    // 画面の中で、すばやく右上へ振り抜く
    body = hold(body, 0.15, (t) => ({ x: -0.5 + t * 7, y: 0.1 + t * 2 }));
    const trail = fall(releaseBody(body, 3, cfg));
    // 右の端で跳ね返って、左へ向かう
    expect(trail.some((b) => b.mode === "fly" && b.vel.x < 0)).toBe(true);
    for (const b of trail.slice(1)) {
      if (b.mode === "fly") {
        expect(b.com.x).toBeGreaterThanOrEqual(cfg.minX - 1e-9);
        expect(b.com.x).toBeLessThanOrEqual(cfg.maxX + 1e-9);
        expect(b.com.y).toBeLessThanOrEqual(cfg.ceilingY + 1e-9);
      }
    }
  });

  test("逆さまのまま落としても、足から着地する", () => {
    const point = { x: 0, y: 0.3 };
    let body = grabBody({ x: 0, y: 0.3 }, 0, point, { x: 0, y: 0 }, cfg, 0.02);
    body = hold(body, 10, () => point);
    expect(Math.abs(wrap(body.roll))).toBeGreaterThan(Math.PI - 0.1);
    const trail = fall(releaseBody(body, 1, cfg));
    const landed = trail.find((b) => b.mode === "land");
    expect(landed).toBeDefined();
    const roll = landed?.roll ?? 0;
    expect(Math.abs(roll - Math.round(roll / TAU) * TAU)).toBeLessThan(0.7);
  });

  test("着地した瞬間は膝を曲げ、立ち直るにつれて伸ばす", () => {
    const point = { x: 0, y: 0.3 };
    const body = grabBody({ x: 0, y: 0.1 }, 0, point, { x: 0, y: 0 }, cfg);
    const trail = fall(releaseBody(body, 0, cfg));
    const landings = trail.filter((b): b is LandedBody => b.mode === "land");
    const crouch = landings.map((b) => viewBody(b, cfg).crouch);
    expect(Math.max(...crouch)).toBeGreaterThan(0.3);
    expect(crouch.at(-1)).toBeCloseTo(0, 2);
    for (const b of landings) expect(viewBody(b, cfg).y).toBe(cfg.floorY);
  });
});

describe("飛び降りる", () => {
  test("高い所から自分で飛び降りると、じたばたせず、床でも跳ねずに着地する", () => {
    const body = leapBody({ x: 0.3, y: 0.1 }, { x: -0.14, y: 0.6 }, cfg);
    expect(viewBody(body, cfg)).toMatchObject({ flail: 0, leap: true });
    const trail = fall(body);
    const flying = trail.filter((b) => b.mode === "fly");
    expect(flying.every((b) => b.mode === "fly" && b.bounces === 0)).toBe(true);
    const last = trail.at(-1) as LandedBody;
    expect(last.mode).toBe("land");
    expect(last.x).toBeLessThan(0.3);
    expect(hasRecovered(last, cfg)).toBe(true);
  });
});
