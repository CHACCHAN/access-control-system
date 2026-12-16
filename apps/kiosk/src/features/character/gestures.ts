import type { Settings } from "@acs/contracts";
import type { Pose } from "./pose";

/**
 * コードで作るしぐさ(VRMA のファイルがないときに使う)。
 * 立ち姿の上に重ねる姿を、始めてからの秒数ごとに返す。骨の向きの決まりは pose.ts と同じ
 * (体の前が +Z、体の左が +X。腕は Z で上げ下げし、X で前後に振る。X が負で前)。
 */

export type GestureName = Settings["character"]["confirmGesture"];

export interface GestureSpec {
  /** 長さ(秒。速さの倍率をかける前) */
  duration: number;
  /** しぐさの間、前に立った人へ顔を向ける強さ(0〜1)。お辞儀では向けない */
  look: number;
  /** t 秒目の姿。armDown は腕を下ろす角度(ラジアン) */
  pose: (t: number, armDown: number) => Pose;
}

/** 立ち姿から移るのと、立ち姿へ戻るのにかける秒数 */
const BLEND_IN = 0.25;
const BLEND_OUT = 0.35;

const smoothstep = (edge0: number, edge1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** 右手を顔の横に上げ、肘から先を左右に振る */
function wave(t: number, armDown: number): Pose {
  const swing = Math.sin(t * Math.PI * 2 * 2.2);
  return {
    bones: {
      spine: [0, 0.04, -0.03],
      chest: [0, 0.05, -0.03],
      head: [0, 0.06, 0.08],
      // 右腕: 肩から少し下げて前へ出し、肘から先を立てる
      rightUpperArm: [-0.3, 0, 0.15],
      rightLowerArm: [0, 0.15, -1.8 + 0.38 * swing],
      rightHand: [0, 0, 0.15 * swing],
      leftUpperArm: [-0.06, 0, -armDown],
      leftLowerArm: [0, -0.22, 0],
    },
    hipsDrop: 0,
  };
}

/** 両手を肩の上へ小さく 2 回突き上げ、膝で軽く弾む */
function cheer(t: number, armDown: number): Pose {
  // 0.45 秒ごとに突き上げる(2 回)
  const beat = t < 0.9 ? Math.abs(Math.sin((t / 0.45) * Math.PI)) : 0.35;
  const lift = 0.55 + 0.45 * beat;
  const knee = 0.22 * (1 - beat);
  return {
    bones: {
      spine: [-0.05, 0, 0],
      head: [-0.12, 0, 0],
      leftUpperArm: [-0.25, 0, -armDown + (armDown + 0.55) * lift],
      rightUpperArm: [-0.25, 0, armDown - (armDown + 0.55) * lift],
      leftLowerArm: [0, -0.3, 1.1 * lift],
      rightLowerArm: [0, 0.3, -1.1 * lift],
      leftUpperLeg: [-knee * 0.5, 0, 0],
      rightUpperLeg: [-knee * 0.5, 0, 0],
      leftLowerLeg: [knee, 0, 0],
      rightLowerLeg: [knee, 0, 0],
      leftFoot: [-knee * 0.5, 0, 0],
      rightFoot: [-knee * 0.5, 0, 0],
    },
    hipsDrop: 0.5 * (Math.cos(-knee * 0.5) + Math.cos(knee * 0.5)) - 1,
  };
}

/** 手を体の前でそろえ、腰から上を前へ倒し、少し止めてから戻す */
function bow(t: number, armDown: number): Pose {
  const down = smoothstep(0.05, 0.65, t) * (1 - smoothstep(1.35, 2.0, t));
  return {
    bones: {
      hips: [0.12 * down, 0, 0],
      spine: [0.42 * down, 0, 0],
      chest: [0.18 * down, 0, 0],
      neck: [0.1 * down, 0, 0],
      head: [0.12 * down, 0, 0],
      leftUpperArm: [-0.2 * down, 0, -armDown],
      rightUpperArm: [-0.2 * down, 0, armDown],
      leftLowerArm: [0, -0.5 * down, 0],
      rightLowerArm: [0, 0.5 * down, 0],
    },
    hipsDrop: 0,
  };
}

/** 2 回うなずく */
function nod(t: number, armDown: number): Pose {
  const dip = Math.max(0, Math.sin((t / 0.4) * Math.PI)) * (t < 0.8 ? 1 : 0);
  return {
    bones: {
      neck: [0.12 * dip, 0, 0],
      head: [0.22 * dip, 0, 0],
      leftUpperArm: [-0.06, 0, -armDown],
      rightUpperArm: [-0.06, 0, armDown],
    },
    hipsDrop: 0,
  };
}

/** 膝を曲げて腰を落とす姿(深さ 0〜1)。跳ねる前と着地で使う */
function squat(depth: number) {
  const hip = -0.75 * depth;
  const knee = 1.4 * depth;
  return {
    legs: {
      leftUpperLeg: [hip, 0, 0.04 * depth],
      rightUpperLeg: [hip, 0, -0.04 * depth],
      leftLowerLeg: [knee, 0, 0],
      rightLowerLeg: [knee, 0, 0],
      leftFoot: [-(hip + knee), 0, 0],
      rightFoot: [-(hip + knee), 0, 0],
    } satisfies Pose["bones"],
    // 太ももとすねが同じ長さとして、膝を曲げたぶん腰が下がる
    drop: 0.5 * (Math.cos(hip) + Math.cos(hip + knee)) - 1,
  };
}

/** 跳ぶ高さ(脚の長さに対する割合)と、宙にいる時間(秒) */
const JUMP_HEIGHT = 0.42;
const JUMP_START = 0.32;
const JUMP_AIR = 0.42;

/**
 * その場でぴょんと跳ぶ。しゃがんでため、腕を振り上げて跳び、膝を少し抱えて宙にいて、膝で受けて着地する。
 * 腰の高さ(hipsDrop)を立ち姿より上げると、足ごと体が浮く
 */
function jump(t: number, armDown: number): Pose {
  const land = JUMP_START + JUMP_AIR;
  // 跳ぶ前のため(しゃがむ)と、着地の衝撃(しゃがむ)
  const crouch =
    t < JUMP_START
      ? smoothstep(0.02, JUMP_START - 0.05, t) * (1 - smoothstep(JUMP_START - 0.06, JUMP_START, t))
      : smoothstep(land - 0.02, land + 0.06, t) * (1 - smoothstep(land + 0.12, land + 0.5, t));
  const u = (t - JUMP_START) / JUMP_AIR;
  const air = u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0;
  const tuck = air * 0.6;
  const { legs, drop } = squat(crouch * 0.8);
  const swing = t < JUMP_START ? -0.3 * crouch : air;
  return {
    bones: {
      ...legs,
      leftUpperLeg: [-tuck + (legs.leftUpperLeg[0] ?? 0), 0, 0.04],
      rightUpperLeg: [-tuck * 0.8 + (legs.rightUpperLeg[0] ?? 0), 0, -0.04],
      leftLowerLeg: [tuck * 1.5 + legs.leftLowerLeg[0], 0, 0],
      rightLowerLeg: [tuck * 1.3 + legs.rightLowerLeg[0], 0, 0],
      spine: [0.25 * crouch - 0.08 * air, 0, 0],
      head: [-0.15 * crouch - 0.1 * air, 0, 0],
      // 跳ぶときに両腕を前から上へ振り上げる
      leftUpperArm: [-0.5 * Math.max(0, swing), 0, -armDown + (armDown + 0.3) * Math.max(0, swing)],
      rightUpperArm: [-0.5 * Math.max(0, swing), 0, armDown - (armDown + 0.3) * Math.max(0, swing)],
      leftLowerArm: [0, -0.4, 0],
      rightLowerArm: [0, 0.4, 0],
    },
    hipsDrop: drop + JUMP_HEIGHT * air,
  };
}

/** 角度を -π〜π に収める(回り終えたとき 2π が 0 に戻り、立ち姿へ戻るときに逆回りしない) */
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** その場で小さく跳ねながら、くるっと 1 回転する。腕を少し広げてバランスをとる */
function spin(t: number, armDown: number): Pose {
  const turn = smoothstep(0.25, 1.15, t);
  // 回っている間だけ、腕を広げて少し浮く
  const open = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.2) / 1.05)));
  const hop = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.3) / 0.8)))) * 0.12;
  return {
    bones: {
      hips: [0, wrapAngle(turn * Math.PI * 2), 0],
      spine: [0, -0.12 * open, 0],
      head: [-0.05 * open, 0.15 * open, 0],
      leftUpperArm: [0, 0, -armDown + 0.75 * open],
      rightUpperArm: [0, 0, armDown - 0.75 * open],
      leftLowerArm: [0, -0.25 * open, 0],
      rightLowerArm: [0, 0.25 * open, 0],
      leftUpperLeg: [-0.18 * open, 0, 0.05 * open],
      leftLowerLeg: [0.35 * open, 0, 0],
    },
    hipsDrop: hop,
  };
}

