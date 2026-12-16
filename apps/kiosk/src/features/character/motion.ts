import type { VRMHumanBoneName, VRMHumanoid } from "@pixiv/three-vrm";
import {
  createVRMAnimationHumanoidTracks,
  type VRMAnimation,
  VRMAnimationLoaderPlugin,
} from "@pixiv/three-vrm-animation";
import { type Interpolant, type KeyframeTrack, Quaternion, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

/*
 * VRMA ファイルのしぐさ。コードで作ったしぐさ(gestures.ts)の代わりに使う。
 *
 * VRMA の骨の向きは、three-vrm-animation が VRM の「正規化した骨」(すべての骨の向きの基準を
 * そろえた骨)の向きへ直す。役者(actor.ts)もコードで作った姿を正規化した骨に書くので、
 * 同じ骨へ、しぐさの割合だけ重ねればよい。
 */

/** VRMA のしぐさを、ある VRM の骨に合わせたもの */
export interface GestureClip {
  /** 長さ(秒) */
  duration: number;
  /** 骨ごとの向き(四元数)を、時刻から求めるもの */
  rotations: { bone: VRMHumanBoneName; at: Interpolant }[];
  /** 腰の位置(VRM の腰の高さに合わせて縮めてある)。なければ null */
  hips: Interpolant | null;
}

export function createVrmaLoader() {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  return loader;
}

function firstAnimation(userData: Record<string, unknown>): VRMAnimation {
  const animation = (userData.vrmAnimations as VRMAnimation[] | undefined)?.[0];
  if (!animation) throw new Error("VRMA ではありません(VRMC_vrm_animation がない)");
  return animation;
}

/** URL の VRMA ファイルを読む。ファイルに入っている最初のアニメーションを使う */
export async function loadVrma(loader: GLTFLoader, url: string): Promise<VRMAnimation> {
  const gltf = await loader.loadAsync(url);
  return firstAnimation(gltf.userData);
}

/** VRMA の中身(バイナリか、glTF の JSON の文字列)を読む */
export async function parseVrma(
  loader: GLTFLoader,
  data: ArrayBuffer | string,
): Promise<VRMAnimation> {
  const gltf = await loader.parseAsync(data, "");
  return firstAnimation(gltf.userData);
}

/**
 * 時刻から値を求めるもの。トラックの補間の仕方(線形・段・曲線)に合わせて作る
 * (three.js は setInterpolation で createInterpolant を付けるが、型には出ていない)
 */
function interpolantOf(track: KeyframeTrack): Interpolant {
  return (track as KeyframeTrack & { createInterpolant(): Interpolant }).createInterpolant();
}

/** VRMA のしぐさを、VRM の骨に合わせる。metaVersion は VRM の版("0" は後ろ向きに作られている) */
export function bindClip(
  animation: VRMAnimation,
  humanoid: VRMHumanoid,
  metaVersion: "0" | "1",
): GestureClip {
  const tracks = createVRMAnimationHumanoidTracks(animation, humanoid, metaVersion);
  const hips = tracks.translation.get("hips");
  return {
    duration: Math.max(0.01, animation.duration),
    rotations: [...tracks.rotation.entries()].map(([bone, track]) => ({
      bone,
      at: interpolantOf(track),
    })),
    hips: hips ? interpolantOf(hips) : null,
  };
}

const quat = new Quaternion();
const vec = new Vector3();

/**
 * t 秒目のしぐさを、いまの姿(正規化した骨に書いたもの)へ weight の割合で重ねる。
 * しぐさに入っていない骨は、いまの姿のまま
 */
export function applyClip(clip: GestureClip, humanoid: VRMHumanoid, t: number, weight: number) {
  if (weight <= 0) return;
  const time = Math.min(clip.duration, Math.max(0, t));
  for (const { bone, at } of clip.rotations) {
    const node = humanoid.getNormalizedBoneNode(bone);
    if (!node) continue;
    node.quaternion.slerp(quat.fromArray(at.evaluate(time)), weight);
  }
  if (clip.hips) {
    const hips = humanoid.getNormalizedBoneNode("hips");
    hips?.position.lerp(vec.fromArray(clip.hips.evaluate(time)), weight);
  }
}
