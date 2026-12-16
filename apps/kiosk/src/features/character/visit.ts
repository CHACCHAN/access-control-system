import type { Pose } from "./pose";

/**
 * 画面の中への寄り道。描画から切り離した純粋な部分(行き先の選び方と、寄り道の姿)。
 *
 * - 眺める(watch): カメラの映像の前まで歩き、映像のほうを向いて腕を組んで眺める
 * - 登る(climb): 名前の一覧の下まで歩き、よじ登って見出しの線に腰かけ、足をぶらぶらさせる。
 *   降りるときは飛び降りる(飛んでから着地するまでは hold.ts の体の動き)
 *
 * 行き先は、キオスクの画面の部品(data-character-spot / data-character-ledge)の位置を
 * 舞台がワールド座標に直して渡す。骨の向きの決まりは pose.ts と同じ。
 */

/** 横の範囲(ワールド座標) */
export interface Span {
  minX: number;
  maxX: number;
}

/** 腰かけられる線(見出しの下の線)。y は線の高さ */
export interface Ledge<T = unknown> extends Span {
  y: number;
  /** 舞台が測り直すための手がかり(画面の部品) */
  key: T;
}

export interface Spots<T = unknown> {
  /** カメラの映像の横の範囲 */
  watch: Span | null;
  /** 名前の一覧の見出しの線(見えているものだけ) */
  ledges: Ledge<T>[];
}

export interface VisitChoice {
  watch: boolean;
  climb: boolean;
}

export type VisitPlan<T = unknown> =
  | { kind: "watch"; x: number }
  | { kind: "climb"; x: number; ledge: Ledge<T> };

export interface VisitBody {
  /** 足もとから腰(脚の付け根)までの高さ(ワールド座標) */
  hipHeight: number;
  /** 床の高さ(足もと) */
  floorY: number;
  /** 身長 */
  height: number;
}

export type Random = () => number;

/** 範囲の端から、この割合だけ内側を選ぶ(端に寄りすぎないように) */
const INSET = 0.2;
/** 線に腰かけたとき、足もとが床からこれだけ(身長に対する割合)上になければ登らない */
const MIN_CLIMB = 0.25;

/** 2 つの範囲が重なる所。重ならなければ null */
function overlap(a: Span, b: Span): Span | null {
  const minX = Math.max(a.minX, b.minX);
  const maxX = Math.min(a.maxX, b.maxX);
  return maxX > minX ? { minX, maxX } : null;
}

/** 範囲の中から、端に寄りすぎない所を選ぶ */
function pickIn(span: Span, rng: Random) {
  const inset = (span.maxX - span.minX) * INSET;
  return span.minX + inset + (span.maxX - span.minX - inset * 2) * rng();
}

/** 線に腰かけたときの足もとの高さ(腰が線の上に乗る) */
export const sitFeetY = (ledgeY: number, body: VisitBody) => ledgeY - body.hipHeight;

/**
 * 寄り道の行き先を選ぶ。歩ける範囲(walk)と重なる所だけ。登れる線は、腰かけたとき足が床から
 * 十分に離れるもの。どれもなければ null
 */
export function planVisit<T>(
  spots: Spots<T>,
  walk: Span,
  choice: VisitChoice,
  body: VisitBody,
  rng: Random,
): VisitPlan<T> | null {
  const plans: (() => VisitPlan<T>)[] = [];
  const watch = choice.watch && spots.watch ? overlap(spots.watch, walk) : null;
  if (watch) plans.push(() => ({ kind: "watch", x: pickIn(watch, rng) }));
  if (choice.climb) {
    const ledges = spots.ledges.flatMap((ledge) => {
      const span = overlap(ledge, walk);
      const high = sitFeetY(ledge.y, body) - body.floorY >= body.height * MIN_CLIMB;
      return span && high ? [{ ledge, span }] : [];
    });
    if (ledges.length > 0) {
      plans.push(() => {
        const { ledge, span } = ledges[Math.floor(rng() * ledges.length)] ?? (ledges[0] as never);
        return { kind: "climb", x: pickIn(span, rng), ledge };
      });
    }
  }
  const plan = plans[Math.floor(rng() * plans.length)];
  return plan ? plan() : null;
}

