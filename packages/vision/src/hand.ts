import { type Affine, applyAffine, type Box, invertAffine, nms, type Point } from "./geometry";
import { type RgbaImage, warpToNhwc } from "./image";

/**
 * 手の形の判定(OpenCV Zoo の MediaPipe 変換モデル)。旧実装(Rust の gesture.rs)の移植。
 * 1. palm_detection_mediapipe_2023feb: 手のひらの枠と 7 点
 * 2. handpose_estimation_mediapipe_2023feb: 指の 21 点
 * 3. 指が伸びているかで、グー・チョキ・パー・親指の上下に分ける
 * 前処理と後処理は OpenCV Zoo の mp_palmdet.py / mp_handpose.py に合わせている。
 */

export const PALM_INPUT_SIZE = 192;
export const HAND_INPUT_SIZE = 224;
/** 重なった手のひらの候補を間引く IoU */
const PALM_NMS_THRESHOLD = 0.3;
/** mp_handpose.py の切り出し: 手のひらの枠を 4 倍に広げて回し、指先側へずらして 3 倍で切り直す */
const PALM_BOX_PRE_ENLARGE = 4;
const PALM_BOX_SHIFT_Y = -0.4;
const PALM_BOX_ENLARGE = 3;

export type HandGesture = "rock" | "scissors" | "paper" | "thumbsUp" | "thumbsDown" | "unknown";

export interface PalmDetection {
  bbox: Box;
  score: number;
  /** 7 点。0 が手首、2 が中指の付け根 */
  kps: Point[];
}

/** SSD のアンカーの中心(0〜1)。stride 8 の 24×24 に 2 個ずつ、stride 16 の 12×12 に 6 個ずつ */
export function palmAnchors(): Point[] {
  const anchors: Point[] = [];
  for (const [stride, perCell] of [
    [8, 2],
    [16, 6],
  ] as const) {
    const grid = PALM_INPUT_SIZE / stride;
    for (let row = 0; row < grid; row++) {
      for (let col = 0; col < grid; col++) {
        const point: Point = [
          ((col + 0.5) * stride) / PALM_INPUT_SIZE,
          ((row + 0.5) * stride) / PALM_INPUT_SIZE,
        ];
        for (let i = 0; i < perCell; i++) anchors.push(point);
      }
    }
  }
  return anchors;
}

const ANCHORS = palmAnchors();

export interface PalmInput {
  tensor: Float32Array;
  scale: number;
  padLeft: number;
  padTop: number;
}

