/**
 * ブラウザ内の顔認識(onnxruntime-web / Web Worker)。
 * SCRFD(det_10g)→ 106 点ランドマーク(2d106det)→ ArcFace(w600k_r50)。
 * 前処理は旧実装(Rust)と insightface に合わせている。詳細は docs/face-auth/face-recognition.md と docs/vision/inference.md。
 *
 * onnxruntime-web を読み込むのは engine だけ。照合などの軽い関数は、ここから取り出しても
 * WASM を読み込まない。
 */
export { ARCFACE_DST, ARCFACE_INPUT_SIZE, arcfaceInput, l2normalize } from "./arcface";
export * from "./geometry";
export {
  classifyGesture,
  decodeHand,
  decodePalms,
  type GestureRules,
  HAND_INPUT_SIZE,
  type HandGesture,
  handCrop,
  handInput,
  PALM_INPUT_SIZE,
  type PalmDetection,
  palmAnchors,
  palmInput,
} from "./hand";
export { type RgbaImage, warpToNhwc, warpToTensor } from "./image";
export { alignKpsFrom106, decodeLandmarks, landmarkCrop } from "./landmarks";
export {
  dot,
  faceTurn,
  type GalleryEntry,
  type MatchResult,
  matchFace,
  type PickResult,
  pickMatch,
} from "./match";
export { decodeDetections, detectorInput, type FaceDetection } from "./scrfd";
