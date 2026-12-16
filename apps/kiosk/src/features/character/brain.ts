/**
 * キャラクタが歩き回る段取り。描画から切り離した純粋な関数で、時間を進めるたびに
 * 「どこにいて、どちらを向き、どれだけの勢いで歩いているか」を返す。
 *
 * 座標はワールド座標(画面の高さが 1)。向き(yaw)は正面(こちら)が 0 で、
 * 画面の右へ向くほど正、左へ向くほど負(ラジアン)。
 */

export interface BrainConfig {
  /** 体の中心が動ける範囲 */
  minX: number;
  maxX: number;
  /** 歩く速さ(1 秒に進む距離) */
  speed: number;
  /** 着いてから次に歩き出すまで(秒) */
  pauseMin: number;
  pauseMax: number;
  /** 一度に歩く距離の下限(範囲の幅に対する割合) */
  minWalk: number;
  /** 歩くときの体の向き(ラジアン。π/2 で真横) */
  walkYaw: number;
  /** 向きを変える速さ(ラジアン / 秒) */
  turnRate: number;
  /** false なら歩き出さない(アニメーションを切ったとき) */
  motion: boolean;
}

export interface BrainState {
  x: number;
  yaw: number;
  mode: "rest" | "walk";
  /** 歩いて向かっている場所 */
  targetX: number;
  /** 立ち止まっている残りの秒数 */
  restLeft: number;
  /** 歩く勢い。0 で止まっていて、1 で設定の速さ */
  pace: number;
}

export type Random = () => number;

/** 歩き出すときと止まるときに、勢いを変えるのにかかる時間(秒) */
const ACCEL_SECONDS = 0.45;
/** 向きがこれより大きくずれている間は、その場で向きを変えるだけで進まない(ラジアン) */
const TURN_BEFORE_WALK = 0.35;
/** 着く手前、この秒数ぶんの距離から勢いを落とす */
const BRAKE_SECONDS = 0.6;

const between = (rng: Random, min: number, max: number) => min + (Math.max(min, max) - min) * rng();

export function createBrain(x: number, config: BrainConfig, rng: Random): BrainState {
  return {
    x,
    yaw: 0,
    mode: "rest",
    targetX: x,
    restLeft: between(rng, config.pauseMin, config.pauseMax),
    pace: 0,
  };
}

/** 次に向かう場所を選ぶ。いまの場所から minWalk 以上離れた所。選べなければ遠い方の端 */
export function pickTarget(x: number, config: BrainConfig, rng: Random): number {
  const { minX, maxX } = config;
  const gap = Math.max(0, config.minWalk) * (maxX - minX);
  const left = Math.max(0, x - gap - minX);
  const right = Math.max(0, maxX - (x + gap));
  if (left + right <= 0) return x - minX > maxX - x ? minX : maxX;
  const pick = rng() * (left + right);
  return pick < left ? minX + pick : x + gap + (pick - left);
}

/** その場で立ち止まり、正面を向いて待たせる。resumeBrain を呼ぶまで歩き出さない */
export function haltBrain(state: BrainState): BrainState {
  return { ...state, mode: "rest", targetX: state.x, restLeft: Number.POSITIVE_INFINITY, pace: 0 };
}

/** 立ち止まらせていたのをやめ、delay 秒たったら歩き出させる */
export function resumeBrain(state: BrainState, delay: number): BrainState {
  return state.mode === "rest" ? { ...state, restLeft: Math.max(0, delay) } : state;
}

/** 角度 a を b へ、最大 step だけ近づける */
function approach(a: number, b: number, step: number) {
  const d = b - a;
  return Math.abs(d) <= step ? b : a + Math.sign(d) * step;
}

/**
 * 時間を dt 秒進める。新しい状態と、この間に歩いた距離(足の運びに使う)を返す。
 * いまの場所が範囲の外なら(範囲が狭まった、外へ投げられたなど)、歩いて中へ戻る。
 * アニメーションを切っているときは、その場で範囲の中へ移す
 */
export function stepBrain(
  state: BrainState,
  config: BrainConfig,
  dt: number,
  rng: Random,
): { state: BrainState; moved: number } {
  const lo = Math.min(config.minX, config.maxX);
  const hi = Math.max(config.minX, config.maxX);
  const cfg = { ...config, minX: lo, maxX: hi };
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
  let { x, yaw, mode, targetX, restLeft, pace } = state;
  targetX = clamp(targetX);
  if (x !== clamp(x)) {
    if (!cfg.motion) x = clamp(x);
    else if (mode === "rest" && Number.isFinite(restLeft)) {
      mode = "walk";
      targetX = clamp(x);
    }
  }
  const turn = cfg.turnRate * dt;

  if (mode === "rest") {
    pace = 0;
    yaw = approach(yaw, 0, turn);
    restLeft -= dt;
    if (restLeft <= 0 && cfg.motion && hi - lo > 1e-6) {
      mode = "walk";
      targetX = pickTarget(x, cfg, rng);
    }
    return { state: { x, yaw, mode, targetX, restLeft, pace }, moved: 0 };
  }

  const distance = Math.abs(targetX - x);
  const dir = Math.sign(targetX - x) || 1;
  yaw = approach(yaw, dir * cfg.walkYaw, turn);
  const facing = Math.abs(yaw - dir * cfg.walkYaw) <= TURN_BEFORE_WALK;

  // 着く手前で勢いを落とす(止まりきる前に着かないよう、下限を付ける)
  const brake = cfg.speed * BRAKE_SECONDS;
  const want =
    !cfg.motion || !facing ? 0 : Math.max(0.25, Math.min(1, Math.sqrt(distance / brake)));
  pace = approach(pace, want, dt / ACCEL_SECONDS);

  const moved = Math.min(distance, cfg.speed * pace * dt);
  x += dir * moved;
  if (distance - moved <= 1e-6) {
    x = targetX;
    mode = "rest";
    pace = 0;
    restLeft = between(rng, cfg.pauseMin, cfg.pauseMax);
  } else if (!cfg.motion && pace === 0) {
    // アニメーションを切ったら、その場で立ち止まる
    mode = "rest";
    restLeft = between(rng, cfg.pauseMin, cfg.pauseMax);
  }
  return { state: { x, yaw, mode, targetX, restLeft, pace }, moved };
}
