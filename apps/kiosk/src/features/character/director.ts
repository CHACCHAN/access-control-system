import { type GestureName, gestureSpec } from "./gestures";

/**
 * キャラクタの反応の段取り。描画から切り離した純粋な関数。
 *
 * - 本人確認の画面が出たら(attention)、立ち止まってこちらを向き、決めたしぐさをする。
 *   画面を閉じるまで歩き出さない
 * - 状態が変わったら、その状態のしぐさをする(演じている途中のしぐさは打ち切る)。終われば歩き出す
 * - しぐさは、立ち止まってこちらを向けてから(ready)始める。掴まれたら取りやめる
 */

export interface Director {
  /** 本人確認の画面を出している */
  attention: boolean;
  /** 演じているしぐさと、始めてからの秒数(速さの倍率をかけた秒数) */
  playing: { name: GestureName; elapsed: number } | null;
  /** 立ち止まってこちらを向いたら演じるしぐさ */
  queued: GestureName | null;
}

export type DirectorEvent =
  | { type: "attention"; on: boolean; gesture: GestureName }
  | { type: "gesture"; name: GestureName }
  | { type: "grabbed" };

export const IDLE_DIRECTOR: Director = { attention: false, playing: null, queued: null };

export function direct(director: Director, event: DirectorEvent): Director {
  switch (event.type) {
    case "attention":
      if (event.on === director.attention) return director;
      if (!event.on) return { ...director, attention: false };
      return {
        attention: true,
        playing: null,
        queued: gestureSpec(event.gesture) ? event.gesture : null,
      };
    case "gesture":
      // 「なにもしない」なら、いま演じているものもそのまま
      if (!gestureSpec(event.name)) return director;
      return { ...director, playing: null, queued: event.name };
    case "grabbed":
      return { ...director, playing: null, queued: null };
  }
}

/** しぐさの長さ(秒)。VRMA のファイルがあれば、舞台がその長さを渡す */
export type GestureDuration = (name: GestureName) => number | null;

const specDuration: GestureDuration = (name) => gestureSpec(name)?.duration ?? null;

/**
 * dt 秒進める(速さの倍率をかけた秒数)。ready は、立ち止まってこちらを向けたか
 * (掴まれている・飛んでいる間は false)。durationOf はしぐさの長さ
 */
export function stepDirector(
  director: Director,
  dt: number,
  ready: boolean,
  durationOf: GestureDuration = specDuration,
): Director {
  let { playing, queued } = director;
  if (queued && ready) {
    playing = { name: queued, elapsed: 0 };
    queued = null;
  } else if (playing) {
    const duration = durationOf(playing.name);
    const elapsed = playing.elapsed + dt;
    playing = duration !== null && elapsed < duration ? { ...playing, elapsed } : null;
  }
  if (playing === director.playing && queued === director.queued) return director;
  return { ...director, playing, queued };
}

/** 立ち止まっていなければならないか(歩き出さない) */
export function holdsStill(director: Director) {
  return director.attention || director.playing !== null || director.queued !== null;
}
