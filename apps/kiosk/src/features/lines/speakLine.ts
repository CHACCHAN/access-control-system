import type { AttendanceStatus, LineSource } from "@acs/contracts";
import { api } from "../../api";
import { sound } from "../sound/sound";

/**
 * その人・その状態のセリフを読み上げる(POST /api/lines/speak)。
 * サーバーは、作り置きのセリフがあればその音声を、なければ「読み上げ」の文を読んだ音声を返す。
 * 鳴らし始めたら、どちらを使ったかを返す(読み上げない状態なら null)。うまくいかなければ例外
 */
export async function speakLine(
  memberId: string,
  status: AttendanceStatus,
): Promise<LineSource | null> {
  const res = await api.lines.speak.$post({ json: { memberId, status } });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`セリフを読み上げられませんでした (HTTP ${res.status})`);
  const source = res.headers.get("X-Line-Source") === "generated" ? "generated" : "template";
  await sound.playVoice(await res.arrayBuffer());
  return source;
}

/**
 * キャラクタを押したときのひとことを読む(POST /api/lines/click)。model はいま出ているモデルの ID で、その声で読む。
 * サーバーは、作り置きのひとことがあればその音声を、なければ「押したときの文」から選んで読んだ音声を返す。
 * 読むものがなければ null。うまくいかなければ例外
 */
export async function speakClick(model: string): Promise<LineSource | null> {
  const res = await api.lines.click.$post({ json: { model } });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`ひとことを読み上げられませんでした (HTTP ${res.status})`);
  const source = res.headers.get("X-Line-Source") === "generated" ? "generated" : "template";
  await sound.playVoice(await res.arrayBuffer());
  return source;
}
