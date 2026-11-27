import { settingsPatchSchema } from "@acs/contracts";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { SettingsService } from "./types";

export function settingsRoutes(settings: SettingsService) {
  return new Hono()
    .get("/", (c) => c.json(settings.snapshot()))
    .patch("/", zValidator("json", settingsPatchSchema), async (c) => {
      const result = await settings.patch(c.req.valid("json"));
      if (!result.ok) return c.json({ errors: result.errors }, 422);
      return c.json(result.snapshot, 200);
    })
    .get(
      "/revisions",
      zValidator(
        "query",
        z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }),
      ),
      async (c) => c.json(await settings.revisions(c.req.valid("query").limit)),
    );
}
