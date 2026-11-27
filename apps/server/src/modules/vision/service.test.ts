import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, type Settings, type VisionModelsStatus } from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import { buildZip } from "../../testing/build-zip";
import type { SettingsService } from "../settings";
import { createVisionModelsService } from "./service";

const bytes = (text: string) => new TextEncoder().encode(text);

function fakeSettings(vision: Partial<Settings["vision"]> = {}): SettingsService {
  const current = { ...DEFAULT_SETTINGS, vision: { ...DEFAULT_SETTINGS.vision, ...vision } };
  return {
    current: () => current,
    snapshot: () => ({ values: current, defaults: DEFAULT_SETTINGS, overridden: [] }) as never,
    patch: async () => {
      throw new Error("not used");
    },
    revisions: async () => [],
  };
}

const modelsZip = (omit?: string) =>
  buildZip(
    [
      { name: "buffalo_l/det_10g.onnx", data: bytes("det"), deflate: true },
      { name: "buffalo_l/2d106det.onnx", data: bytes("landmarks"), deflate: true },
      { name: "buffalo_l/w600k_r50.onnx", data: bytes("arcface weights"), deflate: true },
      { name: "buffalo_l/genderage.onnx", data: bytes("unused") },
    ].filter((f) => !f.name.endsWith(omit ?? "-")),
  );

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function setup(options: {
  zip?: Blob;
  status?: number;
  vision?: Partial<Settings["vision"]>;
}) {
  const dir = await mkdtemp(join(tmpdir(), "acs-models-"));
  dirs.push(dir);
  const bus = new EventBus();
  const events: VisionModelsStatus[] = [];
  bus.on("vision.models", ({ status }) => {
    events.push(status);
  });
  const requested: string[] = [];
  const service = createVisionModelsService({
    settings: fakeSettings(options.vision),
    bus,
    dir,
    progressIntervalMs: 0,
    fetch: (async (url: string) => {
      requested.push(url);
      if (options.status) return new Response("nope", { status: options.status });
      const zip = options.zip ?? modelsZip();
      return new Response(zip, { headers: { "content-length": String(zip.size) } });
    }) as typeof fetch,
  });
  return { dir, service, events, requested };
}

describe("vision models", () => {
  test("なければ取得し、必要な 3 つだけを展開する", async () => {
    const { dir, service, events, requested } = await setup({});
    await service.ensure();

    expect(requested).toEqual([DEFAULT_SETTINGS.vision.modelArchiveUrl]);
    expect((await readdir(dir)).sort()).toEqual([
      "2d106det.onnx",
      "det_10g.onnx",
      "w600k_r50.onnx",
    ]);
    expect(await readFile(join(dir, "w600k_r50.onnx"), "utf8")).toBe("arcface weights");
    expect(events.map((e) => e.state)).toContain("downloading");
    expect(events.map((e) => e.state)).toContain("extracting");
    expect(service.status()).toEqual({
      state: "ready",
      files: [
        { name: "det_10g.onnx", bytes: 3 },
        { name: "2d106det.onnx", bytes: 9 },
        { name: "w600k_r50.onnx", bytes: 15 },
      ],
    });

    const file = await service.open("w600k_r50.onnx");
    expect(file?.size).toBe(15);
    expect(await new Response(file?.body).text()).toBe("arcface weights");
    expect(await service.open("../secret")).toBeNull();
    service.stop();
  });

  test("そろっていれば取得しない", async () => {
    const { dir, service, requested } = await setup({});
    for (const name of ["det_10g.onnx", "2d106det.onnx", "w600k_r50.onnx"]) {
      await writeFile(join(dir, name), "x");
    }
    await service.ensure();
    expect(requested).toEqual([]);
    expect(service.status().state).toBe("ready");
  });

  test("取得に失敗したら理由と再試行の時刻を出す", async () => {
    const { service } = await setup({ status: 404 });
    service.start();
    await service.ensure();
    const status = service.status();
    expect(status.state).toBe("error");
    if (status.state === "error") {
      expect(status.message).toContain("404");
      expect(status.retryAt).not.toBeNull();
    }
    service.stop();
  });

  test("zip に必要なモデルがなければ、そう伝える", async () => {
    const { dir, service } = await setup({ zip: modelsZip("w600k_r50.onnx") });
    service.start();
    await service.ensure();
    const status = service.status();
    expect(status.state === "error" && status.message).toContain("w600k_r50.onnx");
    expect(await readdir(dir)).not.toContain(".download.zip");
    expect(await service.open("det_10g.onnx")).toBeNull();
    service.stop();
  });

  test("取得元が空ならエラーにする", async () => {
    const { service, requested } = await setup({ vision: { modelArchiveUrl: " " } });
    service.start();
    await service.ensure();
    expect(requested).toEqual([]);
    const status = service.status();
    expect(status.state === "error" && status.message).toContain("取得元");
    service.stop();
  });
});
