/// <reference lib="webworker" />
import { faceTurn, type RgbaImage } from "@acs/vision";
import { FaceEngine, HandEngine } from "@acs/vision/engine";
import { ortWasmPaths } from "@acs/vision/ort-files";
import type {
  AnalyzedFace,
  AnalyzeOptions,
  AnalyzeResult,
  ModelUrls,
  PrimaryFace,
  WorkerRequest,
  WorkerResponse,
} from "./protocol";

/*
 * 顔認識の推論を UI から切り離して動かす Worker。
 * モデルはサーバーから取り、Cache Storage に置いておく(次からは変わっていなければ取り直さない)。
 */

declare const self: DedicatedWorkerGlobalScope;

const CACHE_NAME = "acs-face-models";

let engine: FaceEngine | null = null;
let hands: HandEngine | null = null;
let canvas: OffscreenCanvas | null = null;
let context: OffscreenCanvasRenderingContext2D | null = null;

const reply = (message: WorkerResponse) => self.postMessage(message);

/** モデルを読む。手元にあれば ETag で確かめ、変わっていなければそれを使う */
async function loadModel(url: string): Promise<ArrayBuffer> {
  const cache = await caches.open(CACHE_NAME).catch(() => null);
  const cached = await cache?.match(url);
  const etag = cached?.headers.get("etag");
  const response = await fetch(url, {
    cache: "no-store",
    headers: etag ? { "If-None-Match": etag } : {},
  });
  if (response.status === 304 && cached) return cached.arrayBuffer();
  if (!response.ok) throw new Error(`モデルを取得できません (${url}: HTTP ${response.status})`);
  const buffer = await response.arrayBuffer();
  await cache
    ?.put(url, new Response(buffer.slice(0), { headers: response.headers }))
    .catch((error: unknown) => console.warn("[vision] モデルを手元に置けませんでした", error));
  return buffer;
}

async function init(models: ModelUrls, threads: number) {
  const [detector, landmarks, recognizer] = await Promise.all([
    loadModel(models.detector),
    loadModel(models.landmarks),
    loadModel(models.recognizer),
  ]);
  // SharedArrayBuffer が使えない(COOP/COEP がない)ときは 1 本で動かす
  const usable = self.crossOriginIsolated ? threads : 1;
  await engine?.release();
  await hands?.release();
  hands = null;
  // スレッド用の Worker が、このファイルではなく onnxruntime-web の .mjs を読むようにする(ort-files.ts)
  engine = await FaceEngine.create(
    { detector, landmarks, recognizer },
    { threads: usable, wasmPaths: ortWasmPaths },
  );
  if (models.hands) {
    try {
      const [palm, handpose] = await Promise.all([
        loadModel(models.hands.palm),
        loadModel(models.hands.handpose),
      ]);
      hands = await HandEngine.create({ palm, handpose });
    } catch (error) {
      // 手が使えなくても顔認識は続ける
      console.warn("[vision] 手のモデルを読み込めませんでした", error);
    }
  }
  return usable;
}

function pixels(frame: ImageBitmap): RgbaImage {
  const { width, height } = frame;
  if (!canvas || canvas.width !== width || canvas.height !== height) {
    canvas = new OffscreenCanvas(width, height);
    context = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!context) throw new Error("画像を読み取れません");
  context.drawImage(frame, 0, 0);
  frame.close();
  return context.getImageData(0, 0, width, height);
}

const area = ({ bbox }: AnalyzedFace) => (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);

async function analyze(frame: ImageBitmap, options: AnalyzeOptions): Promise<AnalyzeResult> {
  if (!engine) throw new Error("顔認識の準備ができていません");
  const started = performance.now();
  const image = pixels(frame);
  const faces: AnalyzedFace[] = await engine.detect(image, {
    inputSize: options.inputSize,
    scoreThreshold: options.scoreThreshold,
  });

  // 大きい顔(カメラに近い人)から順に、設定の数まで詳しく調べる
  const sorted = faces.toSorted((a, b) => area(b) - area(a));
  const detailed: PrimaryFace[] = [];
  for (const [index, face] of sorted.entries()) {
    const widthRatio = (face.bbox[2] - face.bbox[0]) / image.width;
    const near = widthRatio >= options.minFaceWidthRatio;
    // 2 人目からは、顔ベクトルまで求める顔だけを返す
    if (index > 0 && (!near || !options.embed || index >= options.maxFaces)) break;
    let landmarks = null;
    let kps = face.kps;
    let embedding: Float32Array | null = null;
    if (near) {
      const aligned = await engine.alignmentPoints(image, face);
      landmarks = aligned.landmarks;
      kps = aligned.kps;
      if (options.embed) embedding = await engine.embed(image, kps);
    }
    detailed.push({ ...face, kps, widthRatio, turn: faceTurn(kps), landmarks, embedding });
  }
  const [primary = null, ...others] = detailed;
  const hand = options.hands && hands ? await detectHand(image, options.hand) : null;

  return {
    width: image.width,
    height: image.height,
    faces,
    primary,
    others,
    hand,
    ms: performance.now() - started,
  };
}

/** 手の判定に失敗しても(取得元が違う ONNX を返したなど)、顔の結果は返せるようにする */
let handFailureLogged = false;
async function detectHand(image: RgbaImage, options: AnalyzeOptions["hand"]) {
  try {
    return (await hands?.detect(image, options)) ?? null;
  } catch (error) {
    if (!handFailureLogged) console.warn("[vision] 手の形を判定できませんでした", error);
    handFailureLogged = true;
    return null;
  }
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if (data.type === "init") {
      const threads = await init(data.models, data.threads);
      reply({ type: "ready", id: data.id, threads, hands: hands !== null });
    } else {
      const result = await analyze(data.frame, data.options);
      const transfer = [result.primary, ...result.others].flatMap((face) =>
        face?.embedding ? [face.embedding.buffer] : [],
      );
      self.postMessage({ type: "result", id: data.id, result } satisfies WorkerResponse, transfer);
    }
  } catch (error) {
    if (data.type === "analyze") data.frame.close();
    reply({
      type: "error",
      id: data.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
