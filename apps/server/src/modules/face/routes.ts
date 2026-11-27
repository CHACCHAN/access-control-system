import { faceRegisterSchema } from "@acs/contracts";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { FaceService } from "./types";

export function faceRoutes(face: FaceService) {
  return (
    new Hono()
      .get("/", async (c) => c.json(await face.gallery()))
      .put(
        "/:memberId",
        zValidator("param", z.object({ memberId: z.uuid() })),
        zValidator("json", faceRegisterSchema),
        async (c) => {
          const result = await face.register(c.req.valid("param").memberId, c.req.valid("json"));
          return result ? c.json(result, 200) : c.json({ error: "その人は見つかりません" }, 404);
        },
      )
      // キオスクで登録した顔だけを消す(上流から届いた顔は残す)
      .delete("/:memberId", zValidator("param", z.object({ memberId: z.uuid() })), async (c) => {
        const result = await face.removeLocal(c.req.valid("param").memberId);
        return result ? c.json(result, 200) : c.json({ error: "その人は見つかりません" }, 404);
      })
  );
}
