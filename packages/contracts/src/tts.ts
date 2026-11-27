import { z } from "zod";
import { settingsSections, TTS_TEXT_MAX_LENGTH } from "./settings";

/** VOICEVOX の声。話者のスタイルごとに 1 つ */
export interface TtsSpeaker {
  /** VOICEVOX のスタイル ID。設定の `tts.speaker` に入れる値 */
  id: number;
  /** 話者の名前(例: ずんだもん) */
  name: string;
  /** スタイルの名前(例: ノーマル) */
  style: string;
}

/** 読み上げの声の調整。省略した項目は設定の値を使う */
export const ttsVoiceSchema = settingsSections.tts.schema
  .pick({
    speaker: true,
    speedScale: true,
    volumeScale: true,
    pitchScale: true,
    intonationScale: true,
  })
  .partial();
export type TtsVoice = z.infer<typeof ttsVoiceSchema>;

export const ttsSpeakSchema = z.object({
  /** 設定の tts.phrases・tts.previewText と同じ上限 */
  text: z.string().trim().min(1).max(TTS_TEXT_MAX_LENGTH),
  /** 設定の代わりに使う値(設定画面での試し聞き用) */
  voice: ttsVoiceSchema.optional(),
});
