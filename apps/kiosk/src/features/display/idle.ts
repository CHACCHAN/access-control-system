/**
 * 人がいないときに画面を暗くする・消す(疑似消灯)ための計算。React に依存しない。
 * 「人がいない時間」は、最後に人がいた(顔が映った・画面に触れた)ときから数える。
 */

/** 画面の状態。on: ふつう、dim: 暗くしている、off: 黒で覆っている(疑似消灯) */
export type ScreenState = "on" | "dim" | "off";

/** 設定の display のうち、ここで使うもの */
export interface IdleSettings {
  dimEnabled: boolean;
  dimAfterSeconds: number;
  screenOffEnabled: boolean;
  screenOffMinutes: number;
}

const dimMs = (s: IdleSettings) => (s.dimEnabled ? s.dimAfterSeconds * 1000 : null);
const offMs = (s: IdleSettings) => (s.screenOffEnabled ? s.screenOffMinutes * 60_000 : null);

/** 人がいない時間(ミリ秒)が idleMs のときの画面の状態 */
export function screenStateAt(idleMs: number, settings: IdleSettings): ScreenState {
  const off = offMs(settings);
  if (off !== null && idleMs >= off) return "off";
  const dim = dimMs(settings);
  if (dim !== null && idleMs >= dim) return "dim";
  return "on";
}

/** 次に画面の状態が変わるまでの時間(ミリ秒)。人が来ないかぎりもう変わらなければ null */
export function nextChangeIn(idleMs: number, settings: IdleSettings): number | null {
  const marks = [dimMs(settings), offMs(settings)].filter(
    (mark): mark is number => mark !== null && mark > idleMs,
  );
  return marks.length > 0 ? Math.min(...marks) - idleMs : null;
}

/**
 * 解析の結果から、カメラの前に人がいるとみなすか。
 * いちばん大きい顔が、画面の横幅に対して wakeFaceRatio 以上の幅で映っているか、手が見えていればいる
 */
export function isSomeoneThere(
  face: { widthRatio: number } | null,
  handSeen: boolean,
  wakeFaceRatio: number,
): boolean {
  return handSeen || (face !== null && face.widthRatio >= wakeFaceRatio);
}
