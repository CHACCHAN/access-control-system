import type { AttendanceStatus, Settings } from "@acs/contracts";
import type { Palette } from "../../shared/theme/Theme";

export type CharacterModel = Settings["character"]["models"][number];

/** キャラクタに知らせる出来事。id は同じ出来事を 2 度演じないための印(毎回変える) */
export type CharacterCue =
  | { id: number; status: AttendanceStatus }
  | { id: number; gesture: Settings["character"]["confirmGesture"] };

/** 読み上げの声を調べる口(口の動きと、状態を選んだあとのモデルを出しておく長さに使う) */
export interface VoiceProbe {
  /** いま鳴っている声の大きさ(0〜1)。鳴っていなければ 0 */
  voiceLevel(): number;
  /** 声が鳴っているか */
  speaking(): boolean;
}

/**
 * 舞台(CharacterStage)に渡す値。キャラクタの設定(出すかどうかを除く)に、
 * 画面の色・動きの有無を足したもの。出すモデルは、舞台が切り替えのルールから選ぶ
 */
export type StageOptions = Omit<Settings["character"], "enabled"> & {
  palette: Palette;
  /** 青焼きの網点の大きさ(CSS ピクセル) */
  grainSize: number;
  /** false なら歩かず、ゆらぎもない 1 枚の絵にする */
  motion: boolean;
};

export function stageOptions(
  character: Settings["character"],
  grainSize: number,
  palette: Palette,
  motion: boolean,
): StageOptions {
  const { enabled: _enabled, ...rest } = character;
  return { ...rest, palette, grainSize, motion };
}
