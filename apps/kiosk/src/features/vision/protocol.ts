import type { Box, Point } from "@acs/vision";
import type { HandOptions, HandResult } from "@acs/vision/engine";

/** 画面とモデルを動かす Worker の間でやり取りするメッセージ */

export interface AnalyzeOptions {
  /** 顔検出の入力の大きさ(px) */
  inputSize: number;
  scoreThreshold: number;
  /** 画面の横幅に対してこれ以上の大きさの顔だけ、ランドマークと顔ベクトルを求める */
  minFaceWidthRatio: number;
  /** 顔ベクトルを求めるか(照合も登録もしないときは検出だけにして軽くする) */
  embed: boolean;
  /** 顔ベクトルを求める顔の数(大きい順)。2 以上なら primary 以外は others に入る */
  maxFaces: number;
  /** 手の形も判定するか(手のモデルを読み込めているときだけ) */
  hands: boolean;
  hand: HandOptions;
}

export interface AnalyzedFace {
  bbox: Box;
  score: number;
  kps: Point[];
}

/** いちばん大きく映っている顔(カメラにいちばん近い人)の詳しい結果 */
export interface PrimaryFace extends AnalyzedFace {
  /** 映像の横幅に対する顔の幅 */
  widthRatio: number;
  /** 正面からのずれ(0 が正面) */
  turn: number;
  /** 106 点のランドマーク。顔が小さければ null */
  landmarks: Point[] | null;
  /** 長さ 1 の顔ベクトル。求めなかったときは null */
  embedding: Float32Array | null;
}

export interface AnalyzeResult {
  /** 映像の大きさ */
  width: number;
  height: number;
  faces: AnalyzedFace[];
  primary: PrimaryFace | null;
  /** primary の次に大きい顔のうち、顔ベクトルまで求めたもの(大きい順) */
  others: PrimaryFace[];
  /** いちばん確からしい手。判定しなかった・見つからなかったときは null */
  hand: HandResult | null;
  /** 推論にかかった時間(ミリ秒) */
  ms: number;
}

export interface ModelUrls {
  detector: string;
  landmarks: string;
  recognizer: string;
  /** 手のモデル。サーバーにまだなければ省く */
  hands?: { palm: string; handpose: string };
}

export type WorkerRequest =
  | { type: "init"; id: number; models: ModelUrls; threads: number }
  | { type: "analyze"; id: number; frame: ImageBitmap; options: AnalyzeOptions };

export type WorkerResponse =
  | { type: "ready"; id: number; threads: number; hands: boolean }
  | { type: "result"; id: number; result: AnalyzeResult }
  | { type: "error"; id: number; message: string };
