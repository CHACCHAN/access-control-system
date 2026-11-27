import { createMiddleware } from "hono/factory";

/**
 * 画面を cross-origin isolated にするヘッダー。WASM のマルチスレッド推論は SharedArrayBuffer を使うので、
 * これがないと推論が 1 スレッドに落ちる(docs/vision/inference.md)。
 *
 * COEP は require-corp ではなく credentialless にする。require-corp だと、
 * Cross-Origin-Resource-Policy を付けていない別のオリジンの画像(上流 API のメンバーの写真 iconUrl など)が
 * 読めなくなる。credentialless なら、Cookie などを付けずに取りに行くことで読めるようになる。
 *
 * 開発時は Vite(apps/kiosk/vite.config.ts)が同じヘッダーを付ける。変えるときは両方をそろえること。
 */
export const CROSS_ORIGIN_ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
} as const;

/** すべての応答に CROSS_ORIGIN_ISOLATION_HEADERS を付ける */
export const crossOriginIsolation = () =>
  createMiddleware(async (c, next) => {
    await next();
    // WebSocket へ切り替えた応答は Bun が捨てるので、付けても意味がない
    if (c.req.header("upgrade")?.toLowerCase() === "websocket") return;
    for (const [name, value] of Object.entries(CROSS_ORIGIN_ISOLATION_HEADERS)) {
      c.header(name, value);
    }
  });
