import { statusChangeSchema } from "@acs/contracts";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import type { AttendanceService } from "./types";

export function attendanceRoutes(attendance: AttendanceService) {
  return new Hono().post(
    "/:memberId",
    zValidator("param", z.object({ memberId: z.uuid() })),
    zValidator("json", statusChangeSchema),
    async (c) => {
      const result = await attendance.change(c.req.valid("param").memberId, c.req.valid("json"));
      return result ? c.json(result, 200) : c.json({ error: "その人は見つかりません" }, 404);
    },
  );
}
