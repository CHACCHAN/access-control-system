import { describe, expect, test } from "bun:test";
import { FACE_VECTOR_LENGTH, faceRegisterSchema, faceVectorSchema } from "./members";

const vector = (fill: number) => new Array<number>(FACE_VECTOR_LENGTH).fill(fill);

describe("faceVectorSchema", () => {
  test("512 個の有限な数値で、長さが 0 でないベクトルを通す", () => {
    expect(faceVectorSchema.safeParse(vector(0.01)).success).toBe(true);
    const oneHot = vector(0);
    oneHot[7] = 1;
    expect(faceVectorSchema.safeParse(oneHot).success).toBe(true);
  });

  test("すべて 0(長さを 1 にそろえられない)ベクトルは通さない", () => {
    const result = faceVectorSchema.safeParse(vector(0));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("すべて 0 の顔ベクトルは登録できません");
    expect(faceRegisterSchema.safeParse({ vectors: [vector(0.01), vector(0)] }).success).toBe(
      false,
    );
  });

  test("数がちがう・有限でない値は通さない", () => {
    expect(faceVectorSchema.safeParse(vector(0.01).slice(1)).success).toBe(false);
    const withNaN = vector(0.01);
    withNaN[0] = Number.NaN;
    expect(faceVectorSchema.safeParse(withNaN).success).toBe(false);
  });
});
