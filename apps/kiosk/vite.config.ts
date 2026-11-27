import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// WASM のマルチスレッド推論には SharedArrayBuffer が必要なので、COOP/COEP を付けて配信する。
// 本番では Hono 側で同じヘッダーを付ける。
const crossOriginIsolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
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
});
