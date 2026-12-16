import type { AttendanceStatus } from "./attendance";
import type { Settings } from "./settings";
import type { TtsVoice } from "./tts";

/**
 * キャラクタのモデルを、切り替えのルールから選ぶ。キオスク(画面に出すモデル)とサーバー
 * (セリフを読む声)で同じものを使い、同じ時刻なら同じモデルを選ぶ。
 * 複数のモデルの交代は時計から決める(覚えておく状態を持たない)ので、両方が食い違わない。
 */

type CharacterSettings = Settings["character"];
export type CharacterModelEntry = CharacterSettings["models"][number];
export type CharacterRule = CharacterSettings["rules"][number];

/** いまの場面。歩き回っている・本人確認の画面を出している・その状態を選んだ直後 */
export type CharacterScene = "idle" | "confirm" | AttendanceStatus;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** その土地の時刻での、1970-01-01 からのミリ秒(交代の区切りを土地の時計に合わせるため) */
const localTime = (at: Date) => at.getTime() - at.getTimezoneOffset() * MINUTE;

/** "HH:MM" を 0 時からの分に */
const minutesOf = (clock: string) => {
  const [h = "0", m = "0"] = clock.split(":");
  return Number(h) * 60 + Number(m);
};

/** その時刻が、ルールの時間帯に入っているか。始まりと終わりが同じなら一日中、終わりが早ければ 0 時をまたぐ */
export function withinHours(rule: Pick<CharacterRule, "from" | "to">, at: Date) {
  const now = at.getHours() * 60 + at.getMinutes();
  const from = minutesOf(rule.from);
  const to = minutesOf(rule.to);
  if (from === to) return true;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** ルールが、その場面・その時刻に当てはまるか */
export function ruleMatches(rule: CharacterRule, scene: CharacterScene, at: Date) {
  if (rule.scene !== "any" && rule.scene !== scene) return false;
  if (!rule.days.includes(at.getDay())) return false;
  return withinHours(rule, at);
}

/** ルールの中から、その時刻に出すモデル(交代させる)。使えるモデルがなければ null */
export function rotateModel(
  rule: CharacterRule,
  models: readonly CharacterModelEntry[],
  at: Date,
): CharacterModelEntry | null {
  const choices = rule.models
    .map((id) => models.find((m) => m.id === id))
    .filter((m): m is CharacterModelEntry => m !== undefined);
  if (choices.length === 0) return null;
  const period = rule.rotation === "daily" ? DAY : Math.max(1, rule.rotationMinutes) * MINUTE;
  const slot = Math.floor(localTime(at) / period);
  return choices[((slot % choices.length) + choices.length) % choices.length] ?? null;
}

/** その場面・その時刻に出すモデル。当てはまるルールがなければ「いつものモデル」、それもなければ一覧の最初 */
export function pickCharacterModel(
  character: Pick<CharacterSettings, "models" | "model" | "rules">,
  scene: CharacterScene,
  at: Date,
): CharacterModelEntry | null {
  for (const rule of character.rules) {
    if (!ruleMatches(rule, scene, at)) continue;
    const model = rotateModel(rule, character.models, at);
    if (model) return model;
  }
  return character.models.find((m) => m.id === character.model) ?? character.models[0] ?? null;
}

/** モデルの声。「このモデルの声を使う」がオフなら undefined(「読み上げ」の設定の声) */
export function modelVoice(model: CharacterModelEntry | null): TtsVoice | undefined {
  if (!model?.ownVoice) return undefined;
  return {
    speaker: model.speaker,
    speedScale: model.speedScale,
    pitchScale: model.pitchScale,
    intonationScale: model.intonationScale,
  };
}

/** その場面・その時刻に読み上げる声。キャラクタを出していなければ undefined(「読み上げ」の設定の声) */
export function characterVoice(
  character: CharacterSettings,
  scene: CharacterScene,
  at: Date,
): TtsVoice | undefined {
  if (!character.enabled) return undefined;
  return modelVoice(pickCharacterModel(character, scene, at));
}
