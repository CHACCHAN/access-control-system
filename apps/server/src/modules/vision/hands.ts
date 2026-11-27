import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  HAND_MODEL_FILES,
  HAND_MODELS,
  type HandModelName,
  type SettingKey,
  type VisionModelsStatus,
} from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import type { VisionModelsService } from "./types";

interface Deps {
  settings: SettingsService;
  bus: EventBus;
  /** モデルを置くディレクトリ(顔のモデルと同じ MODELS_DIR) */
  dir: string;
  fetch?: typeof fetch;
  now?: () => number;
}

/** モデルごとの取得元の設定項目(vision セクション) */
const URL_FIELDS = {
  [HAND_MODELS.palm]: "palmModelUrl",
  [HAND_MODELS.handpose]: "handposeModelUrl",
} as const satisfies Record<HandModelName, string>;
const URL_KEYS = Object.values(URL_FIELDS).map((field): SettingKey => `vision.${field}`);

const isHandModel = (name: string): name is HandModelName =>
  (HAND_MODEL_FILES as readonly string[]).includes(name);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * 手の形の判定に使うモデル(2 つの ONNX)を用意する。顔のモデルとは別に持ち、
 * こちらが取れなくても顔認識は動くようにする。なければ設定の取得元からファイルごとに取る。
 */
export function createHandModelsService(deps: Deps): VisionModelsService {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  let current: VisionModelsStatus = { state: "checking" };
  let running: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let abort: AbortController | null = null;
  let unsubscribe: (() => void) | null = null;
  let stopped = true;

  const set = (status: VisionModelsStatus) => {
    current = status;
    void deps.bus.emit("vision.handModels", { status });
  };

  const sizeOf = async (name: string) => {
    const info = await stat(join(deps.dir, name)).catch(() => null);
    return info?.isFile() && info.size > 0 ? info.size : null;
  };

  async function fetchModel(name: HandModelName, signal: AbortSignal) {
    const url = deps.settings.current().vision[URL_FIELDS[name]].trim();
    if (!url) throw new Error(`設定の「${name} の取得元」が空です`);
    let response: Response;
    try {
      response = await fetchImpl(url, { redirect: "follow", signal });
    } catch (error) {
      throw new Error(`${name} の取得元に接続できません: ${messageOf(error)}`);
    }
    if (!response.ok || !response.body) {
      throw new Error(`${name} の取得元が ${response.status} を返しました`);
    }
    const total = Number(response.headers.get("content-length")) || null;
    set({ state: "downloading", receivedBytes: 0, totalBytes: total });
    const part = join(deps.dir, `${name}.part`);
    try {
      const written = await Bun.write(part, response);
      if (written === 0 || (total !== null && written !== total)) {
        throw new Error(`${name} の取得が途中で切れました`);
      }
      await rename(part, join(deps.dir, name));
    } finally {
      await rm(part, { force: true }).catch(() => {});
    }
  }

  async function run() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    set({ state: "checking" });
    try {
      await mkdir(deps.dir, { recursive: true });
      for (const name of HAND_MODEL_FILES) {
        if (await sizeOf(name)) continue;
        abort = new AbortController();
        await fetchModel(name, abort.signal);
      }
      const files = [];
      for (const name of HAND_MODEL_FILES) {
        const bytes = await sizeOf(name);
        if (!bytes) throw new Error(`${name} が見つかりません`);
        files.push({ name, bytes });
      }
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
      if (!isHandModel(name) || current.state !== "ready") return null;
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
        const touched = keys.some((key: SettingKey) => URL_KEYS.includes(key));
        if (touched && current.state === "error") void ensure();
      });
      void ensure();
    },
    stop() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      abort?.abort();
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
