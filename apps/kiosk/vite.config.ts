import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// WASM のマルチスレッド推論には SharedArrayBuffer が必要なので、COOP/COEP を付けて配信する。
// COEP は credentialless にする(require-corp だと、上流 API のメンバーの写真など別のオリジンの画像が読めない)。
// 本番では app(apps/server/src/lib/cross-origin-isolation.ts)が同じヘッダーを付ける。変えるときは両方をそろえる。
const crossOriginIsolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    headers: crossOriginIsolation,
    proxy: {
      "/api": { target: process.env.API_PROXY_TARGET ?? "http://localhost:3000", ws: true },
    },
  },
  preview: { headers: crossOriginIsolation },
  // onnxruntime-web は自分の場所(import.meta.url)から .wasm とスレッド用の Worker を読むので、
  // 事前バンドルせずにそのまま配信する
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  worker: { format: "es" },
});
