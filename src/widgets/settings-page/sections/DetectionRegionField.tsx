import { useId } from "react";
import {
  clampDetectionRegion,
  FULL_DETECTION_REGION,
  isFullRegion,
  MIN_REGION_SIZE,
  type DetectionRegion,
} from "@/shared/hooks/useSettings";

interface DetectionRegionFieldProps {
  label: string;
  hint: string;
  region: DetectionRegion;
  onChange: (region: DetectionRegion) => void;
  /** プレビューの枠線・ラベルの色(顔=シアン / ジェスチャー=アンバー) */
  accent: "cyan" | "amber";
}

const ACCENT_CLASS = {
  cyan: {
    border: "border-cyan-400",
    text: "text-cyan-600 dark:text-cyan-400",
    slider: "accent-cyan-500",
  },
  amber: {
    border: "border-amber-400",
    text: "text-amber-600 dark:text-amber-400",
    slider: "accent-amber-500",
  },
} as const;

// スライダーで動かす4辺。left/top は「これより手前を無視」、right/bottom は
// 「これより奥を無視」という意味になる。
const EDGES: { key: keyof DetectionRegion; label: string }[] = [
  { key: "left", label: "左端" },
  { key: "right", label: "右端" },
  { key: "top", label: "上端" },
  { key: "bottom", label: "下端" },
];

/**
 * 判定領域を「カメラに映る人物のイメージ」の上で調整するフィールド。
 *
 * プレビューは実映像ではなく簡易的な人物シルエット(カメラを開かずに設定できる
 * ようにするため)。**グレーになっている部分は推論の対象外**で、そこに写った顔・
 * 手は認識されない。フロントへ配信される映像自体は従来どおりフレーム全体で、
 * 絞られるのは推論の入力だけ。
 */
export function DetectionRegionField({
  label,
  hint,
  region,
  onChange,
  accent,
}: DetectionRegionFieldProps) {
  const baseId = useId();
  const colors = ACCENT_CLASS[accent];
  const full = isFullRegion(region);

  // プレビュー上の矩形(パーセント)
  const box = {
    left: `${region.left * 100}%`,
    top: `${region.top * 100}%`,
    width: `${(region.right - region.left) * 100}%`,
    height: `${(region.bottom - region.top) * 100}%`,
  };

  /**
   * 1辺を動かす。反対側の辺を最小サイズぶん押し込んで、
   * 左右・上下が入れ替わったり潰れたりしないようにする。
   */
  function setEdge(key: keyof DetectionRegion, value: number) {
    const next = { ...region };
    if (key === "left") next.left = Math.min(value, region.right - MIN_REGION_SIZE);
    if (key === "right") next.right = Math.max(value, region.left + MIN_REGION_SIZE);
    if (key === "top") next.top = Math.min(value, region.bottom - MIN_REGION_SIZE);
    if (key === "bottom") next.bottom = Math.max(value, region.top + MIN_REGION_SIZE);
    onChange(clampDetectionRegion(next));
  }

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
            {hint}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange(FULL_DETECTION_REGION)}
          disabled={full}
          className="shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
        >
          全体に戻す
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        {/* プレビュー。カードの枠と判定エリアの枠が角で重ならないよう、
            カード枠(外側)の内側に余白を取ってから映像相当の面(内側)を置き、
            判定エリアの矩形は内側の面より小さい角丸にして入れ子に見せる。 */}
        <div className="aspect-4/3 w-full rounded-xl border border-slate-300 bg-slate-100 p-1.5 dark:border-white/10 dark:bg-slate-900/60">
          <div className="relative h-full w-full overflow-hidden rounded-lg bg-slate-800">
            <PersonSample />
            {/* 領域外を覆うグレー(4辺ぶん)。ここに写ったものは認識されない */}
            <div className="pointer-events-none absolute inset-0">
              <div
                className="absolute inset-x-0 top-0 bg-slate-900/75 backdrop-grayscale"
                style={{ height: box.top }}
              />
              <div
                className="absolute inset-x-0 bottom-0 bg-slate-900/75 backdrop-grayscale"
                style={{ top: `${region.bottom * 100}%` }}
              />
              <div
                className="absolute left-0 bg-slate-900/75 backdrop-grayscale"
                style={{ top: box.top, height: box.height, width: box.left }}
              />
              <div
                className="absolute right-0 bg-slate-900/75 backdrop-grayscale"
                style={{ top: box.top, height: box.height, left: `${region.right * 100}%` }}
              />
              {/* 判定エリアの枠 */}
              <div
                className={`absolute rounded-md border-2 ${colors.border} shadow-[0_0_0_1px_rgba(0,0,0,0.4)]`}
                style={box}
              />
            </div>
            <span
              className={`absolute left-1.5 top-1.5 rounded bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] ${colors.text}`}
            >
              {full ? "全体" : "判定エリア"}
            </span>
          </div>
        </div>

        {/* 4辺のスライダー。数値でも確認できるように % を併記する */}
        <div className="space-y-2.5">
          {EDGES.map(({ key, label: edgeLabel }) => (
            <div key={key} className="flex items-center gap-3">
              <label
                htmlFor={`${baseId}-${key}`}
                className="w-10 shrink-0 text-[11px] text-slate-500 dark:text-slate-400"
              >
                {edgeLabel}
              </label>
              <input
                id={`${baseId}-${key}`}
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={region[key]}
                onChange={(e) => setEdge(key, e.target.valueAsNumber)}
                className={`h-2 flex-1 cursor-pointer appearance-none rounded-full bg-slate-200 ${colors.slider} dark:bg-slate-800`}
              />
              <span className="w-10 shrink-0 text-right font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {Math.round(region[key] * 100)}%
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * プレビュー用の簡易人物サンプル(頭・肩・両手)。実カメラ映像の代わりに、
 * 「顔がどのあたり、手がどのあたりに写るか」の目安を示すためだけのもの。
 */
function PersonSample() {
  return (
    <svg
      viewBox="0 0 160 120"
      className="absolute inset-0 h-full w-full"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      {/* 背景(部屋のイメージ) */}
      <rect width="160" height="120" fill="#1e293b" />
      <rect y="86" width="160" height="34" fill="#334155" />
      {/* 人物。首から肩・胴までを1つのパスで繋ぎ、頭と胴が分離して見えないようにする */}
      <g fill="#94a3b8">
        {/* 首 → 肩 → 胴(頭の下端 y=52 に首を差し込む) */}
        <path d="M74 46h12v12q22 4 26 26 4 22 4 36H44q0-14 4-36t26-26z" />
        {/* 頭(首より後に描いて重なりを隠す) */}
        <circle cx="80" cy="36" r="17" />
        {/* 両腕・手(ジェスチャーはこのあたりに写る) */}
        <rect x="36" y="74" width="14" height="28" rx="7" />
        <rect x="110" y="74" width="14" height="28" rx="7" />
      </g>
      {/* 顔の目安 */}
      <g fill="#475569">
        <circle cx="73.5" cy="34" r="2.4" />
        <circle cx="86.5" cy="34" r="2.4" />
      </g>
    </svg>
  );
}
