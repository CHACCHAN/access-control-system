import { describe, expect, test } from "bun:test";
import { ARCFACE_DST, arcfaceInput, l2normalize } from "./arcface";
import {
  type Affine,
  applyAffine,
  estimateSimilarity,
  invertAffine,
  nms,
  type Point,
} from "./geometry";
import { warpToTensor } from "./image";
import { alignKpsFrom106, decodeLandmarks, landmarkCrop } from "./landmarks";
import { faceTurn, matchFace, pickMatch } from "./match";
import { decodeDetections, detectorInput } from "./scrfd";

const close = (a: Point, b: Point, digits = 4) => {
  expect(a[0]).toBeCloseTo(b[0], digits);
  expect(a[1]).toBeCloseTo(b[1], digits);
};

/** 横 w・縦 h の RGBA 画像。画素の値を関数で決める */
const image = (w: number, h: number, rgb: (x: number, y: number) => [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      [data[i], data[i + 1], data[i + 2]] = rgb(x, y);
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
};

describe("geometry", () => {
  test("相似変換を、点の組から復元できる", () => {
    const angle = 0.3;
    const s = 1.7;
    const m: Affine = [
      [s * Math.cos(angle), -s * Math.sin(angle), 12],
      [s * Math.sin(angle), s * Math.cos(angle), -5],
    ];
    const src: Point[] = [
      [10, 20],
      [50, 22],
      [30, 40],
      [15, 60],
      [45, 61],
    ];
    const estimated = estimateSimilarity(
      src,
      src.map((p) => applyAffine(m, p)),
    );
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        expect(estimated[r]?.[c]).toBeCloseTo(m[r]?.[c] ?? Number.NaN, 6);
      }
    }
    close(applyAffine(invertAffine(m), applyAffine(m, [7, 9])), [7, 9]);
  });

  test("重なった候補は確からしいほうだけ残す", () => {
    const kept = nms(
      [
        { bbox: [0, 0, 10, 10], score: 0.6 },
        { bbox: [1, 1, 11, 11], score: 0.9 },
        { bbox: [50, 50, 60, 60], score: 0.7 },
      ],
      0.4,
    );
    expect(kept.map((k) => k.score)).toEqual([0.9, 0.7]);
  });
});

describe("image", () => {
  test("恒等変換なら画素をそのまま NCHW に並べ、範囲外は 0 として扱う", () => {
    const img = image(2, 2, (x, y) => [x * 100 + y * 10, 7, 200]);
    const identity: Affine = [
      [1, 0, 0],
      [0, 1, 0],
    ];
    const tensor = warpToTensor(img, identity, 3, 2, (v) => v);
    // R の面
    expect([...tensor.slice(0, 6)]).toEqual([0, 100, 0, 10, 110, 0]);
    // G と B の面(範囲外の列は 0)
    expect([...tensor.slice(6, 12)]).toEqual([7, 7, 0, 7, 7, 0]);
    expect([...tensor.slice(12, 18)]).toEqual([200, 200, 0, 200, 200, 0]);
  });

  test("バイリニアの結果は整数に切り捨ててから正規化する", () => {
    const img = image(2, 1, (x) => [x === 0 ? 0 : 255, 0, 0]);
    const half: Affine = [
      [1, 0, -0.5],
      [0, 1, 0],
    ];
    // 出力 x = 0 は元画像の x = 0.5 → 127.5 → 127
    expect(warpToTensor(img, half, 1, 1, (v) => v)[0]).toBe(127);
  });
});

describe("scrfd", () => {
  test("入力は左上に寄せて縮め、(x − 127.5) / 128 にする", () => {
    const { tensor, scale } = detectorInput(
      image(640, 480, () => [255, 255, 255]),
      320,
    );
    expect(scale).toBe(0.5);
    expect(tensor[0]).toBeCloseTo(127.5 / 128, 6);
    // 縦は 240 までしか画像がないので、その下は 0(→ −127.5 / 128)
    expect(tensor[300 * 320]).toBeCloseTo(-127.5 / 128, 6);
  });

  test("アンカーからの距離を元画像の座標に戻す", () => {
    const size = 320;
    const outputs = [8, 16, 32].flatMap((stride) => {
      const grid = size / stride;
      return [new Float32Array(grid * grid * 2)];
    });
    const boxes = [8, 16, 32].map((stride) => new Float32Array((size / stride) ** 2 * 2 * 4));
    const points = [8, 16, 32].map((stride) => new Float32Array((size / stride) ** 2 * 2 * 10));
    // stride 16 のセル (x = 3, y = 2) の 2 つ目のアンカー → 中心 (48, 32)
    const grid16 = size / 16;
    const index = (2 * grid16 + 3) * 2 + 1;
    (outputs[1] as Float32Array)[index] = 0.92;
    (boxes[1] as Float32Array).set([1, 1, 2, 3], index * 4);
    (points[1] as Float32Array).set([0, 0, 1, 0, 0.5, 1, 0, 2, 1, 2], index * 10);

    const [face, ...rest] = decodeDetections([...outputs, ...boxes, ...points], {
      size,
      scale: 0.5,
      scoreThreshold: 0.5,
    });
    expect(rest).toHaveLength(0);
    expect(face?.score).toBeCloseTo(0.92, 6);
    // (48 − 16, 32 − 16, 48 + 32, 32 + 48) を scale 0.5 で戻す
    expect(face?.bbox).toEqual([64, 32, 160, 160]);
    close(face?.kps[2] as Point, [(48 + 8) * 2, (32 + 16) * 2]);
  });
});

