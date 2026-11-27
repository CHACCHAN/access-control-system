/**
 * 本人確認の画面で、カメラ映像を顔に寄せて追うための計算(純粋な関数)。
 * 座標は CyanotypeCamera の center と同じく、映像の幅・高さを 1 とした割合で表す。
 */

export type Point = readonly [number, number];
type Size = { width: number; height: number };
/** 顔の矩形 [x1, y1, x2, y2](映像の画素) */
type Box = readonly [number, number, number, number];

/** smoothToward で、これより近づいたら目標に合わせて止める */
const SETTLE = 0.0005;

const clamp = (value: number, min: number, max: number) =>
  min > max ? 0.5 : Math.min(max, Math.max(min, value));

/**
 * 顔を枠の faceY の高さ(上端 0・下端 1)・横の中央に置くための、CyanotypeCamera の center。
 * 映像の外を映さないよう、枠に映る範囲が映像の中に収まる所までにとどめる。
 *
 * - CyanotypeCamera は枠を覆うように映像を切り抜き(枠と映像の縦横比が違えば、はみ出した側を切る)、
 *   それを zoom 倍に拡大して、center の位置を枠の中央に置く
 * - 映像は左右を反転して描くので、center の横の位置も反転した座標(1 − 顔の横の位置)で渡す
 */
export function followCenter(
  face: Box,
  video: Size,
  view: Size,
  zoom: number,
  faceY: number,
): Point {
  const viewAspect = view.width > 0 && view.height > 0 ? view.width / view.height : 1;
  const videoAspect = video.width / video.height;
  const scale =
    viewAspect > videoAspect ? [1, videoAspect / viewAspect] : [viewAspect / videoAspect, 1];
  // 枠に映る範囲の幅と高さ(映像の幅・高さに対する割合)
  const spanX = (scale[0] as number) / zoom;
  const spanY = (scale[1] as number) / zoom;
  const faceX = (face[0] + face[2]) / 2 / video.width;
  const faceMidY = (face[1] + face[3]) / 2 / video.height;
  return [
    clamp(1 - faceX, spanX / 2, 1 - spanX / 2),
    clamp(faceMidY - (faceY - 0.5) * spanY, spanY / 2, 1 - spanY / 2),
  ];
}

/**
 * from から to へ、dtSeconds 秒ぶん近づけた位置。
 * followSeconds でおよそ追いつく(残りが 5% になる)なめらかさで動く。0 ならすぐに to にする
 */
export function smoothToward(
  from: Point,
  to: Point,
  dtSeconds: number,
  followSeconds: number,
): Point {
  if (followSeconds <= 0) return to;
  const k = 1 - Math.exp((-3 * Math.max(0, dtSeconds)) / followSeconds);
  const x = from[0] + (to[0] - from[0]) * k;
  const y = from[1] + (to[1] - from[1]) * k;
  return Math.abs(to[0] - x) < SETTLE && Math.abs(to[1] - y) < SETTLE ? to : [x, y];
}
