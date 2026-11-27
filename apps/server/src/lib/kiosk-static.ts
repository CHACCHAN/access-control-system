import { type Context, Hono } from "hono";
import { serveStatic } from "hono/bun";

/**
 * キオスクの画面のパス(apps/kiosk/src/app/App.tsx のルーティングと同じ)。
 * 直接開いたり再読み込みしたりしたときも index.html を返し、どの画面を出すかは React Router に任せる
 */
export const KIOSK_ROUTES = ["/kiosk", "/register", "/settings"] as const;

/** index.html は古いものを使い続けないよう毎回確かめさせる(更新したとき新しい画面に替わるように) */
const noCache = (_path: string, c: Context) => {
  c.header("Cache-Control", "no-cache");
};

/**
 * ビルドしたキオスクの画面(`vite build` の出力)を配信する。本番で app が画面も配信するときに使う。
 * `/api` のルートより後ろにつなぐこと(ファイルが見つからなければ次へ回すので、ほかのルートを隠さない)。
 * Bun の serveStatic を使うので、app.ts(キオスクが型を読む)からは import しない。
 */
export function kioskStatic(root: string) {
  const app = new Hono();
  for (const path of KIOSK_ROUTES) {
    app.get(path, serveStatic({ root, path: "index.html", onFound: noCache }));
  }
  // / はディレクトリなので index.html を返す(画面側で /kiosk へ移る)
  app.get("/", serveStatic({ root, path: "index.html", onFound: noCache }));
  // ビルドしたファイル(/assets/...、/photos/... など)はそのまま返す
  app.use("*", serveStatic({ root }));
  return app;
}
