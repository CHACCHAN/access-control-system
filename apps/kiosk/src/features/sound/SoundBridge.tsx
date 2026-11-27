import { useEffect } from "react";
import { useSettings } from "../settings/SettingsProvider";
import { sound } from "./sound";
import { isCue } from "./synth";

/** 押したときに音を鳴らす要素 */
const PRESSABLE = "[data-sound], button, a[href], [role='button']";

/**
 * 設定を効果音に反映し、ボタンを押したときの音を画面全体で鳴らす。
 * 要素に `data-sound="select"` のように書くとその音に、`data-sound="none"` で鳴らさない。
 * 何も書かなければ短い「tap」を鳴らす。
 */
export function SoundBridge() {
  const options = useSettings()?.sound;

  useEffect(() => {
    if (options) sound.configure(options);
  }, [options]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest(PRESSABLE) : null;
      if (!(target instanceof HTMLElement) || target.matches(":disabled")) return;
      const cue = target.dataset.sound;
      if (cue === "none") return;
      if (cue && isCue(cue)) sound.play(cue);
      else sound.tap();
    };
    const unlock = () => sound.unlock();
    // 画面側の処理より先に鳴らすため、捕捉段階で受ける
    document.addEventListener("click", onClick, true);
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("pointerdown", unlock, true);
      document.removeEventListener("keydown", unlock, true);
    };
  }, []);

  return null;
}
