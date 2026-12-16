/**
 * 前に立った人へ顔を向ける角度。描画から切り離した純粋な関数。
 *
 * 人は画面の外、画面の手前 distance の所に立つとみなす(ワールド座標。画面の高さが 1)。
 * 横の位置はカメラの映像の顔の位置から決め、目の高さは設定の値を使う。
 */

export interface LookConfig {
  /** 首を左右に回す角度の上限(ラジアン)。上下はこの半分 */
  maxAngle: number;
  /** 画面から人までの距離 */
  distance: number;
  /** 映像の左右の端に映った人が、画面の中心から横にどれだけ離れているか(画面の幅に対する割合) */
  spread: number;
  /** 人の目の高さ(画面の中心から) */
  height: number;
  /** 画面の横幅(ワールド座標) */
  aspect: number;
}

/** 映像の中の顔の中心。x は鏡に映した向き(画面で見て右が 1)、y は上が 0 */
export interface FaceSpot {
  x: number;
  y: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 頭の位置 head から、映像の face に映った人を見る向き。体の向き bodyYaw に対する首の角度を返す。
 * yaw は正で正面から見て右(体の左)、pitch は正で上
 */
export function lookAngles(
  face: FaceSpot,
  head: { x: number; y: number },
  bodyYaw: number,
  cfg: LookConfig,
): { yaw: number; pitch: number } {
  const targetX = (face.x - 0.5) * cfg.aspect * cfg.spread;
  const distance = Math.max(0.01, cfg.distance);
  const yaw = Math.atan2(targetX - head.x, distance) - bodyYaw;
  const pitch = Math.atan2(cfg.height - head.y, distance);
  return {
    yaw: clamp(yaw, -cfg.maxAngle, cfg.maxAngle),
    pitch: clamp(pitch, -cfg.maxAngle / 2, cfg.maxAngle / 2),
  };
}

/** 口を開けるか。声の大きさ level が threshold を超えたら開け、その 6 割を下回ったら閉じる */
export function mouthOpen(open: boolean, level: number, threshold: number) {
  return open ? level >= threshold * 0.6 : level > threshold;
}
