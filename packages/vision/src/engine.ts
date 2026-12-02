import * as ort from "onnxruntime-web/wasm";
import { ARCFACE_INPUT_SIZE, arcfaceInput, l2normalize } from "./arcface";
import type { Box, Point } from "./geometry";
import {
  classifyGesture,
  decodeHand,
  decodePalms,
  type GestureRules,
  HAND_INPUT_SIZE,
  type HandGesture,
  handCrop,
  handInput,
  PALM_INPUT_SIZE,
  palmInput,
} from "./hand";
import type { RgbaImage } from "./image";
import {
  alignKpsFrom106,
  decodeLandmarks,
  LANDMARK_INPUT_SIZE,
  landmarkCrop,
  landmarkInput,
} from "./landmarks";
import { decodeDetections, detectorInput, type FaceDetection } from "./scrfd";

export interface EngineModels {
  detector: ArrayBuffer;
  landmarks: ArrayBuffer;
  recognizer: ArrayBuffer;
}

export interface EngineOptions {
  /** 推論に使うスレッド数(SharedArrayBuffer が使えるとき) */
  threads: number;
  /**
   * ort-wasm-simd-threaded の .mjs と .wasm の URL(バンドラーが付けた URL。@acs/vision/ort-files)。
   * バンドラーで推論の Worker に onnxruntime-web を取り込むときは必ず渡す(理由は ort-files.ts)
   */
  wasmPaths?: { mjs: string; wasm: string };
}

const sessionOptions: ort.InferenceSession.SessionOptions = {
  executionProviders: ["wasm"],
  graphOptimizationLevel: "all",
  // det_10g は 640 px の入力を前提に出力の形が書かれていて、ほかの大きさで動かすと毎回警告が出る。
  // 結果は正しいので、エラーだけを出す
  logSeverityLevel: 3,
};

/**
 * 顔の検出・ランドマーク・顔ベクトルを onnxruntime-web(WASM)で動かす。Web Worker の中で使う想定。
 * 同時に 1 つの推論しか走らせないこと(呼び出し側で順番に呼ぶ)。
 */
export class FaceEngine {
  private constructor(
    private readonly detector: ort.InferenceSession,
    private readonly landmarker: ort.InferenceSession,
    private readonly recognizer: ort.InferenceSession,
  ) {}

  static async create(models: EngineModels, options: EngineOptions): Promise<FaceEngine> {
    ort.env.logLevel = "error";
    ort.env.wasm.numThreads = options.threads;
    ort.env.wasm.proxy = false;
    if (options.wasmPaths) ort.env.wasm.wasmPaths = options.wasmPaths;
    // メモリの山を小さくするため、1 つずつ読み込む
    const detector = await ort.InferenceSession.create(
      new Uint8Array(models.detector),
      sessionOptions,
    );
    const landmarker = await ort.InferenceSession.create(
      new Uint8Array(models.landmarks),
      sessionOptions,
    );
    const recognizer = await ort.InferenceSession.create(
      new Uint8Array(models.recognizer),
      sessionOptions,
    );
    return new FaceEngine(detector, landmarker, recognizer);
  }

  private async run(session: ort.InferenceSession, data: Float32Array, size: number) {
    const input = new ort.Tensor("float32", data, [1, 3, size, size]);
    const name = session.inputNames[0] as string;
    const results = await session.run({ [name]: input });
    const outputs = session.outputNames.map((output) => results[output]?.data as Float32Array);
    input.dispose();
    return outputs;
  }

  /** 顔を探す。確からしさの高い順に並ぶ */
  async detect(
    image: RgbaImage,
    options: { inputSize: number; scoreThreshold: number },
  ): Promise<FaceDetection[]> {
    const { tensor, scale } = detectorInput(image, options.inputSize);
    const outputs = await this.run(this.detector, tensor, options.inputSize);
    return decodeDetections(outputs, {
      size: options.inputSize,
      scale,
      scoreThreshold: options.scoreThreshold,
    });
  }

  /** 106 点のランドマーク(元画像の座標)。顔が小さすぎれば null */
  async landmarks(image: RgbaImage, bbox: Box): Promise<Point[] | null> {
    const m = landmarkCrop(bbox);
    if (!m) return null;
    const [pred] = await this.run(this.landmarker, landmarkInput(image, m), LANDMARK_INPUT_SIZE);
    return pred ? decodeLandmarks(pred, m) : null;
  }

