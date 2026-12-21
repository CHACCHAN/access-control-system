import { useNow } from "../../shared/hooks/useNow";

const ticks = Array.from({ length: 60 }, (_, n) => n);

/** 秒針は1秒ごとに時計と同じ時刻に合わせる。常時描画しない */
export function BoardClock() {
  const now = useNow();
  const time = now.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  const second = now.getSeconds();
  return (
    <div className="board-clock">
      <time dateTime={now.toISOString()} className="font-figure">
        {Array.from(time).map((char, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 変わった桁だけを繰り上げる
          <span key={`${index}-${char}`} className="motion-safe:animate-roll">
            {char}
          </span>
        ))}
      </time>
      <div className="dial" aria-hidden="true">
        <svg aria-hidden="true" viewBox="-50 -50 100 100" stroke="currentColor">
          {ticks.map((tick) => (
            <path
              key={tick}
              transform={`rotate(${tick * 6})`}
              d={tick % 5 === 0 ? "M0 -49v10" : "M0 -49v5"}
              strokeWidth={tick % 5 === 0 ? 2 : 1}
              opacity={tick <= second ? 1 : 0.32}
            />
          ))}
          <circle r="4" transform={`rotate(${second * 6})`} cy="-44" fill="currentColor" />
        </svg>
        <span className="font-figure">{String(second).padStart(2, "0")}</span>
      </div>
      <p>
        <strong>{now.toLocaleDateString("ja-JP", { month: "long", day: "numeric" })}</strong>
        {now.toLocaleDateString("ja-JP", { weekday: "long" })}
      </p>
    </div>
  );
}
