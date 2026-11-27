import { useEffect, useRef, useState } from "react";

/** 止められるタイマーの、いまの様子 */
export interface PausableTimer {
  /** 数え直した時刻。数え直すたびに変わるので、表示を作り直す key に使う */
  round: number;
  /** 全体の長さ(秒) */
  seconds: number;
  /** at の時点で残っていた時間(ミリ秒) */
  remaining: number;
  /** remaining を測った時刻(Date.now() の値) */
  at: number;
  paused: boolean;
}

/** 終わる時刻。止めている間は、いま再開したときの時刻 */
export const endsAtOf = (timer: PausableTimer) =>
  (timer.paused ? Date.now() : timer.at) + timer.remaining;

interface Options {
  /** 変わったら最初から数え直す。null の間は数えない */
  resetKey: unknown;
  seconds: number;
  /** true の間は残り時間を保ったまま止め、false に戻ったら続きから数える */
  paused: boolean;
  onExpire: () => void;
}

/** 一時停止できる setTimeout */
export function usePausableTimeout({ resetKey, seconds, paused, onExpire }: Options) {
  const [timer, setTimer] = useState<PausableTimer | null>(null);
  const remaining = useRef(seconds * 1000);
  const lastKey = useRef<unknown>(null);
  const round = useRef(0);
  const expire = useRef(onExpire);
  expire.current = onExpire;

  useEffect(() => {
    if (resetKey === null) {
      lastKey.current = null;
      setTimer(null);
      return;
    }
    if (lastKey.current !== resetKey) {
      lastKey.current = resetKey;
      remaining.current = seconds * 1000;
      round.current = Date.now();
    }
    const startedAt = Date.now();
    setTimer({
      round: round.current,
      seconds,
      remaining: remaining.current,
      at: startedAt,
      paused,
    });
    if (paused) return;
    const id = setTimeout(() => {
      remaining.current = 0;
      expire.current();
    }, remaining.current);
    return () => {
      clearTimeout(id);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [resetKey, seconds, paused]);

  return timer;
}
