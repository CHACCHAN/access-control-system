import { describe, expect, test } from "bun:test";
import { climbPose, planVisit, type Spots, sitFeetY, sitPose, watchPose } from "./visit";

const body = { hipHeight: 0.2, floorY: -0.47, height: 0.4 };
const walk = { minX: -0.8, maxX: 0.8 };
const spots: Spots<string> = {
  watch: { minX: -0.85, maxX: -0.05 },
  ledges: [
    { minX: 0.1, maxX: 0.85, y: 0.19, key: "present" },
    // 低すぎて、腰かけても足が床からほとんど離れない
    { minX: 0.1, maxX: 0.85, y: -0.22, key: "low" },
  ],
};

/** 決まった順に値を返す乱数 */
const sequence = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
};

describe("寄り道の行き先", () => {
  test("眺めるときは、カメラの映像の範囲のうち歩ける所で、端に寄りすぎない所へ行く", () => {
    const plan = planVisit(spots, walk, { watch: true, climb: false }, body, sequence(0, 0));
    expect(plan?.kind).toBe("watch");
    // 重なる範囲は -0.8〜-0.05。端から 2 割内側
    expect(plan?.x).toBeCloseTo(-0.8 + 0.75 * 0.2, 6);
  });

  test("登るときは、腰かけて足が床から十分に離れる線だけを選ぶ", () => {
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const plan = planVisit(spots, walk, { watch: false, climb: true }, body, sequence(r, 0.5));
      expect(plan?.kind).toBe("climb");
      if (plan?.kind === "climb") expect(plan.ledge.key).toBe("present");
    }
  });

  test("行ける所がなければ寄り道しない", () => {
    const narrow = { minX: 0.86, maxX: 0.9 };
    expect(planVisit(spots, narrow, { watch: true, climb: true }, body, Math.random)).toBeNull();
    expect(planVisit(spots, walk, { watch: false, climb: false }, body, Math.random)).toBeNull();
    expect(
      planVisit({ watch: null, ledges: [] }, walk, { watch: true, climb: true }, body, Math.random),
    ).toBeNull();
  });

  test("線に腰かけると、腰が線の上に乗る", () => {
    expect(sitFeetY(0.19, body)).toBeCloseTo(-0.01, 6);
  });
});

describe("寄り道の姿", () => {
  test("骨の角度はいつも有限", () => {
    for (let t = 0; t < 20; t += 0.37) {
      for (const pose of [watchPose(t, 1.2), climbPose(t * 0.1, 1.2), sitPose(t, 1.2)]) {
        for (const angles of Object.values(pose.bones)) {
          for (const a of angles) expect(Number.isFinite(a)).toBe(true);
        }
      }
    }
  });

  test("よじ登るときは、片手を上げた側と反対の脚を上げ、交互に入れ替える", () => {
    const a = climbPose(0.07, 1.2);
    const b = climbPose(0.21, 1.2);
    // 左手が上がっているとき、右脚が上がっている(太ももを前へ出すのは X が負)
    expect(a.bones.leftUpperArm?.[2] ?? 0).toBeGreaterThan(1);
    expect(a.bones.rightUpperLeg?.[0] ?? 0).toBeLessThan(-0.8);
    expect(b.bones.rightUpperArm?.[2] ?? 0).toBeLessThan(-1);
    expect(b.bones.leftUpperLeg?.[0] ?? 0).toBeLessThan(-0.8);
  });
});
