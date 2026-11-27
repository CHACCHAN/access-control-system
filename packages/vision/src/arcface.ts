import { estimateSimilarity, type Point } from "./geometry";
import { type RgbaImage, warpToTensor } from "./image";

/**
 * ArcFace(w600k_r50)による顔ベクトル。insightface の face_align.py と arcface_onnx.py に合わせている。
 */

export const ARCFACE_INPUT_SIZE = 112;

/** 112 × 112 の中で、両目・鼻・口の両端が来るべき位置(face_align.py の arcface_dst) */
export const ARCFACE_DST: readonly Point[] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** 5 点で位置を合わせて 112 × 112 に切り出す((x − 127.5) / 127.5、RGB) */
export function arcfaceInput(image: RgbaImage, kps: readonly Point[]): Float32Array {
  const m = estimateSimilarity(kps, ARCFACE_DST);
  return warpToTensor(image, m, ARCFACE_INPUT_SIZE, ARCFACE_INPUT_SIZE, (v) => (v - 127.5) / 127.5);
}

/** 長さを 1 にそろえる */
export function l2normalize(vector: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += (vector[i] as number) ** 2;
  const norm = Math.max(Math.sqrt(sum), 1e-12);
  const out = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i++) out[i] = (vector[i] as number) / norm;
  return out;
}
