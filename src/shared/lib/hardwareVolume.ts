import { invoke, isTauri } from "@tauri-apps/api/core";

let requestedVolume: number | null = null;
let applyQueue: Promise<void> | null = null;
// スライダーを動かすたびに同じ失敗を記録するとイベントログが埋まってしまうため、
// 直前と同じ内容のエラーは抑制し、状況が変わったときだけ記録する。
let lastErrorMessage: string | null = null;
let suppressedErrorCount = 0;

async function drainVolumeQueue(): Promise<void> {
  while (requestedVolume !== null) {
    const percent = requestedVolume;
    requestedVolume = null;
    try {
      await invoke("set_system_volume", { percent });
      // 復旧したら次の失敗はまた記録できるようにする。
      if (lastErrorMessage !== null) {
        console.log(
          `[hardware-volume] 音量設定が復旧しました${
            suppressedErrorCount > 0 ? `(同じエラーを${suppressedErrorCount}件抑制)` : ""
          }`,
        );
        lastErrorMessage = null;
        suppressedErrorCount = 0;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message === lastErrorMessage) {
        suppressedErrorCount += 1;
        continue;
      }
      lastErrorMessage = message;
      suppressedErrorCount = 0;
      console.error("[hardware-volume] 音量設定に失敗:", message);
    }
  }
}

/**
 * スピーカーのハードウェア音量(ALSA ミキサー)を設定する。
 * ソフトウェア音量(HTMLAudioElement.volume)ではなく端末の実音量を操作する。
 * ブラウザ単体実行では何もしない。失敗してもアプリの動作は止めない。
 */
export async function applyHardwareVolume(percent: number): Promise<void> {
  if (!isTauri()) return;
  // スライダー操作中は中間値を積み上げず最新値だけを次に適用する。
  requestedVolume = Math.min(100, Math.max(0, Math.round(percent)));
  if (!applyQueue) {
    applyQueue = drainVolumeQueue().finally(() => {
      applyQueue = null;
      // drain終了直前に新しい値が入った場合も取りこぼさない。
      if (requestedVolume !== null) void applyHardwareVolume(requestedVolume);
    });
  }
  await applyQueue;
}