/** びくっと驚いて、両手を胸の前に上げ、体を後ろへ反らせる。少し止めてから戻る */
function surprise(t: number, armDown: number): Pose {
  // すばやく構え(0.12 秒)、ゆっくり戻る
  const startle = smoothstep(0, 0.12, t) * (1 - smoothstep(0.75, 1.35, t));
  const jolt = Math.max(0, Math.sin(Math.PI * Math.min(1, t / 0.22))) * 0.1;
  const shiver = Math.sin(t * 40) * 0.02 * startle;
  return {
    bones: {
      spine: [-0.22 * startle, 0, shiver],
      chest: [-0.12 * startle, 0, 0],
      neck: [-0.1 * startle, 0, 0],
      head: [-0.12 * startle, 0, 0],
      // 肘を曲げて、手のひらを前へ向けるように胸の高さへ
      leftUpperArm: [-0.55 * startle, 0, -armDown + (armDown - 0.35) * startle],
      rightUpperArm: [-0.55 * startle, 0, armDown - (armDown - 0.35) * startle],
      leftLowerArm: [0, -1.6 * startle, 0.3 * startle],
      rightLowerArm: [0, 1.6 * startle, -0.3 * startle],
      leftHand: [0, 0, 0.5 * startle],
      rightHand: [0, 0, -0.5 * startle],
      leftUpperLeg: [0.08 * startle, 0, 0],
      rightUpperLeg: [-0.12 * startle, 0, 0],
      rightLowerLeg: [0.2 * startle, 0, 0],
    },
    hipsDrop: jolt,
  };
}

const GESTURES: Record<Exclude<GestureName, "none">, GestureSpec> = {
  wave: { duration: 2.4, look: 1, pose: wave },
  cheer: { duration: 1.6, look: 1, pose: cheer },
  bow: { duration: 2.1, look: 0, pose: bow },
  nod: { duration: 1.1, look: 1, pose: nod },
  jump: { duration: 1.5, look: 0.6, pose: jump },
  spin: { duration: 1.6, look: 0, pose: spin },
  surprise: { duration: 1.6, look: 1, pose: surprise },
};

/** しぐさの決まり。「なにもしない」なら null */
export function gestureSpec(name: GestureName): GestureSpec | null {
  return name === "none" ? null : GESTURES[name];
}

/**
 * t 秒目に、立ち姿へしぐさを重ねる割合。始めと終わりはなめらかに移る。
 * 長さは、しぐさの決まり(GestureSpec)か、VRMA のしぐさの長さ
 */
export function gestureWeight(timing: { duration: number }, t: number) {
  const { duration } = timing;
  return smoothstep(0, BLEND_IN, t) * (1 - smoothstep(duration - BLEND_OUT, duration, t));
}
