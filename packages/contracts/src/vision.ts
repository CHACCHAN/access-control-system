/**
 * 顔認識に使うモデル。前処理と後処理はこの 3 つに合わせて書いているので、ファイル名だけを
 * 差し替えることはできない(docs/vision/inference.md)。取得元のアーカイブは設定で変えられる。
 */
export const FACE_MODELS = {
  /** SCRFD。顔の位置と 5 点のキーポイント */
  detector: "det_10g.onnx",
  /** 106 点のランドマーク。照合前の位置合わせに使う */
  landmarks: "2d106det.onnx",
  /** ArcFace。512 次元の顔ベクトル。上流にある顔ベクトルもこれで作られている */
  recognizer: "w600k_r50.onnx",
} as const;

export type FaceModelName = (typeof FACE_MODELS)[keyof typeof FACE_MODELS];

export const FACE_MODEL_FILES: readonly FaceModelName[] = Object.values(FACE_MODELS);

/**
 * 手の形の判定に使うモデル(OpenCV Zoo が ONNX にした MediaPipe、Apache 2.0)。
 * ファイルごとに取得元を設定で変えられる。
 */
export const HAND_MODELS = {
  /** 手のひらの枠と 7 点 */
  palm: "palm_detection_mediapipe_2023feb.onnx",
  /** 指の 21 点 */
  handpose: "handpose_estimation_mediapipe_2023feb.onnx",
} as const;

export type HandModelName = (typeof HAND_MODELS)[keyof typeof HAND_MODELS];

export const HAND_MODEL_FILES: readonly HandModelName[] = Object.values(HAND_MODELS);

/** サーバーが持っているモデルの状態(顔と手で別々に持つ) */
export type VisionModelsStatus =
  | { state: "checking" }
  | { state: "ready"; files: { name: string; bytes: number }[] }
  | { state: "downloading"; receivedBytes: number; totalBytes: number | null }
  | { state: "extracting" }
  | { state: "error"; message: string; retryAt: string | null };
