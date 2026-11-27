import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  FACE_MODEL_FILES,
  type FaceModelName,
  type SettingKey,
  type VisionModelsStatus,
} from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import { baseName, openZipEntry, readZipEntries } from "../../lib/zip";
import type { SettingsService } from "../settings";
import type { VisionModelsService } from "./types";

/** 取得中のアーカイブを置くファイル名。展開できたら消す */
const ARCHIVE_NAME = ".download.zip";

interface Deps {
  settings: SettingsService;
  bus: EventBus;
  /** モデルを置くディレクトリ(env の MODELS_DIR) */
  dir: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** 取得の進み具合を知らせる間隔 */
  progressIntervalMs?: number;
}

const isModelName = (name: string): name is FaceModelName =>
  (FACE_MODEL_FILES as readonly string[]).includes(name);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * 顔認識のモデル(InsightFace buffalo_l のうち 3 つ)を用意する。
 * 非商用ライセンスなのでイメージには含めず、なければ設定の取得元から zip を取り、必要なものだけを展開する
 * (docs/vision/inference.md)。
 */
export function createVisionModelsService(deps: Deps): VisionModelsService {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const progressIntervalMs = deps.progressIntervalMs ?? 500;

  let current: VisionModelsStatus = { state: "checking" };
  let running: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let abort: AbortController | null = null;
  let unsubscribe: (() => void) | null = null;
  let stopped = true;

  const set = (status: VisionModelsStatus) => {
    current = status;
    void deps.bus.emit("vision.models", { status });
  };

  const clearRetry = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  };

  /** 3 つともそろっていれば、その大きさを返す */
  async function inspect() {
    const files: { name: FaceModelName; bytes: number }[] = [];
    for (const name of FACE_MODEL_FILES) {
      const info = await stat(join(deps.dir, name)).catch(() => null);
      if (!info?.isFile() || info.size === 0) return null;
      files.push({ name, bytes: info.size });
    }
    return files;
  }

  async function download(url: string, path: string, signal: AbortSignal) {
    let response: Response;
    try {
      response = await fetchImpl(url, { redirect: "follow", signal });
    } catch (error) {
      throw new Error(`取得元に接続できません: ${messageOf(error)}`);
    }
    if (!response.ok || !response.body) {
      throw new Error(`取得元が ${response.status} を返しました`);
    }
    const total = Number(response.headers.get("content-length")) || null;
    let received = 0;
    let lastReport = 0;
    set({ state: "downloading", receivedBytes: 0, totalBytes: total });
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        const t = now();
        if (t - lastReport >= progressIntervalMs) {
          lastReport = t;
          set({ state: "downloading", receivedBytes: received, totalBytes: total });
        }
        controller.enqueue(chunk);
      },
    });
    await Bun.write(path, new Response(response.body.pipeThrough(counter)));
    if (total !== null && received !== total) {
      throw new Error("取得が途中で切れました");
    }
  }

  async function extract(path: string) {
    const archive = Bun.file(path);
    const entries = await readZipEntries(archive);
    for (const name of FACE_MODEL_FILES) {
      const entry = entries.find((e) => baseName(e.name) === name);
      if (!entry) throw new Error(`取得した zip に ${name} が入っていません`);
      const part = join(deps.dir, `${name}.part`);
      await Bun.write(part, new Response(await openZipEntry(archive, entry)));
      const written = (await stat(part)).size;
      if (written !== entry.size) {
        await rm(part, { force: true });
        throw new Error(`${name} を展開できませんでした(大きさが合いません)`);
      }
      await rename(part, join(deps.dir, name));
    }
  }

  async function run() {
    clearRetry();
    set({ state: "checking" });
    const archivePath = join(deps.dir, ARCHIVE_NAME);
    try {
      const ready = await inspect();
      if (ready) {
        set({ state: "ready", files: ready });
        return;
      }
      const url = deps.settings.current().vision.modelArchiveUrl.trim();
      if (!url) throw new Error("設定の「モデルの取得元」が空です");
      await mkdir(deps.dir, { recursive: true });
      abort = new AbortController();
      await download(url, archivePath, abort.signal);
      set({ state: "extracting" });
      await extract(archivePath);
      const files = await inspect();
      if (!files) throw new Error("展開したモデルが見つかりません");
      set({ state: "ready", files });
    } catch (error) {
      if (stopped) return;
      const seconds = deps.settings.current().vision.downloadRetrySeconds;
      set({
        state: "error",
        message: messageOf(error),
        retryAt: new Date(now() + seconds * 1000).toISOString(),
      });
      retryTimer = setTimeout(() => void ensure(), seconds * 1000);
    } finally {
      abort = null;
      await rm(archivePath, { force: true }).catch(() => {});
    }
  }

  function ensure(): Promise<void> {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    status: () => current,
    async open(name) {
      if (!isModelName(name) || current.state !== "ready") return null;
      const path = join(deps.dir, name);
      const info = await stat(path).catch(() => null);
      if (!info?.isFile()) return null;
      return {
        body: Bun.file(path).stream(),
        size: info.size,
        etag: `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`,
      };
    },
    ensure,
    start() {
      stopped = false;
      unsubscribe = deps.bus.on("settings.changed", ({ keys }) => {
        // 取得元を直したら、失敗して待っている再試行を待たずにやり直す
        const touched = keys.some((key: SettingKey) => key === "vision.modelArchiveUrl");
        if (touched && current.state === "error") void ensure();
      });
      void ensure();
    },
    stop() {
      stopped = true;
      clearRetry();
      abort?.abort();
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
