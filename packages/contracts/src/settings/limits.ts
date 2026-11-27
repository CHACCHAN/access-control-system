/**
 * 設定のスキーマと API のスキーマの両方で使う上限。
 * sections.ts と API 側(tts.ts など)が同じ値を見るように、どちらにも依存しないこのファイルに置く。
 */

/**
 * 読み上げる文の長さの上限(文字数)。POST /api/tts/speak の text と、
 * 設定の tts.phrases・tts.previewText に同じ値を使う(設定で書ける文は必ず読めるようにするため)
 */
export const TTS_TEXT_MAX_LENGTH = 200;
