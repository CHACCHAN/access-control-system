/**
 * 掴まれてから着地して立ち直るまでの体の動き。描画から切り離した純粋な関数。
 *
 * 座標はワールド座標(画面の高さが 1、上が +Y)。体の傾き(roll)は画面の面の中での回転で、
 * 反時計回りが正(ラジアン)。体の座標は足もとを原点とし、まっすぐ立ったときの上が +Y。
 *
 * - 掴まれている(held): 掴んだ点を支点に、重心が振り子のように揺れる。支点は指の位置
 * - 飛んでいる(fly): 離したときの勢いで飛び、重力で落ちる。空中で姿勢を立て直す。
 *   画面の端と天井では跳ね返り、床に着くと、勢いが強ければ跳ね、弱ければ着地する
 * - 着地した(land): 膝を曲げて衝撃を受け、滑りながら止まり、立ち直る
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface BodyConfig {
  /** 身長 */
  height: number;
  /** 足もとから重心までの高さ */
  comHeight: number;
  /** 重力の加速度(ワールド座標 / 秒²) */
  gravity: number;
  /** 空気の抵抗(1 / 秒)。揺れと飛ぶ勢いを弱める */
  damping: number;
  /** 床・壁・天井に当たったときに残る勢いの割合 */
  bounce: number;
  /** 着地してから立ち直るまで(秒) */
  recoverSeconds: number;
  /** 飛んでいるとき、重心が動ける範囲 */
  minX: number;
  maxX: number;
  ceilingY: number;
  /** 床(足もとが着く高さ) */
  floorY: number;
}

export interface HeldBody {
  mode: "held";
  /** 支点(指の位置) */
  pivot: Vec2;
  /** 掴んだ点(体の座標) */
  grab: Vec2;
  /** 重心の位置と速さ */
  com: Vec2;
  vel: Vec2;
  /** 支点から重心までの長さ */
  length: number;
  /** まっすぐ立ったときの、掴んだ点から重心への向き(ラジアン) */
  rest: number;
  roll: number;
  /** 傾きの変わる速さ(ラジアン / 秒) */
  spin: number;
}

export interface FlyingBody {
  mode: "fly";
  com: Vec2;
  vel: Vec2;
  roll: number;
  spin: number;
  /** 床で跳ねた回数 */
  bounces: number;
  /** これまでに床に当たったときの、いちばん速い速さ(着地で膝を曲げる深さに使う) */
  hardest: number;
  /** 自分から飛び降りた(じたばたせず、床でも跳ねない) */
  calm?: boolean;
}

export interface LandedBody {
  mode: "land";
  /** 足もとの位置と、滑る速さ */
  x: number;
  vx: number;
  roll: number;
  spin: number;
  /** 着地してからの秒数 */
  elapsed: number;
  /** 衝撃の強さ(0〜1)。膝を曲げる深さに使う */
  impact: number;
}

export type Body = HeldBody | FlyingBody | LandedBody;

/** 体をどこに、どれだけ傾けて描くか */
export interface BodyView {
  /** 足もと(体の座標の原点)の位置 */
  x: number;
  y: number;
  roll: number;
  /** 手足をばたつかせる強さ(0〜1) */
  flail: number;
  /** 膝を曲げて衝撃を受ける深さ(0〜1) */
  crouch: number;
  /** 自分から飛び降りている(宙で膝を抱える姿にする) */
  leap: boolean;
}

/** 物理を細かく刻む間隔(秒)。振り子が暴れないように */
const SUBSTEP = 1 / 120;
/** 支点から重心までの長さの下限(身長に対する割合)。重心の近くを掴んでも暴れないように */
const MIN_LENGTH = 0.12;
/** 空中で姿勢を立て直す速さ(ラジアン / 秒で表した固有の角速度) */
const RIGHTING_RATE = 9;
/** 着地したあとに姿勢を立て直す速さ */
const LAND_RIGHTING_RATE = 14;
/** 床に着いたとき、この速さ(身長 / 秒)より遅ければ跳ねずに着地する */
const LAND_SPEED = 1.2;
/** 床で跳ねる回数の上限 */
const MAX_BOUNCES = 4;
/** この角度より傾いたまま床に着いたら、ひと跳ねして立て直す時間を作る */
const LAND_TILT = 0.6;
/** 離したときの勢いの上限(画面の高さ / 秒) */
const MAX_THROW = 8;
/** 回る速さの上限(ラジアン / 秒) */
const MAX_SPIN = 14;
/** 着地して滑るときの止まりやすさ(1 / 秒) */
const FRICTION = 7;
/** 膝を曲げきるまでの秒数 */
const CROUCH_IN = 0.06;

const TAU = Math.PI * 2;

const rotate = (v: Vec2, angle: number): Vec2 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
};

/** a - b を -π〜π に収める */
const angleDelta = (a: number, b: number) => {
  const d = (a - b) % TAU;
  return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d;
};

