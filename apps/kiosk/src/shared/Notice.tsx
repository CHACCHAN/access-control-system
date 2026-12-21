import { useEffect, useRef } from "react";
import { Icon } from "./Identity";
import { TimeGauge } from "./TimeGauge";

/**
 * 画面の下に、決まった時間だけ出すお知らせ(状態を記録できなかったときなど)。
 * 青地の上で目に入るよう、白い紙に警告の墨で刷る。押すとすぐ消える。
 * 同じ文をもう一度出すときは、key を変えて作り直す。
 */
export function Notice({
  text,
  seconds,
  success,
  onDone,
}: {
  text: string;
  seconds: number;
  success?: boolean;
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
      className="pointer-events-none fixed inset-x-0 bottom-16 z-40 flex justify-center px-4"
    >
      <button
        type="button"
        data-sound="none"
        onClick={onDone}
        className={`pointer-events-auto relative flex items-center gap-3 overflow-hidden border-2 px-6 py-4 text-left text-xl font-medium wrap-anywhere motion-safe:animate-rise ${success ? "border-paper bg-deep text-paper" : "border-warn-ink bg-paper text-warn-ink"}`}
      >
        {success && <Icon name="check" />}
        {text}
        <Icon name="close" />
        <TimeGauge mode="drain" seconds={seconds} tone={success ? "paper" : "warn"} />
      </button>
    </output>
  );
}
