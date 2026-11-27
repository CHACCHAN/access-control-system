import type { TtsSpeaker, TtsVoice } from "@acs/contracts";

/** VOICEVOX に届かない、または VOICEVOX が失敗したとき */
export class TtsUnavailableError extends Error {
  override name = "TtsUnavailableError";
}

/** tts モジュールの公開インターフェース。VOICEVOX に中継し、作った音声を覚えておく */
export interface TtsService {
  /** 読み上げに使える声の一覧 */
  speakers(): Promise<TtsSpeaker[]>;
  /** 文を読んだ音声(WAV)。`voice` を省略した項目は設定の値を使う */
  synthesize(text: string, voice?: TtsVoice): Promise<Uint8Array<ArrayBuffer>>;
}