/** いちばん近い「まっすぐ立った」傾き(2π の倍数) */
const uprightNear = (roll: number) => Math.round(roll / TAU) * TAU;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const limit = (v: Vec2, max: number): Vec2 => {
  const len = Math.hypot(v.x, v.y);
  return len > max ? { x: (v.x / len) * max, y: (v.y / len) * max } : v;
};

/** 体の座標の点を、ワールド座標へ */
function toWorld(origin: Vec2, roll: number, local: Vec2): Vec2 {
  const r = rotate(local, roll);
  return { x: origin.x + r.x, y: origin.y + r.y };
}

/** 重心の位置と傾きから、足もとの位置 */
function feetFromCom(com: Vec2, roll: number, cfg: BodyConfig): Vec2 {
  return toWorld(com, roll, { x: 0, y: -cfg.comHeight });
}

/**
 * 掴む。origin と roll はいまの体の足もとと傾き、point は掴んだ所(ワールド座標)、
 * vel はいまの体の速さ。nudge は、重心の真下を掴んでも振り子が倒れ始めるよう加える小さな横の速さ
 */
export function grabBody(
  origin: Vec2,
  roll: number,
  point: Vec2,
  vel: Vec2,
  cfg: BodyConfig,
  nudge = 0,
): HeldBody {
  const grab = rotate({ x: point.x - origin.x, y: point.y - origin.y }, -roll);
  const d = { x: -grab.x, y: cfg.comHeight - grab.y };
  const distance = Math.hypot(d.x, d.y);
  const length = Math.max(distance, cfg.height * MIN_LENGTH);
  const rest = distance > 1e-9 ? Math.atan2(d.y, d.x) : -Math.PI / 2;
  const toCom = rotate({ x: Math.cos(rest) * length, y: Math.sin(rest) * length }, roll);
  return {
    mode: "held",
    pivot: { ...point },
    grab,
    com: { x: point.x + toCom.x, y: point.y + toCom.y },
    vel: { x: vel.x + nudge, y: vel.y },
    length,
    rest,
    roll,
    spin: 0,
  };
}

/** 掴んだまま dt 秒進める。pivot は新しい支点(指の位置) */
export function stepHeld(body: HeldBody, pivot: Vec2, cfg: BodyConfig, dt: number): HeldBody {
  if (dt <= 0) return { ...body, pivot: { ...pivot } };
  const steps = Math.max(1, Math.ceil(dt / SUBSTEP));
  const h = dt / steps;
  const keep = Math.exp(-cfg.damping * h);
  let com = body.com;
  let vel = body.vel;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const p = {
      x: body.pivot.x + (pivot.x - body.pivot.x) * t,
      y: body.pivot.y + (pivot.y - body.pivot.y) * t,
    };
    const v = { x: vel.x * keep, y: vel.y * keep - cfg.gravity * h };
    const moved = { x: com.x + v.x * h, y: com.y + v.y * h };
    // 支点からの長さを保つ位置へ戻し、その動きから速さを求める
    let dx = moved.x - p.x;
    let dy = moved.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      dx = 0;
      dy = -1;
    } else {
      dx /= len;
      dy /= len;
    }
    const next = { x: p.x + dx * body.length, y: p.y + dy * body.length };
    vel = { x: (next.x - com.x) / h, y: (next.y - com.y) / h };
    com = next;
  }
  const angle = Math.atan2(com.y - pivot.y, com.x - pivot.x) - body.rest;
  const roll = body.roll + angleDelta(angle, body.roll);
  return {
    ...body,
    pivot: { ...pivot },
    com,
    vel,
    roll,
    spin: (roll - body.roll) / dt,
  };
}

/** 離す。strength は離したときの勢いにかける倍率 */
export function releaseBody(body: HeldBody, strength: number, cfg: BodyConfig): FlyingBody {
  const vel = limit({ x: body.vel.x * strength, y: body.vel.y * strength }, MAX_THROW);
  // 振り子の長さに下限を付けたぶん、重心の位置がずれているので、体の形から求め直す
  const origin = toWorld(body.pivot, body.roll, { x: -body.grab.x, y: -body.grab.y });
  return {
    mode: "fly",
    com: toWorld(origin, body.roll, { x: 0, y: cfg.comHeight }),
    vel,
    roll: body.roll,
    spin: clamp(body.spin * Math.min(1, strength), -MAX_SPIN, MAX_SPIN),
    bounces: 0,
    hardest: 0,
  };
}

/** 立てる力をかけて、傾きと回る速さを h 秒進める */
function right(roll: number, spin: number, rate: number, h: number) {
  const k = rate * rate;
  const c = 2 * 0.75 * rate;
  const nextSpin = spin + (k * (uprightNear(roll) - roll) - c * spin) * h;
  return { roll: roll + nextSpin * h, spin: nextSpin };
}

