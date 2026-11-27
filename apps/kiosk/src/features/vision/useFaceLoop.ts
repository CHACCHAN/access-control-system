import { useEffect, useRef } from "react";
import type { AnalyzeOptions, AnalyzeResult } from "./protocol";
import { useVision } from "./VisionProvider";

interface Options {
  /** false の間は止める */
  active: boolean;
  intervalMs: number;
  options?: Partial<AnalyzeOptions>;
  onResult: (result: AnalyzeResult) => void;
}

/**
 * 顔認識の準備ができていて active な間、映像を一定の間隔で解析し続ける。
 * 前の解析が終わってから次を始めるので、重いときに解析が積み上がることはない。
 */
export function useFaceLoop(
  video: HTMLVideoElement,
  { active, intervalMs, options, onResult }: Options,
) {
  const { state, analyze } = useVision();
  const ready = state.phase === "ready";
  const live = useRef({ intervalMs, options, onResult });
  live.current = { intervalMs, options, onResult };

  useEffect(() => {
    if (!active || !ready) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      const started = performance.now();
      try {
        const result = await analyze(video, live.current.options);
        if (!stopped && result) live.current.onResult(result);
      } catch (error) {
        console.warn("[vision] 解析できませんでした", error);
      }
      if (stopped) return;
      const wait = Math.max(0, live.current.intervalMs - (performance.now() - started));
      timer = setTimeout(tick, wait);
    };
    void tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, ready, video, analyze]);
}
