import { ttsSpeakSchema } from "@acs/contracts";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { type TtsService, TtsUnavailableError } from "./types";

const unavailable = (error: unknown) => {
  if (error instanceof TtsUnavailableError) return { error: error.message };
  throw error;
};

export function ttsRoutes(tts: TtsService) {
  return new Hono()
    .get("/speakers", async (c) => {
      try {
        return c.json(await tts.speakers(), 200);
      } catch (error) {
        return c.json(unavailable(error), 503);
      }
    })
    .post("/speak", zValidator("json", ttsSpeakSchema), async (c) => {
      const { text, voice } = c.req.valid("json");
      try {
        const wav = await tts.synthesize(text, voice);
        return c.body(wav, 200, { "Content-Type": "audio/wav", "Cache-Control": "no-store" });
      } catch (error) {
        return c.json(unavailable(error), 503);
      }
    });
}
