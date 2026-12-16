import { describe, expect, test } from "bun:test";
import { VRMHumanoid } from "@pixiv/three-vrm";
import { Euler, Object3D, Quaternion } from "three";
import { applyClip, bindClip, createVrmaLoader, parseVrma } from "./motion";
import {
  FIXTURE_RAISE,
  FIXTURE_STEP,
  FIXTURE_SWING,
  fixtureSwingAt,
  makeTestVrma,
} from "./vrmaFixture";

/** 腰・右の上腕・右の前腕だけの VRM の骨組み(T ポーズ) */
function makeHumanoid() {
  const root = new Object3D();
  const hips = new Object3D();
  hips.position.set(0, 0.9, 0);
  const upper = new Object3D();
  upper.position.set(-0.2, 0.4, 0);
  const lower = new Object3D();
  lower.position.set(-0.25, 0, 0);
  root.add(hips);
  hips.add(upper);
  upper.add(lower);
  root.updateMatrixWorld(true);
  const humanoid = new VRMHumanoid({
    hips: { node: hips },
    rightUpperArm: { node: upper },
    rightLowerArm: { node: lower },
  } as ConstructorParameters<typeof VRMHumanoid>[0]);
  return humanoid;
}

const zAngle = (q: Quaternion) => new Euler().setFromQuaternion(q).z;

describe("VRMA のしぐさ", () => {
  test("ファイルを読み、骨ごとの動きと長さが取れる", async () => {
    const animation = await parseVrma(createVrmaLoader(), makeTestVrma());
    expect(animation.duration).toBeCloseTo(FIXTURE_STEP * 12);
    expect([...animation.humanoidTracks.rotation.keys()].sort()).toEqual([
      "rightLowerArm",
      "rightUpperArm",
    ]);
  });

  test("VRM の骨に合わせ、時刻の向きをそのまま重ねられる", async () => {
    const animation = await parseVrma(createVrmaLoader(), makeTestVrma());
    const humanoid = makeHumanoid();
    const clip = bindClip(animation, humanoid, "1");
    expect(clip.duration).toBeCloseTo(3);
    expect(clip.hips).toBeNull();

    applyClip(clip, humanoid, FIXTURE_STEP * 3, 1);
    const upper = humanoid.getNormalizedBoneNode("rightUpperArm");
    const lower = humanoid.getNormalizedBoneNode("rightLowerArm");
    if (!upper || !lower) throw new Error("骨がありません");
    expect(zAngle(upper.quaternion)).toBeCloseTo(FIXTURE_RAISE, 4);
    expect(zAngle(lower.quaternion)).toBeCloseTo(fixtureSwingAt(3), 4);
  });

  test("割合が半分なら、いまの姿との間の向きになる。長さを過ぎたら最後の向き", async () => {
    const animation = await parseVrma(createVrmaLoader(), makeTestVrma());
    const humanoid = makeHumanoid();
    const clip = bindClip(animation, humanoid, "1");
    const lower = humanoid.getNormalizedBoneNode("rightLowerArm");
    if (!lower) throw new Error("骨がありません");

    lower.quaternion.identity();
    applyClip(clip, humanoid, 0, 0.5);
    expect(zAngle(lower.quaternion)).toBeCloseTo(FIXTURE_SWING / 2, 4);

    lower.quaternion.identity();
    applyClip(clip, humanoid, 99, 1);
    expect(zAngle(lower.quaternion)).toBeCloseTo(fixtureSwingAt(12), 4);

    // 割合 0 なら触らない
    lower.quaternion.identity();
    applyClip(clip, humanoid, 1, 0);
    expect(lower.quaternion.equals(new Quaternion())).toBe(true);
  });

  test("VRM 0.x は後ろ向きに作られているので、向きを反対にする", async () => {
    const animation = await parseVrma(createVrmaLoader(), makeTestVrma());
    const humanoid = makeHumanoid();
    const clip = bindClip(animation, humanoid, "0");
    applyClip(clip, humanoid, 0, 1);
    const upper = humanoid.getNormalizedBoneNode("rightUpperArm");
    if (!upper) throw new Error("骨がありません");
    // Z のまわりの回転は、後ろから見ると逆回り
    expect(zAngle(upper.quaternion)).toBeCloseTo(-FIXTURE_RAISE, 4);
  });
});
