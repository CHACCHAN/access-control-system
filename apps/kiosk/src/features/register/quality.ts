import type { Settings } from "@acs/contracts";
import type { AnalyzeResult } from "../vision/protocol";

/** 撮れる状態かどうか。ok 以外は、撮れない理由 */
export type Look = "noFace" | "many" | "tooSmall" | "turn" | "ok";

/**
 * いちばん大きい顔が撮れる状態かどうか。
 * 照合の最小サイズに registration.bystanderRatio を掛けた大きさ以上の顔は「映っている人」として数え、
 * 2 人以上なら撮らない(後ろの人の顔を取り違えて撮らないため)
 */
export function judgeLook(
  result: AnalyzeResult,
  settings: Pick<Settings, "recognition" | "registration">,
): Look {
  const face = result.primary;
  if (!face) return "noFace";
  const minRatio = settings.recognition.minFaceWidthRatio;
  const bystander = minRatio * settings.registration.bystanderRatio;
  const people = result.faces.filter((f) => (f.bbox[2] - f.bbox[0]) / result.width >= bystander);
  if (people.length > 1) return "many";
  if (face.widthRatio < minRatio) return "tooSmall";
  if (face.turn > settings.registration.maxTurn) return "turn";
  return "ok";
}

export function lookText(look: Look, text: Settings["registerText"]): string {
  switch (look) {
    case "noFace":
      return text.lookNoFace;
    case "many":
      return text.lookMany;
    case "tooSmall":
      return text.lookTooSmall;
    case "turn":
      return text.lookTurn;
    case "ok":
      return text.lookOk;
  }
}
