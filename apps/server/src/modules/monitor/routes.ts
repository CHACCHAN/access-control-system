import { Hono } from "hono";
import type { MonitorService } from "./service";

export function monitorRoutes(monitor: MonitorService) {
  return new Hono().get("/", (c) => {
    const sample = monitor.latest();
    if (!sample) return c.json({ error: "まだ状態を取得していません" }, 503);
    return c.json(sample, 200);
  });
}
