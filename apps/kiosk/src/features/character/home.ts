/**
 * 定位置。本人確認の画面・メンバーの操作の画面を出している間、キャラクタを画面の右半分に大きく出す。
 * 描画から切り離した純粋な部分(測った枠から、立つ場所と身長を決める)。
 *
 * 枠は、画面の部品に付けた印から舞台が測る。
 * - `data-character-home`: この部品の横の範囲と上の端の中に収める。値が "right" なら右半分、"left" なら左半分だけ
 * - `data-character-home-floor`: この部品の上の端に立つ(下のメニューに重ねない)。なければ home の下の端
 */

/** 画面の上の四角(CSS ピクセル。下が +Y) */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type HomeHalf = "right" | "left" | null;

/** 定位置の枠(CSS ピクセル)。狭すぎれば null */
export function homeArea(home: Rect, floor: Rect | null, half: HomeHalf): Rect | null {
  const middle = (home.left + home.right) / 2;
  const left = half === "right" ? middle : home.left;
  const right = half === "left" ? middle : home.right;
  const bottom = floor ? floor.top : home.bottom;
  if (right - left < 1 || bottom - home.top < 1) return null;
  return { left, top: home.top, right, bottom };
}

/** 定位置に立つ場所(ワールド座標。上が +Y)と身長 */
export interface HomePlacement {
  x: number;
  feetY: number;
  height: number;
}

/** 体の幅(腕を下ろした姿で、しぐさの腕も少し収まるくらい)。身長に対する割合 */
const BODY_WIDTH = 0.5;

/**
 * 枠(ワールド座標。top > bottom)の中に立たせる。足もとは下の端。
 * 横は align で決める(0 で体が枠の左の端に、0.5 で真ん中に、1 で右の端に着く)。
 * 身長は枠の高さの size 倍。枠が細ければ、体の幅が収まるまで小さくする
 */
export function homePlacement(
  area: { left: number; right: number; top: number; bottom: number },
  size: number,
  align: number,
): HomePlacement {
  const width = area.right - area.left;
  const height = Math.max(0, Math.min((area.top - area.bottom) * size, width / BODY_WIDTH));
  const half = (height * BODY_WIDTH) / 2;
  const t = Math.min(1, Math.max(0, align));
  return { x: area.left + half + (width - half * 2) * t, feetY: area.bottom, height };
}
