import { type CSSProperties, useState } from "react";

interface Props {
  /** 全体の長さ(秒) */
  seconds: number;
  /** 終わる時刻(Date.now() の値)。途中から出すときは、残りに合わせたところから始める */
  endsAt?: number;
  /** drain: 残り時間が減っていく(自動で閉じる・戻るもの)。fill: 確定までが満ちていく */
  mode?: "drain" | "fill";
  /** true の間は線を止める */
  paused?: boolean;
  /** 線の色。paper は青地の上(白い線)、warn は白地のお知らせの上(警告の墨の線) */
  tone?: "paper" | "warn";
  className?: string;
}

const TONES = {
  paper: { groove: "bg-paper/15", line: "bg-paper" },
  warn: { groove: "bg-warn-ink/15", line: "bg-warn-ink" },
} as const;

/**
 * 時間がたつと自動で進むものの残りを、置かれた枠の下端に細い線で示す。
 * 数え直すときは key を変えて作り直す。動きを止める設定(appearance.motion や OS の設定)でも動かす。
 */
export function TimeGauge({
  seconds,
  endsAt,
  mode = "drain",
  paused = false,
  tone = "paper",
  className = "",
}: Props) {
  // 始まってから出したときは、過ぎた分だけアニメーションを先に進めておく
  const [offset] = useState(() =>
    endsAt === undefined ? 0 : Math.min(0, (endsAt - Date.now()) / 1000 - seconds),
  );
  if (!(seconds > 0)) return null;
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 bottom-0 h-1 ${TONES[tone].groove} ${className}`}
    >
      <span
        className={`time-gauge-fill block h-full origin-left ${TONES[tone].line}`}
        style={
          {
            "--gauge-animation": `${mode === "drain" ? "drain" : "gauge"} ${seconds}s linear ${offset}s forwards ${paused ? "paused" : "running"}`,
          } as CSSProperties
        }
      />
    </span>
  );
}
