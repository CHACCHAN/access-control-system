import type { AttendanceStatus, Settings } from "@acs/contracts";
import type { HandGesture } from "@acs/vision";

type StatusMap = Settings["gesture"]["statusMap"];

/** 在室状態を割り当てられる手の形(設定 gesture.statusMap のキー) */
export type StatusGesture = keyof StatusMap;

/** 状態を割り当てられる手の形。案内やボタンに並べる順でもある */
export const STATUS_GESTURES = [
  "rock",
  "scissors",
  "paper",
  "thumbsUp",
] as const satisfies readonly StatusGesture[];

export function isStatusGesture(gesture: HandGesture | null): gesture is StatusGesture {
  return (STATUS_GESTURES as readonly string[]).includes(gesture ?? "");
}

/** その手の形に割り当てた状態。割り当てがない・状態を割り当てられない形なら null */
export function statusOf(map: StatusMap, gesture: HandGesture | null): AttendanceStatus | null {
  if (!isStatusGesture(gesture)) return null;
  const status = map[gesture];
  return status === "none" ? null : status;
}
