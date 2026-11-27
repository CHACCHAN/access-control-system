import { useEffect, useRef } from "react";
import { TimeGauge } from "./TimeGauge";

/**
 * 画面の下に、決まった時間だけ出すお知らせ(状態を記録できなかったときなど)。
 * 青地の上で目に入るよう、白い紙に警告の墨で刷る。押すとすぐ消える。
 * 同じ文をもう一度出すときは、key を変えて作り直す。
 */
export function Notice({
  text,
  seconds,
  onDone,
}: {
  text: string;
  seconds: number;
  onDone: () => void;
}) {
  // 呼ぶ側が毎回作る関数でも数え直さないよう、最新のものを ref で持つ
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(), seconds * 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  return (
    <output
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-14"
    >
      <button
        type="button"
        data-sound="none"
        onClick={onDone}
        className="on-paper pointer-events-auto relative max-w-4xl overflow-hidden rounded-[3px] bg-paper px-8 py-5 text-left text-2xl leading-snug text-warn-ink shadow-[0_0_0_1px_var(--color-warn-ink)] motion-safe:animate-rise"
      >
        {text}
        <TimeGauge mode="drain" seconds={seconds} tone="warn" />
      </button>
    </output>
  );
}
