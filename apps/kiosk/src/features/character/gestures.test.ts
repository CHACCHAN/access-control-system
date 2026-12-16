import { describe, expect, test } from "bun:test";
import { type GestureName, gestureSpec, gestureWeight } from "./gestures";

const NAMES: GestureName[] = ["wave", "cheer", "bow", "nod", "jump", "spin", "surprise"];

describe("しぐさ", () => {
  test("「なにもしない」には決まりがない", () => {
    expect(gestureSpec("none")).toBeNull();
  });

  test("長さだけを渡しても(VRMA のしぐさ)、その長さでなめらかに始まって終わる", () => {
    expect(gestureWeight({ duration: 5 }, 0)).toBe(0);
    expect(gestureWeight({ duration: 5 }, 2.5)).toBe(1);
    expect(gestureWeight({ duration: 5 }, 4.9)).toBeGreaterThan(0);
    expect(gestureWeight({ duration: 5 }, 5)).toBe(0);
  });

  for (const name of NAMES) {
    test(`${name}: 立ち姿からなめらかに始まって終わり、骨の角度はいつも有限`, () => {
      const spec = gestureSpec(name);
      if (!spec) throw new Error("決まりがありません");
      expect(gestureWeight(spec, 0)).toBe(0);
      expect(gestureWeight(spec, spec.duration)).toBe(0);
      expect(gestureWeight(spec, spec.duration / 2)).toBeGreaterThan(0.9);
      for (let t = 0; t <= spec.duration; t += 0.05) {
        const pose = spec.pose(t, 1.2);
        expect(Number.isFinite(pose.hipsDrop)).toBe(true);
        for (const angles of Object.values(pose.bones)) {
          for (const a of angles) expect(Number.isFinite(a)).toBe(true);
        }
      }
    });
  }

  test("跳ねると宙に浮き(腰が立ち姿より上がる)、終わりには床へ戻る", () => {
    const spec = gestureSpec("jump");
    if (!spec) throw new Error("決まりがありません");
    const peak = Math.max(
      ...Array.from({ length: 30 }, (_, i) => spec.pose(i * 0.05, 1.2).hipsDrop),
    );
    expect(peak).toBeGreaterThan(0.2);
    expect(spec.pose(spec.duration, 1.2).hipsDrop).toBeCloseTo(0, 2);
  });

  test("回り終えたら向きは元に戻り、立ち姿へ戻るときに逆回りしない", () => {
    const spec = gestureSpec("spin");
    if (!spec) throw new Error("決まりがありません");
    const yaw = (t: number) => spec.pose(t, 1.2).bones.hips?.[1] ?? 0;
    expect(Math.abs(yaw(spec.duration - 0.4))).toBeLessThan(1e-6);
    expect(Math.abs(yaw(0.7))).toBeGreaterThan(1);
  });
});
