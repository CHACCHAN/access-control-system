import { Hono } from "hono";
import type { UpstreamService } from "./types";

export function upstreamRoutes(upstream: UpstreamService) {
  return (
    new Hono()
      .get("/", (c) => c.json(upstream.status()))
      // 全件同期を今すぐ行う(設定画面の「今すぐ取り込む」)。終わってから応答する
      .post("/sync", async (c) => c.json(await upstream.syncNow()))
      // 上流に断られて止めている送信を、もう一度送る
      .post("/retry", async (c) => c.json(await upstream.retryFailed()))
  );
}
