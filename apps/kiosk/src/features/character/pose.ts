import type { VRMHumanBoneName } from "@pixiv/three-vrm";

/**
 * コードで作る体の動き(VRMA のファイルがないときに使う)。
 * VRM の正規化した骨(T ポーズで回転がすべて 0、体の前が +Z、体の左が +X)に対する
 * オイラー角(ラジアン、XYZ の順。腕は先に Z で下ろしてから X で前後に振る)を返す。
 *
 * - 立っているとき: 呼吸、重心の小さな移動、頭のゆらぎ
 * - 歩くとき: 脚を振り、膝を曲げ、腕を脚と逆に振り、腰を上下させる
 */

export type Euler3 = readonly [x: number, y: number, z: number];
export type PoseBones = Partial<Record<VRMHumanBoneName, Euler3>>;

export interface Pose {
  bones: PoseBones;
  /** 腰の高さのずれ(脚の長さに対する割合。下がると負) */
  hipsDrop: number;
}

export interface PoseInput {
  /** 経過時間(秒)。呼吸などのゆらぎに使う */
  time: number;
  /** 足の運びの位相(ラジアン。1 周で 2 歩) */
  phase: number;
  /** 歩く勢い。0 で立ち姿、1 で歩く姿 */
  walk: number;
  /** 腕を下ろす角度(ラジアン。T ポーズから) */
  armDown: number;
}

/** 脚を前後に振る大きさ(ラジアン)。1 周で進む距離(stridePerCycle)もこれで決まる */
export const LEG_SWING = 0.42;

/** 足の運び 1 周(2 歩)で進む距離。脚の長さに対する割合 */
export const STRIDE_PER_CYCLE = 4 * Math.sin(LEG_SWING);

const ARM_SWING = 0.32;

export function computePose({ time: t, phase: p, walk: w, armDown }: PoseInput): Pose {
  const breath = Math.sin(t * 1.55);
  const sway = Math.sin(t * 0.47);
  const s = Math.sin(p);
  const c = Math.cos(p);

  // 脚: 左脚は sin が正のとき前へ出る。膝は脚を前へ振っている途中でいちばん曲がる
  const leftHip = -LEG_SWING * s * w;
  const rightHip = LEG_SWING * s * w;
  const leftKnee = w * (0.06 + 0.75 * Math.max(0, c) ** 1.5);
  const rightKnee = w * (0.06 + 0.75 * Math.max(0, -c) ** 1.5);
  // 足の裏をなるべく水平に保つ
  const leftFoot = -(leftHip + leftKnee) * 0.75;
  const rightFoot = -(rightHip + rightKnee) * 0.75;

  // 腕: 脚と逆に振る。前に振るときほど肘を曲げる
  const armBreath = 0.02 * breath * (1 - w);
  const leftArmSwing = ARM_SWING * s * w;
  const rightArmSwing = -ARM_SWING * s * w;
  const leftElbow = -(0.22 + 0.25 * Math.max(0, -leftArmSwing / ARM_SWING) * w);
  const rightElbow = 0.22 + 0.25 * Math.max(0, -rightArmSwing / ARM_SWING) * w;

  return {
    bones: {
      hips: [0, -0.08 * s * w, 0.015 * sway * (1 - w)],
      spine: [0.02 * breath * (1 - w) + 0.05 * w, 0.04 * s * w, -0.01 * sway * (1 - w)],
      chest: [0.015 * Math.sin(t * 1.55 + 0.6), 0.06 * s * w, 0],
      neck: [0, 0, 0],
      head: [
        0.02 * Math.sin(t * 0.41) * (1 - w) - 0.03 * w,
        0.05 * Math.sin(t * 0.27) * (1 - w) - 0.08 * s * w,
        0,
      ],
      leftUpperLeg: [leftHip, 0, 0],
      rightUpperLeg: [rightHip, 0, 0],
      leftLowerLeg: [leftKnee, 0, 0],
      rightLowerLeg: [rightKnee, 0, 0],
      leftFoot: [leftFoot, 0, 0],
      rightFoot: [rightFoot, 0, 0],
      leftUpperArm: [leftArmSwing - 0.06, 0, -(armDown + armBreath)],
      rightUpperArm: [rightArmSwing - 0.06, 0, armDown + armBreath],
      leftLowerArm: [0, leftElbow, 0],
      rightLowerArm: [0, rightElbow, 0],
    },
    // 両脚が開いたとき(sin が ±1)にいちばん下がる
    hipsDrop: -0.035 * s * s * w,
  };
}

/**
 * 掴まれてばたつく姿。time は経過時間(秒。速さの設定をかけたもの)。
 * 腕は頭の上まで振り回し、脚は交互に蹴り、首は横に振って、体をよじる。
 * 動きがそろって見えないよう、部位ごとにずらした速さで動かす
 */
