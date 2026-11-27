/** 2 次元の点 [x, y] */
export type Point = [number, number];

/** 2×3 のアフィン変換 [[a, b, c], [d, e, f]]。(x, y) → (a·x + b·y + c, d·x + e·y + f) */
export type Affine = [[number, number, number], [number, number, number]];

/** 矩形 [x1, y1, x2, y2] */
export type Box = [number, number, number, number];

export const applyAffine = (m: Affine, [x, y]: Point): Point => [
  m[0][0] * x + m[0][1] * y + m[0][2],
  m[1][0] * x + m[1][1] * y + m[1][2],
];

export function invertAffine(m: Affine): Affine {
  const det = m[0][0] * m[1][1] - m[0][1] * m[1][0];
  const invDet = Math.abs(det) < 1e-12 ? 0 : 1 / det;
  const a = m[1][1] * invDet;
  const b = -m[0][1] * invDet;
  const c = -m[1][0] * invDet;
  const d = m[0][0] * invDet;
  return [
    [a, b, -(a * m[0][2] + b * m[1][2])],
    [c, d, -(c * m[0][2] + d * m[1][2])],
  ];
}

/**
 * src を dst に重ねる相似変換(回転・拡大・平行移動)を最小二乗で求める。
 * insightface の face_align.estimate_norm(skimage の SimilarityTransform)と同じ結果になる。
 */
export function estimateSimilarity(src: readonly Point[], dst: readonly Point[]): Affine {
  const n = src.length;
  let msx = 0;
  let msy = 0;
  let mdx = 0;
  let mdy = 0;
  for (let i = 0; i < n; i++) {
    const s = src[i] as Point;
    const d = dst[i] as Point;
    msx += s[0];
    msy += s[1];
    mdx += d[0];
    mdy += d[1];
  }
  msx /= n;
  msy /= n;
  mdx /= n;
  mdy /= n;

  // 中心をそろえた座標で a = Σ(s・d) / Σ|s|², b = Σ(s×d) / Σ|s|² を解く(変換は [[a, -b], [b, a]])
  let numA = 0;
  let numB = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const s = src[i] as Point;
    const d = dst[i] as Point;
    const sx = s[0] - msx;
    const sy = s[1] - msy;
    const dx = d[0] - mdx;
    const dy = d[1] - mdy;
    numA += sx * dx + sy * dy;
    numB += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  if (Math.abs(den) < 1e-12) {
    return [
      [1, 0, 0],
      [0, 1, 0],
    ];
  }
  const a = numA / den;
  const b = numB / den;
  return [
    [a, -b, mdx - a * msx + b * msy],
    [b, a, mdy - b * msx - a * msy],
  ];
}

export function iou(a: Box, b: Box): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const union = areaA + areaB - inter;
  return union <= 0 ? 0 : inter / union;
}

/** 重なりの大きい候補を、確からしさの高いほうだけ残して間引く */
export function nms<T extends { bbox: Box; score: number }>(
  candidates: T[],
  threshold: number,
): T[] {
  const sorted = candidates.toSorted((a, b) => b.score - a.score);
  const kept: T[] = [];
  for (const candidate of sorted) {
    if (kept.every((k) => iou(k.bbox, candidate.bbox) < threshold)) kept.push(candidate);
  }
  return kept;
}