/** 縦横比を保って 192 px に縮め、余白を上下(左右)均等に黒で埋める。0〜1 の NHWC */
export function palmInput(image: RgbaImage): PalmInput {
  const scale = Math.min(PALM_INPUT_SIZE / image.width, PALM_INPUT_SIZE / image.height);
  const newWidth = Math.max(1, Math.floor(image.width * scale));
  const newHeight = Math.max(1, Math.floor(image.height * scale));
  const padLeft = Math.floor((PALM_INPUT_SIZE - newWidth) / 2);
  const padTop = Math.floor((PALM_INPUT_SIZE - newHeight) / 2);
  const m: Affine = [
    [scale, 0, padLeft],
    [0, scale, padTop],
  ];
  const tensor = warpToNhwc(image, m, PALM_INPUT_SIZE, PALM_INPUT_SIZE, (v) => v / 255);
  return { tensor, scale, padLeft, padTop };
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** 手のひら検出の出力(枠と 7 点のずれ 2016×18、確からしさ 2016)を元画像の座標にする */
export function decodePalms(
  deltas: Float32Array,
  scores: Float32Array,
  input: PalmInput & { width: number; height: number; scoreThreshold: number },
): PalmDetection[] {
  const scale = Math.max(input.width, input.height);
  const biasX = Math.floor(input.padLeft / input.scale);
  const biasY = Math.floor(input.padTop / input.scale);
  const size = PALM_INPUT_SIZE;
  const candidates: PalmDetection[] = [];
  for (let i = 0; i < ANCHORS.length; i++) {
    const score = sigmoid(scores[i] as number);
    if (!(score >= input.scoreThreshold)) continue;
    const [ax, ay] = ANCHORS[i] as Point;
    const d = (k: number) => (deltas[i * 18 + k] as number) / size;
    const cx = d(0) + ax;
    const cy = d(1) + ay;
    const w = d(2);
    const h = d(3);
    const bbox: Box = [
      (cx - w / 2) * scale - biasX,
      (cy - h / 2) * scale - biasY,
      (cx + w / 2) * scale - biasX,
      (cy + h / 2) * scale - biasY,
    ];
    const kps: Point[] = [];
    for (let k = 0; k < 7; k++) {
      kps.push([(d(4 + k * 2) + ax) * scale - biasX, (d(5 + k * 2) + ay) * scale - biasY]);
    }
    candidates.push({ bbox, score, kps });
  }
  return nms(candidates, PALM_NMS_THRESHOLD);
}

/** cv2.getRotationMatrix2D と同じ(角度は反時計回りが正) */
function rotationMatrix([cx, cy]: Point, degrees: number): Affine {
  const radians = (degrees * Math.PI) / 180;
  const a = Math.cos(radians);
  const b = Math.sin(radians);
  return [
    [a, b, (1 - a) * cx - b * cy],
    [-b, a, b * cx + (1 - a) * cy],
  ];
}

/**
 * mp_handpose.py の _cropAndPadFromPalm。枠を上下にずらして広げ、画像の内側に切り詰め、
 * 正方形(diagonal なら対角線の長さ)にする。返すのは切り詰めた枠、切り出しの左上、一辺の長さ
 */
function cropAndPad(
  bbox: Box,
  shiftY: number,
  enlarge: number,
  diagonal: boolean,
  width: number,
  height: number,
) {
  const w = bbox[2] - bbox[0];
  const h = bbox[3] - bbox[1];
  if (!(w > 0 && h > 0) || !bbox.every(Number.isFinite)) return null;
  const cx = (bbox[0] + bbox[2]) / 2;
  const cy = (bbox[1] + bbox[3]) / 2 + shiftY * h;
  const clamp = (v: number, max: number) => Math.min(Math.max(Math.trunc(v), 0), max);
  const x1 = clamp(cx - (w * enlarge) / 2, width);
  const y1 = clamp(cy - (h * enlarge) / 2, height);
  const x2 = clamp(cx + (w * enlarge) / 2, width);
  const y2 = clamp(cy + (h * enlarge) / 2, height);
  if (x2 <= x1 || y2 <= y1) return null;
  const cropW = x2 - x1;
  const cropH = y2 - y1;
  const side = Math.max(
    diagonal ? Math.floor(Math.hypot(cropW, cropH)) : Math.max(cropW, cropH),
    cropW,
    cropH,
  );
  const padLeft = Math.floor((side - cropW) / 2);
  const padTop = Math.floor((side - cropH) / 2);
  return { box: [x1, y1, x2, y2] as Box, bias: [x1 - padLeft, y1 - padTop] as Point, side };
}

/**
 * 手のひらから、指の 21 点を推定する 224 px の入力への変換(元画像 → 入力)。
 * 旧実装は切り出し・回転・切り出し・縮小を順に画像へかけていたが、ここではまとめて 1 つの変換にする。
 */
export function handCrop(palm: PalmDetection, width: number, height: number): Affine | null {
  if (palm.kps.length < 3 || !palm.kps.flat().every(Number.isFinite)) return null;
  const first = cropAndPad(palm.bbox, 0, PALM_BOX_PRE_ENLARGE, true, width, height);
  if (!first) return null;
  const [bx, by] = first.bias;
  const kps = palm.kps.map(([x, y]): Point => [x - bx, y - by]);
  const [wrist, , middle] = kps as [Point, Point, Point];
  // 手首 → 中指の付け根が真上を向くように回す
  let radians = Math.PI / 2 - Math.atan2(-(middle[1] - wrist[1]), middle[0] - wrist[0]);
  radians -= 2 * Math.PI * Math.floor((radians + Math.PI) / (2 * Math.PI));
  const center: Point = [
    (first.box[0] + first.box[2]) / 2 - bx,
    (first.box[1] + first.box[3]) / 2 - by,
  ];
  const rot = rotationMatrix(center, (radians * 180) / Math.PI);
  const turned = kps.map((p) => applyAffine(rot, p));
  const xs = turned.map((p) => p[0]);
  const ys = turned.map((p) => p[1]);
  const box: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const second = cropAndPad(box, PALM_BOX_SHIFT_Y, PALM_BOX_ENLARGE, false, first.side, first.side);
  if (!second) return null;
  const s = HAND_INPUT_SIZE / second.side;
  const [cx, cy] = second.bias;
  // 入力 = s · (rot · (p − bias1) − bias2)
  const [[a, b, c], [d, e, f]] = rot;
  return [
    [s * a, s * b, s * (c - a * bx - b * by - cx)],
    [s * d, s * e, s * (f - d * bx - e * by - cy)],
  ];
}

export const handInput = (image: RgbaImage, m: Affine) =>
  warpToNhwc(image, m, HAND_INPUT_SIZE, HAND_INPUT_SIZE, (v) => v / 255);

/** 21 点(入力の座標)と、それを元画像に戻した座標 */
export function decodeHand(landmarks: Float32Array, m: Affine) {
  const inv = invertAffine(m);
  const points: Point[] = [];
  for (let i = 0; i < 21; i++) {
    points.push([landmarks[i * 3] as number, landmarks[i * 3 + 1] as number]);
  }
  return { points, framePoints: points.map((p) => applyAffine(inv, p)) };
}

export interface GestureRules {
  /** 指先が付け根側の関節よりこの倍率以上、手首から遠ければ「伸びている」 */
  fingerRatio: number;
  /** 親指の先が手首から、手の大きさのこの割合以上 上下に離れていたら親指の上下とみなす */
  thumbMargin: number;
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * 21 点から手の形を決める。形は回転をそろえた入力の座標(points)で、
 * 親指の上下は実際の向きが分かる元画像の座標(framePoints、y は下向き)で見る。
 */
export function classifyGesture(
  points: readonly Point[],
  framePoints: readonly Point[],
  rules: GestureRules,
): HandGesture {
  const at = (i: number) => points[i] as Point;
  const wrist = at(0);
  // 人差し指〜小指: (PIP, 指先)
  const extended = [
    [6, 8],
    [10, 12],
    [14, 16],
    [18, 20],
  ].map(
    ([pip, tip]) =>
      distance(at(tip as number), wrist) > distance(at(pip as number), wrist) * rules.fingerRatio,
  );
  // 親指は折ると先が小指の付け根(17)に近づく
  const pinkyBase = at(17);
  const thumb = distance(at(4), pinkyBase) > distance(at(2), pinkyBase) * rules.fingerRatio;
  const count = extended.filter(Boolean).length;

  if (count === 0 && !thumb) return "rock";
  if (count === 4 && thumb) return "paper";
  if (extended[0] && extended[1] && !extended[2] && !extended[3] && !thumb) return "scissors";
  if (count === 0 && thumb && framePoints.length >= 21) {
    const f = (i: number) => framePoints[i] as Point;
    const size = Math.max(distance(f(0), f(9)), 1e-3);
    const dy = f(4)[1] - f(0)[1];
    if (dy < -size * rules.thumbMargin) return "thumbsUp";
    if (dy > size * rules.thumbMargin) return "thumbsDown";
  }
  return "unknown";
}