describe("landmarks", () => {
  test("[-1, 1] の出力を元画像の座標に戻す", () => {
    const bbox: [number, number, number, number] = [100, 100, 196, 196];
    const m = landmarkCrop(bbox);
    if (!m) throw new Error("crop");
    const pred = new Float32Array(212);
    // 0 番は入力の中心(= 顔の矩形の中心)
    const points = decodeLandmarks(pred, m);
    close(points[0] as Point, [148, 148]);
  });

  test("106 点から目の中心・鼻先・口の両端を作り、外れていれば null", () => {
    const points: Point[] = Array.from({ length: 106 }, () => [50, 50]);
    for (let i = 33; i <= 42; i++) points[i] = [30 + (i - 33), 40];
    points[86] = [50, 60];
    const kps = alignKpsFrom106(points, [20, 20, 80, 80]);
    close(kps?.[0] as Point, [34.5, 40]);
    close(kps?.[2] as Point, [50, 60]);
    points[86] = [500, 60];
    expect(alignKpsFrom106(points, [20, 20, 80, 80])).toBeNull();
  });
});

describe("arcface", () => {
  test("基準の 5 点がそのまま入れば、切り出しは恒等になる", () => {
    const img = image(112, 112, (x, y) => [x, y, 0]);
    const tensor = arcfaceInput(img, ARCFACE_DST);
    expect(tensor[10 * 112 + 20]).toBeCloseTo((20 - 127.5) / 127.5, 5);
    expect(tensor[112 * 112 + 10 * 112 + 20]).toBeCloseTo((10 - 127.5) / 127.5, 5);
  });

  test("l2normalize は長さを 1 にする", () => {
    const v = l2normalize([3, 4]);
    expect(v[0]).toBeCloseTo(0.6, 6);
    expect(v[1]).toBeCloseTo(0.8, 6);
  });
});

describe("match", () => {
  const unit = (...v: number[]) => l2normalize(v);
  const gallery = [
    { memberId: "a", vectors: [unit(1, 0, 0), unit(0.9, 0.1, 0)] },
    { memberId: "b", vectors: [unit(0, 1, 0)] },
  ];

  test("いちばん似ている人を、その人の顔のうち最もよいもので選ぶ", () => {
    const result = matchFace(unit(0.95, 0.05, 0), gallery, { threshold: 0.5, margin: 0.05 });
    expect(result.memberId).toBe("a");
    expect(result.score).toBeGreaterThan(0.99);
    expect(result.second).toBeLessThan(0.1);
  });

  test("しきい値に届かない・2 番目と近すぎるときは一致にしない", () => {
    expect(matchFace(unit(0, 0, 1), gallery, { threshold: 0.5, margin: 0.05 }).memberId).toBeNull();
    // a との類似度 0.78、b との類似度 0.71。差が margin(0.1)に届かない
    const between = matchFace(unit(1, 1, 0), gallery, { threshold: 0.5, margin: 0.1 });
    expect(between.memberId).toBeNull();
    expect(between.bestId).not.toBeNull();
  });

  test("登録が 1 人だけなら 2 番目との差は見ない", () => {
    const one = [{ memberId: "a", vectors: [unit(1, 0)] }];
    expect(matchFace(unit(1, 0.2), one, { threshold: 0.5, margin: 0.5 }).memberId).toBe("a");
    expect(matchFace(unit(1, 0), [], { threshold: 0.5, margin: 0 }).memberId).toBeNull();
  });

  describe("pickMatch", () => {
    const options = { threshold: 0.5, margin: 0.05 };
    const people = [
      { memberId: "a", vectors: [unit(1, 0, 0)] },
      { memberId: "b", vectors: [unit(0, 1, 0)] },
      { memberId: "c", vectors: [unit(0.8, 0.6, 0)] },
    ];

    test("外した人がいちばん手前にいても、後ろの顔で一致を探す", () => {
      const two = people.slice(0, 2);
      const faces = [unit(1, 0, 0), unit(0, 1, 0)];
      expect(pickMatch(faces, two, options).found).toEqual({ index: 0, memberId: "a" });
      const held = new Set(["a"]);
      expect(pickMatch(faces, two, { ...options, held }).found).toEqual({
        index: 1,
        memberId: "b",
      });
    });

    test("外した人に間違われていた顔は、残りの人と照合し直す", () => {
      // a と 0.96、c と 0.94。差が小さく、外す前はだれとも一致しない
      const face = unit(1, 0.3, 0);
      expect(pickMatch([face], people, options).found).toBeNull();
      const held = new Set(["a"]);
      expect(pickMatch([face], people, { ...options, held }).found).toEqual({
        index: 0,
        memberId: "c",
      });
    });

    test("外した人しか映っていなければ、そう知らせる", () => {
      const only = people.slice(0, 2);
      const held = new Set(["a"]);
      expect(pickMatch([unit(1, 0, 0)], only, { ...options, held })).toEqual({
        found: null,
        primaryHeld: "a",
      });
      expect(pickMatch([unit(0, 0, 1)], only, { ...options, held }).primaryHeld).toBeNull();
      expect(pickMatch([null], only, { ...options, held }).found).toBeNull();
    });
  });

  test("顔の向きは、鼻が目の中点からどれだけずれたかで測る", () => {
    const front: Point[] = [
      [40, 50],
      [80, 50],
      [60, 70],
    ];
    expect(faceTurn(front)).toBeCloseTo(0, 6);
    expect(faceTurn([front[0] as Point, front[1] as Point, [72, 70]])).toBeCloseTo(0.3, 6);
    // 首をかしげても、正面なら 0 のまま
    expect(
      faceTurn([
        [40, 40],
        [80, 80],
        [55, 65],
      ]),
    ).toBeCloseTo(0, 6);
  });
});
