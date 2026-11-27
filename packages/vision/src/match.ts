import type { Point } from "./geometry";

/** 照合に使う、1 人分の顔ベクトル(長さ 1 にそろえたもの) */
export interface GalleryEntry {
  memberId: string;
  vectors: Float32Array[];
}

export interface MatchResult {
  /** 一致とみなした人。基準に届かなければ null */
  memberId: string | null;
  /** いちばん似ていた人と、その類似度 */
  bestId: string | null;
  score: number;
  /** 2 番目に似ていた別の人の類似度 */
  second: number;
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) sum += (a[i] as number) * (b[i] as number);
  return sum;
}

/**
 * 1 対 N の照合。1 人が複数の顔を持つときは、いちばん似ている顔をその人の類似度にする。
 * 類似度が threshold 以上で、2 番目の人と margin 以上離れていれば一致とみなす。
 */
export function matchFace(
  embedding: ArrayLike<number>,
  gallery: readonly GalleryEntry[],
  options: { threshold: number; margin: number },
): MatchResult {
  let bestId: string | null = null;
  let best = Number.NEGATIVE_INFINITY;
  let second = Number.NEGATIVE_INFINITY;
  for (const entry of gallery) {
    if (entry.vectors.length === 0) continue;
    let score = Number.NEGATIVE_INFINITY;
    for (const vector of entry.vectors) score = Math.max(score, dot(embedding, vector));
    if (score > best) {
      second = best;
      best = score;
      bestId = entry.memberId;
    } else if (score > second) {
      second = score;
    }
  }
  if (bestId === null) return { memberId: null, bestId: null, score: 0, second: 0 };
  const clear = second === Number.NEGATIVE_INFINITY || best - second >= options.margin;
  return {
    memberId: best >= options.threshold && clear ? bestId : null,
    bestId,
    score: best,
    second: second === Number.NEGATIVE_INFINITY ? 0 : second,
  };
}

export interface PickResult {
  /** 一致した顔(faces の何番目か)と、その人。だれとも一致しなければ null */
  found: { index: number; memberId: string } | null;
  /** 先頭の顔が外した人のだれかと一致するなら、その人(呼ばない時間の人が映っているだけ) */
  primaryHeld: string | null;
}

/**
 * 何人か映っているとき、大きい順に並べた顔から、呼んでよい人と一致する最初の顔を選ぶ。
 * `held` の人は照合の相手から外す。そのため、
 * - 外した人がいちばん手前にいても、後ろの人と照合できる
 * - 外した人に間違われていた人は、外したあとの照合で本当の人と一致できる
 */
export function pickMatch(
  faces: readonly (ArrayLike<number> | null)[],
  gallery: readonly GalleryEntry[],
  options: { threshold: number; margin: number; held?: ReadonlySet<string> },
): PickResult {
  const held = options.held ?? new Set<string>();
  const callable = held.size > 0 ? gallery.filter((e) => !held.has(e.memberId)) : gallery;
  for (const [index, embedding] of faces.entries()) {
    if (!embedding) continue;
    const { memberId } = matchFace(embedding, callable, options);
    if (memberId) return { found: { index, memberId }, primaryHeld: null };
  }
  const primary = faces[0];
  if (!primary || held.size === 0) return { found: null, primaryHeld: null };
  // 表示のためだけなので、2 番目との差は見ない
  const { memberId } = matchFace(primary, gallery, { threshold: options.threshold, margin: 0 });
  return { found: null, primaryHeld: memberId !== null && held.has(memberId) ? memberId : null };
}

/**
 * 顔が横を向いている度合い。鼻が両目の中点からどれだけずれているかを、目の間隔に対する割合で返す
 * (正面で 0、大きく横を向くと 0.5 を超える)。
 */
export function faceTurn(kps: readonly Point[]): number {
  const [left, right, nose] = kps as [Point, Point, Point];
  const ex = right[0] - left[0];
  const ey = right[1] - left[1];
  const eyeDistance = Math.hypot(ex, ey);
  if (eyeDistance < 1e-6) return Number.POSITIVE_INFINITY;
  // 首をかしげていても測れるよう、目を結ぶ向きに沿ったずれだけを見る
  const nx = nose[0] - (left[0] + right[0]) / 2;
  const ny = nose[1] - (left[1] + right[1]) / 2;
  return Math.abs(nx * ex + ny * ey) / (eyeDistance * eyeDistance);
}
