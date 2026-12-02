import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { CROSS_ORIGIN_ISOLATION_HEADERS, crossOriginIsolation } from "./cross-origin-isolation";
import { KIOSK_ROUTES, kioskStatic } from "./kiosk-static";

let dist: string;

beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), "acs-kiosk-dist-"));
  await mkdir(join(dist, "assets"));
  await writeFile(join(dist, "index.html"), "<!doctype html><title>ACS</title>");
  await writeFile(join(dist, "assets", "main.js"), "console.log('kiosk')");
  await writeFile(join(dist, "assets", "ort.wasm"), new Uint8Array([0, 97, 115, 109]));
  await writeFile(join(dist, "assets", "ort.mjs"), "export default 1");
});

afterAll(async () => {
  await rm(dist, { recursive: true, force: true });
});

/** index.ts と同じつなぎ方。API を先に、画面を後ろにつなぐ */
function server() {
  const api = new Hono().basePath("/api").get("/health", (c) => c.json({ status: "ok" }));
  return new Hono().use(crossOriginIsolation()).route("/", api).route("/", kioskStatic(dist));
}

const expectIsolated = (res: Response) => {
  for (const [name, value] of Object.entries(CROSS_ORIGIN_ISOLATION_HEADERS)) {
    expect(res.headers.get(name)).toBe(value);
  }
};

describe("kioskStatic と COOP/COEP", () => {
  test("画面のパスは index.html を返す", async () => {
    for (const path of ["/", ...KIOSK_ROUTES]) {
      const res = await server().request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toStartWith("text/html");
      expect(res.headers.get("Cache-Control")).toBe("no-cache");
      expect(await res.text()).toContain("<title>ACS</title>");
      expectIsolated(res);
    }
  });

  test("ビルドしたファイルはそのまま返す(WASM と .mjs の型も付ける)", async () => {
    const js = await server().request("/assets/main.js");
    expect(js.status).toBe(200);
    expect(await js.text()).toBe("console.log('kiosk')");
    expectIsolated(js);

    const wasm = await server().request("/assets/ort.wasm");
    expect(wasm.headers.get("Content-Type")).toBe("application/wasm");

    // 推論のスレッド用の Worker は onnxruntime-web の .mjs を読む。JavaScript の型でないと Worker を作れない
    const mjs = await server().request("/assets/ort.mjs");
    expect(mjs.headers.get("Content-Type")).toStartWith("text/javascript");
    expectIsolated(mjs);
  });

  test("API は画面より先に答え、API の応答にも同じヘッダーを付ける", async () => {
    const res = await server().request("/api/health");
    expect(await res.json()).toEqual({ status: "ok" });
    expectIsolated(res);
  });

  test("知らないパスと、dist の外を指すパスは 404", async () => {
    expect((await server().request("/nope.js")).status).toBe(404);
    expect((await server().request("/api/nope")).status).toBe(404);
    expect((await server().request("/assets/../../etc/passwd")).status).toBe(404);
    expect((await server().request("/%2e%2e/%2e%2e/etc/passwd")).status).toBe(404);
  });

  test("WebSocket へ切り替える要求にはヘッダーを付けない", async () => {
    const app = new Hono().use(crossOriginIsolation()).get("/ws", (c) => c.body(null));
    const res = await app.request("/ws", { headers: { Upgrade: "websocket" } });
    expect(res.headers.get("Cross-Origin-Embedder-Policy")).toBeNull();
  });
});
