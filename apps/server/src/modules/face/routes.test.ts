import { describe, expect, test } from "bun:test";
import { FACE_VECTOR_LENGTH } from "@acs/contracts";
import { faceRoutes } from "./routes";
import type { FaceService } from "./types";

const MEMBER_ID = "00000000-0000-4000-8000-000000000001";

/** register だけを持つ偽の service。呼ばれた回数を数える */
function fakeFace() {
  let registered = 0;
  const service = {
    register: async (_memberId: string, input: { vectors: number[][] }) => {
      registered += 1;
      return { count: input.vectors.length };
    },
  } as unknown as FaceService;
  return { service, registered: () => registered };
}

const put = (vectors: number[][]) =>
  new Request(`http://kiosk/${MEMBER_ID}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vectors }),
  });

describe("PUT /api/faces/:memberId", () => {
  test("すべて 0 のベクトルは 500 ではなく 400 で断り、保存しない", async () => {
    const face = fakeFace();
    const res = await faceRoutes(face.service).request(
      put([new Array(FACE_VECTOR_LENGTH).fill(0)]),
    );
    expect(res.status).toBe(400);
    expect(face.registered()).toBe(0);
  });

  test("ふつうのベクトルは受け付ける", async () => {
    const face = fakeFace();
    const res = await faceRoutes(face.service).request(
      put([new Array(FACE_VECTOR_LENGTH).fill(0.01)]),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 1 });
  });
});
