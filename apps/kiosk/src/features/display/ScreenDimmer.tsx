import { useEffect, useState } from "react";
import type { ScreenState } from "./idle";

/** 点いたあとも、この時間は触れたのを受け止める(消えていた画面のボタンをうっかり押さないように) */
const SHIELD_AFTER_WAKE_MS = 400;

/**
 * 画面全体に黒を重ねて、暗くする・消す(疑似消灯。ディスプレイの電源は切らない)。
 * - dim: 設定の濃さの黒を重ねる。触れたものは下にそのまま届く
 * - off: 真っ黒にする。触れると点くだけで、下のボタンには届かない
 * 暗くなるときはゆっくり、点くときはすぐに変わる。
 */
export function ScreenDimmer({ state, dimOpacity }: { state: ScreenState; dimOpacity: number }) {
  const off = state === "off";
  /** 触れたものを受け止めるか。消えている間と、点いた直後 */
  const [shield, setShield] = useState(off);

  useEffect(() => {
    if (off) {
      setShield(true);
      return;
    }
    const id = setTimeout(() => setShield(false), SHIELD_AFTER_WAKE_MS);
    return () => clearTimeout(id);
  }, [off]);

  const opacity = off ? 1 : state === "dim" ? dimOpacity : 0;
  return (
    <div
      aria-hidden="true"
      data-screen={state}
      // 点けるのは useScreenIdle の pointerdown が受け持つ。ここでは下に届かないようにするだけ
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => event.stopPropagation()}
      className={`fixed inset-0 z-50 bg-black transition-opacity ease-out ${
        shield ? "cursor-none" : "pointer-events-none"
      }`}
      style={{ opacity, transitionDuration: state === "on" ? "250ms" : "1500ms" }}
    />
  );
}
