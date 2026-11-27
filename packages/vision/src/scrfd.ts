import { type Affine, type Box, nms, type Point } from "./geometry";
import { type RgbaImage, warpToTensor } from "./image";

/**
 * SCRFD(det_10g)による顔検出の前処理と後処理。insightface の scrfd.py に合わせている。
 * 出力は 9 本: 確からしさ(stride 8, 16, 32)、矩形(同)、5 点のキーポイント(同)の順。
 */

const STRIDES = [8, 16, 32] as const;
const ANCHORS_PER_CELL = 2;
/** 重なりを間引くときの IoU のしきい値(insightface の既定値) */
export const DETECTION_NMS_THRESHOLD = 0.4;

export interface FaceDetection {
  /** 元画像の座標 */
  bbox: Box;
  score: number;
  /** 左目・右目・鼻・口の左端・口の右端(画像の上での左右) */
  kps: Point[];
}

/** 左上に寄せて縮め、size × size の入力にする((x − 127.5) / 128、RGB) */
export function detectorInput(image: RgbaImage, size: number) {
  const scale = Math.min(size / image.width, size / image.height);
  const m: Affine = [
    [scale, 0, 0],
    [0, scale, 0],
  ];
  return { tensor: warpToTensor(image, m, size, size, (v) => (v - 127.5) / 128), scale };
}

/** 出力を元画像の座標の検出結果に直す。確からしさの高い順に並ぶ */
export function decodeDetections(
  outputs: readonly Float32Array[],
  options: { size: number; scale: number; scoreThreshold: number },
): FaceDetection[] {
  if (outputs.length !== 9) {
    throw new Error(`顔検出モデルの出力の数が想定(9)と違います: ${outputs.length}`);
  }
  const { size, scale, scoreThreshold } = options;
  const candidates: FaceDetection[] = [];

  STRIDES.forEach((stride, level) => {
    const scores = outputs[level] as Float32Array;
    const boxes = outputs[level + 3] as Float32Array;
    const points = outputs[level + 6] as Float32Array;
    const grid = Math.ceil(size / stride);
    const count = grid * grid * ANCHORS_PER_CELL;
    if (scores.length < count || boxes.length < count * 4 || points.length < count * 10) {
      throw new Error("顔検出モデルの出力の大きさが入力の大きさと合いません");
    }
    for (let i = 0; i < count; i++) {
      const score = scores[i] as number;
      if (score < scoreThreshold) continue;
      // 各セルに 2 つのアンカー。アンカーの中心はセルの左上 × stride
      const cell = Math.floor(i / ANCHORS_PER_CELL);
      const cx = (cell % grid) * stride;
      const cy = Math.floor(cell / grid) * stride;
      const b = i * 4;
      const bbox: Box = [
        (cx - (boxes[b] as number) * stride) / scale,
        (cy - (boxes[b + 1] as number) * stride) / scale,
        (cx + (boxes[b + 2] as number) * stride) / scale,
        (cy + (boxes[b + 3] as number) * stride) / scale,
      ];
      const kps: Point[] = [];
      for (let k = 0; k < 5; k++) {
        const p = i * 10 + k * 2;
        kps.push([
          (cx + (points[p] as number) * stride) / scale,
          (cy + (points[p + 1] as number) * stride) / scale,
        ]);
      }
      candidates.push({ bbox, score, kps });
    }
  });

  return nms(candidates, DETECTION_NMS_THRESHOLD);
}