/** 飛んでいる体を dt 秒進める。床に着いて止まったら、着地した体を返す */
export function stepFlying(body: FlyingBody, cfg: BodyConfig, dt: number): FlyingBody | LandedBody {
  const steps = Math.max(1, Math.ceil(dt / SUBSTEP));
  const h = dt / steps;
  const drag = Math.exp(-cfg.damping * 0.3 * h);
  let { com, vel, roll, spin, bounces, hardest } = body;
  for (let i = 0; i < steps; i++) {
    vel = { x: vel.x * drag, y: (vel.y - cfg.gravity * h) * drag };
    com = { x: com.x + vel.x * h, y: com.y + vel.y * h };
    ({ roll, spin } = right(roll, spin, RIGHTING_RATE, h));

    // 画面の左右の端と天井で跳ね返る
    if (com.x < cfg.minX || com.x > cfg.maxX) {
      com = { ...com, x: clamp(com.x, cfg.minX, cfg.maxX) };
      vel = { ...vel, x: -vel.x * cfg.bounce };
    }
    if (com.y > cfg.ceilingY) {
      com = { ...com, y: cfg.ceilingY };
      vel = { ...vel, y: -Math.abs(vel.y) * cfg.bounce };
    }

    // 体のいちばん低い所(足もとか頭)が床より下なら、床の上へ押し戻す
    const feet = feetFromCom(com, roll, cfg);
    const head = toWorld(feet, roll, { x: 0, y: cfg.height });
    const lowest = Math.min(feet.y, head.y);
    if (lowest >= cfg.floorY) continue;
    com = { ...com, y: com.y + (cfg.floorY - lowest) };
    if (vel.y >= 0) continue;

    const speed = -vel.y;
    hardest = Math.max(hardest, speed);
    const tilted = Math.abs(roll - uprightNear(roll)) > LAND_TILT;
    const canBounce = bounces < MAX_BOUNCES;
    const hard = speed > LAND_SPEED * cfg.height && cfg.bounce > 0 && !body.calm;
    if (canBounce && (hard || tilted)) {
      // 跳ねる。傾いたままなら、立て直すあいだ浮いていられるだけ跳ねる
      const hop = tilted ? Math.sqrt(cfg.gravity * cfg.height * 0.3) : 0;
      vel = { x: vel.x * 0.8, y: Math.max(speed * cfg.bounce, hop) };
      spin *= 0.6;
      bounces += 1;
      continue;
    }
    const fall = Math.sqrt(2 * cfg.gravity * cfg.height);
    return {
      mode: "land",
      x: feet.x,
      vx: vel.x,
      roll,
      spin,
      elapsed: 0,
      impact: clamp(hardest / fall, 0.3, 1),
    };
  }
  return { mode: "fly", com, vel, roll, spin, bounces, hardest, calm: body.calm };
}

/** 自分から飛び降りる体。feet は足もとの位置、vel は跳んだ勢い */
export function leapBody(feet: Vec2, vel: Vec2, cfg: BodyConfig): FlyingBody {
  return {
    mode: "fly",
    com: { x: feet.x, y: feet.y + cfg.comHeight },
    vel,
    roll: 0,
    spin: 0,
    bounces: 0,
    hardest: 0,
    calm: true,
  };
}

/** 着地した体を dt 秒進める */
export function stepLanded(body: LandedBody, cfg: BodyConfig, dt: number): LandedBody {
  const steps = Math.max(1, Math.ceil(dt / SUBSTEP));
  const h = dt / steps;
  let { x, vx, roll, spin } = body;
  for (let i = 0; i < steps; i++) {
    vx *= Math.exp(-FRICTION * h);
    x = clamp(x + vx * h, cfg.minX, cfg.maxX);
    ({ roll, spin } = right(roll, spin, LAND_RIGHTING_RATE, h));
  }
  return { ...body, x, vx, roll, spin, elapsed: body.elapsed + dt };
}

/** 着地して、立ち直り終えたか */
export function hasRecovered(body: LandedBody, cfg: BodyConfig) {
  return (
    body.elapsed >= cfg.recoverSeconds &&
    Math.abs(body.roll - uprightNear(body.roll)) < 0.02 &&
    Math.abs(body.vx) < cfg.height * 0.05
  );
}

/** いまの体を、どこにどう描くか */
export function viewBody(body: Body, cfg: BodyConfig): BodyView {
  switch (body.mode) {
    case "held": {
      const origin = toWorld(body.pivot, body.roll, { x: -body.grab.x, y: -body.grab.y });
      return { x: origin.x, y: origin.y, roll: body.roll, flail: 1, crouch: 0, leap: false };
    }
    case "fly": {
      const feet = feetFromCom(body.com, body.roll, cfg);
      const calm = body.calm === true;
      return { x: feet.x, y: feet.y, roll: body.roll, flail: calm ? 0 : 1, crouch: 0, leap: calm };
    }
    case "land": {
      const t = cfg.recoverSeconds > 0 ? body.elapsed / cfg.recoverSeconds : 1;
      const dip = Math.min(1, body.elapsed / CROUCH_IN);
      const rise = smoothstep(0.15, 1, t);
      return {
        x: body.x,
        y: cfg.floorY,
        roll: body.roll,
        flail: 0,
        crouch: body.impact * dip * (1 - rise),
        leap: false,
      };
    }
  }
}

function smoothstep(edge0: number, edge1: number, v: number) {
  const t = clamp((v - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
