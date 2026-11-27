import { type Affine, applyAffine, type Box, invertAffine, type Point } from "./geometry";
import { type RgbaImage, warpToTensor } from "./image";

/**
 * 2d106det による 106 点のランドマーク。insightface の landmark.py に合わせている。
 * 照合の前の位置合わせを、SCRFD の 5 点より正確にするために使う。
 */

export const LANDMARK_INPUT_SIZE = 192;
/** 顔の矩形に対して、どれだけ広く切り出すか */
const CROP_ENLARGE = 1.5;

// 106 点のうち、位置合わせの 5 点を作るのに使う番号(insightface の 2d106 の並び)
const EYE_LEFT = [33, 42] as const;
const EYE_RIGHT = [87, 96] as const;
const NOSE_TIP = 86;
const MOUTH_LEFT = 52;
const MOUTH_RIGHT = 61;

/** 顔の矩形の中心が入力の中心に来るように縮める変換(回転なし) */
export function landmarkCrop(bbox: Box): Affine | null {
  const w = bbox[2] - bbox[0];
  const h = bbox[3] - bbox[1];
  if (w <= 1 || h <= 1) return null;
  const scale = LANDMARK_INPUT_SIZE / (Math.max(w, h) * CROP_ENLARGE);
  const half = LANDMARK_INPUT_SIZE / 2;
  return [
    [scale, 0, half - ((bbox[0] + bbox[2]) / 2) * scale],
    [0, scale, half - ((bbox[1] + bbox[3]) / 2) * scale],
  ];
}

/** 入力は 0〜255 の値をそのまま使う(RGB) */
export const landmarkInput = (image: RgbaImage, m: Affine) =>
  warpToTensor(image, m, LANDMARK_INPUT_SIZE, LANDMARK_INPUT_SIZE, (v) => v);

/** 出力([-1, 1] の座標 × 106)を元画像の座標に戻す */
export function decodeLandmarks(pred: Float32Array, m: Affine): Point[] {
  if (pred.length < 212) throw new Error("ランドマークの出力が足りません");
  const inv = invertAffine(m);
  const half = LANDMARK_INPUT_SIZE / 2;
  const points: Point[] = [];
  for (let i = 0; i < 106; i++) {
    points.push(
      applyAffine(inv, [
        ((pred[i * 2] as number) + 1) * half,
        ((pred[i * 2 + 1] as number) + 1) * half,
      ]),
    );
  }
  return points;
}

function meanOf(points: readonly Point[], [from, to]: readonly [number, number]): Point {
  let x = 0;
  let y = 0;
  for (let i = from; i <= to; i++) {
    x += (points[i] as Point)[0];
    y += (points[i] as Point)[1];
  }
  const n = to - from + 1;
  return [x / n, y / n];
}

/**
 * 106 点から位置合わせの 5 点(目の中心 × 2・鼻先・口の両端)を作る。
 * 顔の矩形から大きく外れていれば null(呼び出し側で SCRFD の 5 点を使う)。
 */
export function alignKpsFrom106(points: readonly Point[], bbox: Box): Point[] | null {
  if (points.length < 106) return null;
  const kps: Point[] = [
    meanOf(points, EYE_LEFT),
    meanOf(points, EYE_RIGHT),
    points[NOSE_TIP] as Point,
    points[MOUTH_LEFT] as Point,
    points[MOUTH_RIGHT] as Point,
  ];
  const margin = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) * 0.5;
  const inside = kps.every(
    ([x, y]) =>
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      x >= bbox[0] - margin &&
      x <= bbox[2] + margin &&
      y >= bbox[1] - margin &&
      y <= bbox[3] + margin,
  );
  return inside ? kps : null;
}