export function flailPose(time: number, armDown: number): Pose {
  const w = Math.PI * 2 * 3.2;
  const t = time;
  const wave = (rate: number, offset = 0) => Math.sin(t * w * rate + offset);
  // 腕を下ろした角度から、肩より上まで振り上げる
  const armLift = (v: number) => -armDown * 0.35 + 0.95 * v;
  const kickLeft = wave(0.83);
  const kickRight = wave(0.83, Math.PI * 0.9);
  return {
    bones: {
      hips: [0.05 * wave(0.61, 1), 0.12 * wave(0.47), 0.08 * wave(0.71, 2)],
      spine: [0.1 * wave(0.57, 0.4), 0.16 * wave(0.43, 1.3), 0.08 * wave(0.67)],
      chest: [0.06 * wave(0.77, 2.1), 0.1 * wave(0.53, 0.2), 0.06 * wave(0.89, 1)],
      neck: [0, 0.12 * wave(0.97, 0.5), 0],
      head: [0.12 + 0.08 * wave(0.73, 1.7), 0.3 * wave(0.97), 0.1 * wave(0.63, 2.4)],
      leftUpperLeg: [-0.25 - 0.55 * kickLeft, 0.1 * wave(0.4), 0.12 + 0.08 * wave(0.5)],
      rightUpperLeg: [-0.25 - 0.55 * kickRight, -0.1 * wave(0.4, 1), -0.12 - 0.08 * wave(0.5, 1)],
      leftLowerLeg: [0.55 + 0.45 * Math.max(0, wave(0.83, 1.2)), 0, 0],
      rightLowerLeg: [0.55 + 0.45 * Math.max(0, wave(0.83, Math.PI * 0.9 + 1.2)), 0, 0],
      leftFoot: [0.25 * wave(1.1, 0.3), 0, 0],
      rightFoot: [0.25 * wave(1.1, 2.1), 0, 0],
      leftUpperArm: [0.45 * wave(1.27, 0.8), 0.2 * wave(0.9), armLift(wave(1, 0))],
      rightUpperArm: [0.45 * wave(1.21, 2.3), -0.2 * wave(0.9, 1), -armLift(wave(1, 2.2))],
      leftLowerArm: [0, -(0.35 + 0.55 * (0.5 + 0.5 * wave(1.6, 0.4))), 0],
      rightLowerArm: [0, 0.35 + 0.55 * (0.5 + 0.5 * wave(1.6, 2.9)), 0],
    },
    hipsDrop: 0,
  };
}

/**
 * 着地の衝撃を膝で受ける姿。amount が 1 で深くしゃがむ。
 * 太ももを前へ、すねを後ろへ曲げ、足の裏を床に付けたまま、腰を落として前かがみになる
 */
export function crouchPose(amount: number, armDown: number): Pose {
  const hip = -1.0 * amount;
  const knee = 1.9 * amount;
  return {
    bones: {
      spine: [0.45 * amount, 0, 0],
      chest: [0.1 * amount, 0, 0],
      head: [-0.35 * amount, 0, 0],
      leftUpperLeg: [hip, 0, 0.06 * amount],
      rightUpperLeg: [hip, 0, -0.06 * amount],
      leftLowerLeg: [knee, 0, 0],
      rightLowerLeg: [knee, 0, 0],
      leftFoot: [-(hip + knee), 0, 0],
      rightFoot: [-(hip + knee), 0, 0],
      // 腕を少し広げて、釣り合いをとる
      leftUpperArm: [-0.35 * amount, 0, -armDown * (1 - 0.45 * amount)],
      rightUpperArm: [-0.35 * amount, 0, armDown * (1 - 0.45 * amount)],
      leftLowerArm: [0, -0.3 * amount, 0],
      rightLowerArm: [0, 0.3 * amount, 0],
    },
    // 太ももとすねが同じ長さとして、膝を曲げたぶん腰が下がる
    hipsDrop: 0.5 * (Math.cos(hip) + Math.cos(hip + knee)) - 1,
  };
}

/** 2 つの姿を混ぜる。weight が 0 で a、1 で b。片方にしかない骨は、もう片方を 0 とみなす */
export function mixPose(a: Pose, b: Pose, weight: number): Pose {
  if (weight <= 0) return a;
  if (weight >= 1) return b;
  const bones: PoseBones = {};
  const zero: Euler3 = [0, 0, 0];
  const names = new Set([...Object.keys(a.bones), ...Object.keys(b.bones)]) as Set<keyof PoseBones>;
  for (const name of names) {
    const p = a.bones[name] ?? zero;
    const q = b.bones[name] ?? zero;
    bones[name] = [
      p[0] + (q[0] - p[0]) * weight,
      p[1] + (q[1] - p[1]) * weight,
      p[2] + (q[2] - p[2]) * weight,
    ];
  }
  return { bones, hipsDrop: a.hipsDrop + (b.hipsDrop - a.hipsDrop) * weight };
}

/** 立ち姿 base に、しぐさ overlay を重ねる。overlay にない骨は base のまま */
export function overlayPose(base: Pose, overlay: Pose, weight: number): Pose {
  if (weight <= 0) return base;
  const bones: PoseBones = { ...base.bones };
  const zero: Euler3 = [0, 0, 0];
  for (const name of Object.keys(overlay.bones) as (keyof PoseBones)[]) {
    const p = base.bones[name] ?? zero;
    const q = overlay.bones[name] ?? zero;
    bones[name] = [
      p[0] + (q[0] - p[0]) * weight,
      p[1] + (q[1] - p[1]) * weight,
      p[2] + (q[2] - p[2]) * weight,
    ];
  }
  return { bones, hipsDrop: base.hipsDrop + (overlay.hipsDrop - base.hipsDrop) * weight };
}
