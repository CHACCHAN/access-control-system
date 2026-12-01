/**
 * カメラの映像の大きさを選ぶための計算(設定画面の「映像の大きさ」で使う)。
 * React に依存しない。
 */

/** 映像の大きさ(px) */
export interface VideoSize {
  width: number;
  height: number;
}

/** 選べる大きさの範囲(横と縦それぞれの下限と上限) */
export interface SizeLimits {
  min: VideoSize;
  max: VideoSize;
}

/**
 * 設定画面に並べる、よく使う大きさ(4:3 と 16:9)。範囲に収まるものだけを出す。
 * ここにない大きさは数値で入れられるので、設定項目にはしていない
 */
export const COMMON_SIZES: readonly VideoSize[] = [
  { width: 320, height: 240 },
  { width: 640, height: 360 },
  { width: 640, height: 480 },
  { width: 800, height: 600 },
  { width: 1280, height: 720 },
  { width: 1280, height: 960 },
  { width: 1600, height: 1200 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const sameSize = (a: VideoSize, b: VideoSize) =>
  a.width === b.width && a.height === b.height;

/** 横も縦も上限以下か */
export const fitsWithin = (size: VideoSize, max: VideoSize) =>
  size.width <= max.width && size.height <= max.height;

/**
 * 選べる範囲。設定のスキーマの範囲を、カメラが出せる最大の大きさでさらに狭める。
 * カメラの最大が分からなければスキーマの範囲のまま
 */
export function sizeLimits(schema: SizeLimits, cameraMax: VideoSize | null): SizeLimits {
  if (!cameraMax) return schema;
  return {
    min: schema.min,
    max: {
      width: clamp(cameraMax.width, schema.min.width, schema.max.width),
      height: clamp(cameraMax.height, schema.min.height, schema.max.height),
    },
  };
}

/** 範囲に収める。数値でない値(入力の途中で空にしたときなど)はそのまま返す */
export function clampSize(size: VideoSize, limits: SizeLimits): VideoSize {
  const fit = (value: number, min: number, max: number) =>
    Number.isFinite(value) ? clamp(Math.round(value), min, max) : value;
  return {
    width: fit(size.width, limits.min.width, limits.max.width),
    height: fit(size.height, limits.min.height, limits.max.height),
  };
}

export interface SizeChoice {
  size: VideoSize;
  /** カメラが出せる最大の大きさ */
  isMax: boolean;
}

/**
 * 並べる候補。よく使う大きさのうち範囲に収まるものに、カメラの最大を加える(小さい順)。
 * カメラの最大が分からないときは、よく使う大きさだけ
 */
export function sizeChoices(limits: SizeLimits, cameraMax: VideoSize | null): SizeChoice[] {
  const { min, max } = limits;
  const choices = COMMON_SIZES.filter(
    (size) => fitsWithin(size, max) && size.width >= min.width && size.height >= min.height,
  ).map((size) => ({ size, isMax: false }));
  if (!cameraMax) return choices;
  const same = choices.find((choice) => sameSize(choice.size, max));
  if (same) same.isMax = true;
  // 上限は横も縦もほかの候補以上なので、最後に足せば小さい順のまま
  else choices.push({ size: max, isMax: true });
  return choices;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** 縦横の比(4:3、16:9 など)。きりのよい比にならなければ null */
export function aspectLabel({ width, height }: VideoSize): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return null;
  }
  const d = gcd(width, height);
  const [w, h] = [width / d, height / d];
  // 16:10 は約分すると 8:5 になるので、ふつうの書き方に直す
  if (w === 8 && h === 5) return "16:10";
  return w <= 21 && h <= 21 ? `${w}:${h}` : null;
}