  /** 5 点で位置を合わせ、長さ 1 の 512 次元の顔ベクトルを返す */
  async embed(image: RgbaImage, kps: readonly Point[]): Promise<Float32Array> {
    const [raw] = await this.run(this.recognizer, arcfaceInput(image, kps), ARCFACE_INPUT_SIZE);
    if (raw?.length !== 512) {
      throw new Error(`顔ベクトルの次元が想定(512)と違います: ${raw?.length ?? 0}`);
    }
    return l2normalize(raw);
  }

  /** ランドマークで位置合わせの 5 点を作る。うまくいかなければ SCRFD の 5 点を使う */
  async alignmentPoints(image: RgbaImage, face: FaceDetection) {
    const landmarks = await this.landmarks(image, face.bbox);
    return {
      landmarks,
      kps: (landmarks && alignKpsFrom106(landmarks, face.bbox)) ?? face.kps,
    };
  }

  async release() {
    await Promise.all([
      this.detector.release(),
      this.landmarker.release(),
      this.recognizer.release(),
    ]);
  }
}

export interface HandModels {
  palm: ArrayBuffer;
  handpose: ArrayBuffer;
}

export interface HandResult {
  gesture: HandGesture;
  /** 21 点の確からしさ */
  confidence: number;
  /** 手のひらの枠(元画像の座標) */
  bbox: Box;
  /** 21 点(元画像の座標) */
  points: Point[];
}

export interface HandOptions extends GestureRules {
  /** 手のひらとみなす確からしさ */
  palmScore: number;
  /** 21 点を信じる確からしさ */
  handConfidence: number;
}

/**
 * 手の形の判定を onnxruntime-web で動かす。ort の設定(スレッド数など)は FaceEngine.create で済ませておくこと。
 * いちばん確からしい手のひら 1 つだけを見る。
 */
export class HandEngine {
  private constructor(
    private readonly palm: ort.InferenceSession,
    private readonly handpose: ort.InferenceSession,
  ) {}

  static async create(models: HandModels): Promise<HandEngine> {
    const palm = await ort.InferenceSession.create(new Uint8Array(models.palm), sessionOptions);
    const handpose = await ort.InferenceSession.create(
      new Uint8Array(models.handpose),
      sessionOptions,
    );
    return new HandEngine(palm, handpose);
  }

  /** MediaPipe のモデルは NHWC([1, 高さ, 幅, 3])で受け取る */
  private async run(session: ort.InferenceSession, data: Float32Array, size: number) {
    const input = new ort.Tensor("float32", data, [1, size, size, 3]);
    const name = session.inputNames[0] as string;
    const results = await session.run({ [name]: input });
    const outputs = session.outputNames.map((output) => results[output]?.data as Float32Array);
    input.dispose();
    return outputs;
  }

  async detect(image: RgbaImage, options: HandOptions): Promise<HandResult | null> {
    const input = palmInput(image);
    const palmOut = await this.run(this.palm, input.tensor, PALM_INPUT_SIZE);
    // 出力の順番に頼らず、長さで見分ける(枠と 7 点のずれ 2016×18、確からしさ 2016)
    const deltas = palmOut.find((o) => o?.length === 2016 * 18);
    const scores = palmOut.find((o) => o?.length === 2016);
    if (!deltas || !scores) throw new Error("手のひら検出の出力が想定と違います");
    const [best] = decodePalms(deltas, scores, {
      ...input,
      width: image.width,
      height: image.height,
      scoreThreshold: options.palmScore,
    });
    if (!best) return null;
    const m = handCrop(best, image.width, image.height);
    if (!m) return null;
    // 出力は [21 点(63), 確からしさ(1), 左右(1), 実空間の 21 点(63)] の順
    const handOut = await this.run(this.handpose, handInput(image, m), HAND_INPUT_SIZE);
    const landmarks = handOut.find((o) => o?.length === 63);
    const confidence = handOut.find((o) => o?.length === 1)?.[0];
    if (!landmarks || confidence === undefined) throw new Error("手の 21 点の出力が想定と違います");
    if (confidence < options.handConfidence) return null;
    const { points, framePoints } = decodeHand(landmarks, m);
    return {
      gesture: classifyGesture(points, framePoints, options),
      confidence,
      bbox: best.bbox,
      points: framePoints,
    };
  }

  async release() {
    await Promise.all([this.palm.release(), this.handpose.release()]);
  }
}
