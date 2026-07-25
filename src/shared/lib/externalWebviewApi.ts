import { invoke } from "@tauri-apps/api/core";

// 外部サイト表示用の別ウィンドウ(装飾なし・常に最前面・タスクバー非表示)を
// 操作する invoke ラッパー。実装は src-tauri/src/external_webview.rs。
// 開発時(bun run dev)はRust側が動かないため、呼び出し側(ExternalSitePage)で
// isTauri() による分岐を必ず入れ、ここへは到達させないこと。

/** CSS論理ピクセル単位の座標・サイズ。→ ExternalSitePage.tsx の boundsOf */
export interface ExternalWebviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 対象URLで別ウィンドウを生成する(既存分は自動的に破棄されてから作り直す)。 */
export function createExternalWebview(url: string, bounds: ExternalWebviewBounds): Promise<void> {
  return invoke("create_external_webview", { url, ...bounds });
}

/** プレースホルダーのリサイズ・スクロールに追従して座標・サイズを更新する。 */
export function updateExternalWebviewBounds(bounds: ExternalWebviewBounds): Promise<void> {
  return invoke("update_external_webview_bounds", { ...bounds });
}

/** ホーム・任意URLへの明示的な遷移。 */
export function navigateExternalWebview(url: string): Promise<void> {
  return invoke("navigate_external_webview", { url });
}

/** 現在ページの再読み込み。 */
export function reloadExternalWebview(): Promise<void> {
  return invoke("reload_external_webview");
}

/** ページ内履歴を1つ戻る(履歴が無ければ no-op)。 */
export function goBackExternalWebview(): Promise<void> {
  return invoke("go_back_external_webview");
}

/** 別ウィンドウを破棄する。画面を閉じる・切り替えるときは必ず呼ぶこと。 */
export function destroyExternalWebview(): Promise<void> {
  return invoke("destroy_external_webview");
}

/** ナビゲーション(リンク遷移・SPA内遷移含む)のたびにRust側から届くイベント名。 */
export const EXTERNAL_WEBVIEW_NAVIGATED_EVENT = "external-webview-navigated";
