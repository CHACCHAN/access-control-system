import type { Settings } from "@acs/contracts";
import { useVision } from "../vision/VisionProvider";

/**
 * 手の形が実際に使えるか。設定でジェスチャーを使うことになっていて、手のモデルも読み込めているとき。
 * 使えないときは、手の形の案内やボタンの手の形を出さない(見せても何も起きないため)
 */
export function useGesturesReady(settings: Settings) {
  const { state } = useVision();
  return settings.gesture.enabled && state.phase === "ready" && state.hands;
}