const smoothstep = (edge0: number, edge1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * 腕を組んで眺める姿。t は眺め始めてからの秒数。
 * 上腕を体の前へ寄せ、肘を深く曲げて前腕を胸の前で重ねる。ときどき首をかしげ、重心を移す
 */
export function watchPose(t: number, armDown: number): Pose {
  // 8 秒ごとに首をかしげ、ゆっくり戻す
  const tilt = Math.sin((t / 8) * Math.PI * 2) * 0.5 + 0.5;
  const shift = Math.sin(t * 0.35);
  return {
    bones: {
      hips: [0, 0, 0.03 * shift],
      spine: [-0.05, 0, -0.02 * shift],
      chest: [-0.03, 0, 0],
      neck: [0.04, 0, 0],
      head: [0.06, 0, 0.16 * tilt],
      // 下ろした腕を縦の軸で内へひねると、肘を曲げたとき前腕が胸の前を横切る
      leftUpperArm: [-0.2, -0.9, -armDown],
      rightUpperArm: [-0.2, 0.9, armDown],
      leftLowerArm: [0, -1.7, 0],
      rightLowerArm: [0, 1.85, 0],
      leftUpperLeg: [0, 0, 0.05 + 0.03 * shift],
      rightUpperLeg: [0, 0, -0.05 + 0.03 * shift],
    },
    hipsDrop: 0,
  };
}

/** 1 回(右と左で 2 手)よじ登るのに進む高さ(身長に対する割合) */
export const CLIMB_STRIDE = 0.28;

/**
 * よじ登る姿(背中をこちらに向けて)。climbed は登った高さ(身長に対する割合)。
 * 片手を上へ伸ばし、反対側の脚を上げて、交互に入れ替える
 */
export function climbPose(climbed: number, armDown: number): Pose {
  const p = (climbed / CLIMB_STRIDE) * Math.PI * 2;
  const left = 0.5 + 0.5 * Math.sin(p);
  const right = 1 - left;
  // 上げた腕は頭の上まで、下げた腕は肩の高さで肘を曲げる
  const armUp = (v: number) => -armDown * 0.1 + (armDown * 0.1 + 1.35) * v;
  return {
    bones: {
      spine: [0.1, 0.06 * (left - right), 0],
      chest: [0.05, 0, 0],
      head: [-0.25, 0, 0],
      leftUpperArm: [-0.35 * left, 0, armUp(left)],
      rightUpperArm: [-0.35 * right, 0, -armUp(right)],
      leftLowerArm: [0, -(0.25 + 1.1 * right), 0],
      rightLowerArm: [0, 0.25 + 1.1 * left, 0],
      // 腕と反対の脚を上げる
      leftUpperLeg: [-0.95 * right, 0, 0.08],
      rightUpperLeg: [-0.95 * left, 0, -0.08],
      leftLowerLeg: [0.25 + 1.35 * right, 0, 0],
      rightLowerLeg: [0.25 + 1.35 * left, 0, 0],
      leftFoot: [0.4 * right, 0, 0],
      rightFoot: [0.4 * left, 0, 0],
    },
    hipsDrop: 0,
  };
}

/**
 * 線に腰かけた姿(こちらを向いて)。t は腰かけてからの秒数。
 * 太ももを前へ水平に出し、すねを下へ垂らして交互に揺らす。手は腰の横で線につく
 */
export function sitPose(t: number, armDown: number): Pose {
  const swing = 0.28 * Math.sin(t * 2.3);
  const swing2 = 0.28 * Math.sin(t * 2.3 + 2.2);
  const look = Math.sin(t * 0.4);
  return {
    bones: {
      spine: [0.12, 0, 0],
      chest: [0.04, 0, 0],
      head: [0.05, 0.12 * look, 0],
      leftUpperLeg: [-1.5, 0, 0.1],
      rightUpperLeg: [-1.5, 0, -0.1],
      leftLowerLeg: [1.45 + swing, 0, 0],
      rightLowerLeg: [1.45 + swing2, 0, 0],
      leftFoot: [0.2, 0, 0],
      rightFoot: [0.2, 0, 0],
      leftUpperArm: [0.3, 0, -Math.min(1.45, armDown + 0.2)],
      rightUpperArm: [0.3, 0, Math.min(1.45, armDown + 0.2)],
      leftLowerArm: [0, -0.15, 0],
      rightLowerArm: [0, 0.15, 0],
    },
    hipsDrop: 0,
  };
}

/** 飛び降りている間の姿。膝を少し抱え、腕を広げてバランスをとる */
export function leapPose(armDown: number): Pose {
  return {
    bones: {
      spine: [0.08, 0, 0],
      head: [0.15, 0, 0],
      leftUpperArm: [-0.2, 0, -armDown + 0.9],
      rightUpperArm: [-0.2, 0, armDown - 0.9],
      leftLowerArm: [0, -0.4, 0],
      rightLowerArm: [0, 0.4, 0],
      leftUpperLeg: [-0.55, 0, 0.06],
      rightUpperLeg: [-0.4, 0, -0.06],
      leftLowerLeg: [0.9, 0, 0],
      rightLowerLeg: [0.7, 0, 0],
    },
    hipsDrop: 0,
  };
}

/** 寄り道の姿を重ねる割合。始めの blend 秒で入り、残り blend 秒で抜ける */
export function visitWeight(elapsed: number, left: number, blend = 0.6) {
  return smoothstep(0, blend, elapsed) * smoothstep(0, blend, left);
}
