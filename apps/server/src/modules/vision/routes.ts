import { Hono } from "hono";
import type { VisionModelsService } from "./types";

export function visionRoutes(vision: VisionModelsService, hands: VisionModelsService) {
  return new Hono()
    .get("/models", (c) => c.json(vision.status()))
    .get("/hand-models", (c) => c.json(hands.status()))
    .get("/models/:name", async (c) => {
      const name = c.req.param("name");
      const file = (await vision.open(name)) ?? (await hands.open(name));
      if (!file) return c.json({ error: "モデルがまだ用意できていません" }, 404);
      if (c.req.header("if-none-match") === file.etag) {
        await file.body.cancel();
        return c.body(null, 304);
      }
      return c.body(file.body, 200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(file.size),
        ETag: file.etag,
        "Cache-Control": "no-cache",
      });
    });
}
