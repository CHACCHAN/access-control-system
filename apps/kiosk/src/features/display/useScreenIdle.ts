import { useCallback, useEffect, useRef, useState } from "react";
import { type IdleSettings, nextChangeIn, type ScreenState, screenStateAt } from "./idle";

/** 指の動き(pointermove)は頻繁に来るので、この間隔より短い分は数えない */
const MOVE_THROTTLE_MS = 500;

/**
 * 人がいない時間を数え、画面を暗くする・消す(疑似消灯)かを決める。
 * - 画面に触れる・キーを押す・ホイールを回す・指(マウス)を動かすと、人がいたとみなす
 * - 顔が映ったときは、呼ぶ側が wake() を呼ぶ
 * - busy の間(本人確認やメンバーの操作の画面を出している間)は、ずっと人がいるとみなす
 * - 人がいたときは onActive も呼ぶ(セリフを作るのを止めるため、サーバーに知らせる)
 *
 * 待ち受けの画面を出している間だけ使う(ほかの画面に移ると数え直す)。
 */
export function useScreenIdle(settings: IdleSettings, busy: boolean, onActive?: () => void) {
  const [state, setState] = useState<ScreenState>("on");
  /** 最後に人がいた時刻(Date.now() の値) */
  const lastActive = useRef(Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const live = useRef({ settings, busy, onActive });
  live.current = { settings, busy, onActive };

  /** いまの状態を決め、次に変わるときに決め直す予約を入れる */
  const update = useCallback(() => {
    clearTimeout(timer.current);
    const { settings, busy } = live.current;
    if (busy) {
      setState("on");
      return;
    }
    const idle = Date.now() - lastActive.current;
    setState(screenStateAt(idle, settings));
    const next = nextChangeIn(idle, settings);
    // タイマーは少し早く鳴ることがあるので、区切りを確実に越えてから決め直す
    if (next !== null) timer.current = setTimeout(update, next + 20);
  }, []);

  /** 人がいた。暗くしていれば戻し、数え直す */
  const wake = useCallback(() => {
    lastActive.current = Date.now();
    live.current.onActive?.();
    update();
  }, [update]);

  const { dimEnabled, dimAfterSeconds, screenOffEnabled, screenOffMinutes } = settings;
  // 設定が変わったら決め直す。busy が終わったら、そこから数える
  // biome-ignore lint/correctness/useExhaustiveDependencies: 値が変わったときに決め直すための依存(中では live から読む)
  useEffect(() => {
    if (!busy) lastActive.current = Date.now();
    update();
  }, [busy, dimEnabled, dimAfterSeconds, screenOffEnabled, screenOffMinutes, update]);

  useEffect(() => {
    let lastMove = 0;
    const onActivity = () => wake();
    const onMove = () => {
      const now = performance.now();
      if (now - lastMove < MOVE_THROTTLE_MS) return;
      lastMove = now;
      wake();
    };
    // 画面の部品がイベントを止めても気づけるよう、捕捉の段階で受ける
    const options = { capture: true, passive: true };
    window.addEventListener("pointerdown", onActivity, options);
    window.addEventListener("keydown", onActivity, options);
    window.addEventListener("wheel", onActivity, options);
    window.addEventListener("pointermove", onMove, options);
    return () => {
      window.removeEventListener("pointerdown", onActivity, options);
      window.removeEventListener("keydown", onActivity, options);
      window.removeEventListener("wheel", onActivity, options);
      window.removeEventListener("pointermove", onMove, options);
      clearTimeout(timer.current);
    };
  }, [wake]);

  return { state, wake };
}
