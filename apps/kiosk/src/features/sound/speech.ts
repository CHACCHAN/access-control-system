import { TTS_TEXT_MAX_LENGTH, type TtsVoice } from "@acs/contracts";
import { api } from "../../api";
import { sound } from "./sound";

/**
 * 文を VOICEVOX で読み上げる(サーバーの tts モジュールが中継する)。
 * 音声ができて鳴らし始めたら解決する。`voice` を省略した項目は設定の値になる。
 */
export async function speak(text: string, voice?: TtsVoice) {
  // {name} を名前に置き換えると、設定で書ける上限を超えることがある。超えた分は読まない
  const body = text.trim().slice(0, TTS_TEXT_MAX_LENGTH);
  if (!body) return;
  const res = await api.tts.speak.$post({ json: { text: body, voice } });
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    throw new Error(errorMessage(error) ?? `読み上げられませんでした (HTTP ${res.status})`);
  }
  await sound.playVoice(await res.arrayBuffer());
}

/**
 * 失敗の応答から、画面に出せる文を取り出す。
 * 503 は `{ error: "..." }`、入力が合わないときの 400 は `{ error: { name: "ZodError", message: "<issues の JSON>" } }`
 */
function errorMessage(body: unknown): string | null {
  const error = (body as { error?: unknown } | null)?.error;
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  if (typeof message !== "string") return null;
  try {
    const issues = JSON.parse(message) as { message?: unknown }[];
    const texts = issues.map((issue) => issue.message).filter((m) => typeof m === "string");
    if (texts.length > 0) return `読み上げられませんでした: ${texts.join(" / ")}`;
  } catch {
    // issues の JSON でなければ、そのまま出す
  }
  return `読み上げられませんでした: ${message}`;
}
