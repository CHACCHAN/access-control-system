import { lineClickSchema, lineSpeakSchema, lineTrySchema } from "@acs/contracts";
import { zValidator } from "@hono/zod-validator";
import { type Context, Hono } from "hono";
import { TtsUnavailableError } from "../tts/types";
import type { LinesService } from "./service";
import { LinesError } from "./types";

/** LinesError と TtsUnavailableError を { error } と HTTP のステータスにする */
function failure(c: Context, error: unknown) {
  if (error instanceof LinesError) return c.json({ error: error.message }, error.status);
  if (error instanceof TtsUnavailableError) return c.json({ error: error.message }, 503);
  throw error;
}

export function linesRoutes(lines: LinesService) {
  return (
    new Hono()
      .get("/", (c) => c.json(lines.status(), 200))
      // 音声(WAV)を返す。X-Line-Source は作り置きを使ったか(generated)、「読み上げ」の文か(template)
      .post("/speak", zValidator("json", lineSpeakSchema), async (c) => {
        const { memberId, status } = c.req.valid("json");
        try {
          const result = await lines.speak(memberId, status);
          if (!result) return c.body(null, 204);
          return c.body(result.wav, 200, {
            "Content-Type": "audio/wav",
            "Cache-Control": "no-store",
            "X-Line-Source": result.source,
          });
        } catch (error) {
          return failure(c, error);
        }
      })
      // キャラクタを押したときのひとこと(WAV)。読むものがなければ 204
      .post("/click", zValidator("json", lineClickSchema), async (c) => {
        try {
          const result = await lines.click(c.req.valid("json").model);
          if (!result) return c.body(null, 204);
          return c.body(result.wav, 200, {
            "Content-Type": "audio/wav",
            "Cache-Control": "no-store",
            "X-Line-Source": result.source,
          });
        } catch (error) {
          return failure(c, error);
        }
      })
      // キオスクに人がいる(顔が映った・画面に触れた)
      .post("/activity", (c) => {
        lines.activity();
        return c.body(null, 204);
      })
      .post("/try", zValidator("json", lineTrySchema), async (c) => {
        try {
          return c.json(await lines.try(c.req.valid("json")), 200);
        } catch (error) {
          return failure(c, error);
        }
      })
      .get("/topics", (c) => c.json(lines.topics.status(), 200))
      .post("/topics/refresh", async (c) => c.json(await lines.topics.refresh(), 200))
  );
}
