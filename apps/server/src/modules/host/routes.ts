import { HOST_LOG_SOURCES } from "@acs/contracts";
import { zValidator } from "@hono/zod-validator";
import { type Context, Hono } from "hono";
import { z } from "zod";
import type { HostService } from "./service";
import { HostActionError } from "./types";

/** HostActionError を { error } と HTTP のステータスにする */
async function guard<T>(c: Context, run: () => Promise<T>) {
  try {
    return c.json(await run(), 200);
  } catch (error) {
    if (error instanceof HostActionError) return c.json({ error: error.message }, error.status);
    throw error;
  }
}

export function hostRoutes(host: HostService) {
  return (
    new Hono()
      // 今わかっている状態をすぐ返し、acs-host への確認は後ろで行う(結果は host.status で届く)
      .get("/", (c) => {
        void host.refresh();
        return c.json(host.status(), 200);
      })
      .post("/check", async (c) => c.json(await host.checkReleases(), 200))
      .post("/update", (c) => guard(c, () => host.startUpdate()))
      .post("/reboot", (c) => guard(c, () => host.power("reboot")))
      .post("/poweroff", (c) => guard(c, () => host.power("poweroff")))
      .get(
        "/logs/:source",
        zValidator("param", z.object({ source: z.enum(HOST_LOG_SOURCES) })),
        (c) => guard(c, () => host.logs(c.req.valid("param").source)),
      )
  );
}
