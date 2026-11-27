import { describe, expect, test } from "bun:test";
import { applyAffine, type Point } from "./geometry";
import {
  classifyGesture,
  decodePalms,
  HAND_INPUT_SIZE,
  handCrop,
  PALM_INPUT_SIZE,
  palmAnchors,
} from "./hand";

const rules = { fingerRatio: 1.1, thumbMargin: 0.25 };

/** 手首を原点に、指が上(y が負)へ伸びた手(旧実装のテストと同じ形) */
function openHand(): Point[] {
  const p: Point[] = Array.from({ length: 21 }, (): Point => [0, 0]);
  p[1] = [-15, -15];
  p[2] = [-30, -30];
  p[3] = [-45, -40];
  p[4] = [-60, -50];
  [-15, 0, 15, 30].forEach((x, f) => {
    const base = 5 + f * 4;
    p[base] = [x, -60];
    p[base + 1] = [x, -80];
    p[base + 2] = [x, -100];
    p[base + 3] = [x, -120];
  });
  return p;
}
const curl = (p: Point[], finger: number) => {
  const base = 5 + finger * 4;
  const x = (p[base] as Point)[0];
  p[base + 1] = [x, -70];
  p[base + 2] = [x, -55];
  p[base + 3] = [x, -40];
};
const curlThumb = (p: Point[]) => {
  p[3] = [-10, -40];
  p[4] = [10, -50];
};

describe("hand", () => {
  test("アンカーは mp_palmdet.py と同じ並び", () => {
    const anchors = palmAnchors();
    expect(anchors).toHaveLength(2016);
    expect(anchors[0]?.[0]).toBeCloseTo(0.0208333, 6);
    expect(anchors[2]?.[0]).toBeCloseTo(0.0625, 6);
    expect(anchors[1152]?.[0]).toBeCloseTo(0.0416666, 6);
    expect(anchors[2015]?.[1]).toBeCloseTo(0.9583333, 6);
  });

  test("グー・チョキ・パー・親指の上下を見分ける", () => {
    expect(classifyGesture(openHand(), openHand(), rules)).toBe("paper");

    const rock = openHand();
    for (const f of [0, 1, 2, 3]) curl(rock, f);
    curlThumb(rock);
    expect(classifyGesture(rock, rock, rules)).toBe("rock");

    const scissors = openHand();
    curl(scissors, 2);
    curl(scissors, 3);
    curlThumb(scissors);
    expect(classifyGesture(scissors, scissors, rules)).toBe("scissors");

    const thumbs = openHand();
    for (const f of [0, 1, 2, 3]) curl(thumbs, f);
    expect(classifyGesture(thumbs, thumbs, rules)).toBe("thumbsUp");
    const down = thumbs.map(([x, y]): Point => [x, -y]);
    expect(classifyGesture(thumbs, down, rules)).toBe("thumbsDown");

    const odd = openHand();
    curl(odd, 0);
    expect(classifyGesture(odd, odd, rules)).toBe("unknown");
  });

  test("手のひらの出力を元画像の座標に戻す", () => {
    const deltas = new Float32Array(2016 * 18);
    const scores = new Float32Array(2016).fill(-10);
    // 先頭のアンカー(中心 4,4 px)に 16 px 四方の枠
    deltas[2] = 16;
    deltas[3] = 16;
    scores[0] = 5;
    // 640×480 を 192 px に縮めると 0.3 倍、上下に 24 px の余白
    const palms = decodePalms(deltas, scores, {
      tensor: new Float32Array(0),
      scale: 0.3,
      padLeft: 0,
      padTop: 24,
      width: 640,
      height: 480,
      scoreThreshold: 0.6,
    });
    expect(palms).toHaveLength(1);
    const [x1, y1, x2, y2] = palms[0]?.bbox ?? [];
    const unit = 640 / PALM_INPUT_SIZE;
    expect(x1).toBeCloseTo((4 - 8) * unit, 3);
    expect(x2).toBeCloseTo((4 + 8) * unit, 3);
    expect(y1).toBeCloseTo((4 - 8) * unit - 80, 3);
    expect(y2).toBeCloseTo((4 + 8) * unit - 80, 3);
  });

  test("横に倒れた手も、手首から中指が上を向くように切り出す", () => {
    // 手首が左、指先が右を向いた手のひら
    const palm = {
      bbox: [280, 220, 360, 260] as [number, number, number, number],
      score: 0.9,
      kps: [
        [280, 240],
        [300, 230],
        [340, 240],
        [340, 250],
        [330, 260],
        [300, 260],
        [290, 250],
      ] as Point[],
    };
    const m = handCrop(palm, 640, 480);
    expect(m).not.toBeNull();
    if (!m) return;
    const wrist = applyAffine(m, [280, 240]);
    const middle = applyAffine(m, [340, 240]);
    // 入力の中では中指の付け根が手首の真上
    expect(Math.abs(middle[0] - wrist[0])).toBeLessThan(1e-3);
    expect(middle[1]).toBeLessThan(wrist[1]);
    for (const p of [wrist, middle]) {
      expect(p[0]).toBeGreaterThan(0);
      expect(p[0]).toBeLessThan(HAND_INPUT_SIZE);
    }
  });
});
