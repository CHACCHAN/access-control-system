import { type CSSProperties, useEffect, useMemo, useState } from "react";

interface Props {
  /** 設定の「写真」欄(1 行に 1 つの URL) */
  source: string;
  opacity: number;
  intervalSeconds: number;
  /** 最初に出す写真の番号(デザイン確認用) */
  initialIndex?: number;
  /** true の間は切り替えも寄る動きも止める(画面を消している間など) */
  paused?: boolean;
}

/**
 * 設定に入れた写真を、青焼きにして背景に敷く。間隔ごとに切り替え、表示中はゆっくり寄っていく。
 * 写真が 1 枚もなければ何も出さない。
 */
export function PhotoBackdrop({
  source,
  opacity,
  intervalSeconds,
  initialIndex = 0,
  paused = false,
}: Props) {
  const photos = useMemo(
    () =>
      source
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    [source],
  );
  const [index, setIndex] = useState(initialIndex);

  useEffect(() => {
    if (photos.length < 2 || paused) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % photos.length), intervalSeconds * 1000);
    return () => clearInterval(id);
  }, [photos.length, intervalSeconds, paused]);

  const current = photos[index % Math.max(1, photos.length)];
  if (!current) return null;

  // 濃さは外側に持たせる(写真のアニメーションが透明度を動かすため)。
  // 見出しと時計のある上の方は濃く、名前が並ぶ下の方は薄くして、文字を読みやすくする
  const frame: CSSProperties = {
    opacity,
    maskImage:
      "linear-gradient(to bottom, black 0%, black 22%, rgb(0 0 0 / 0.4) 48%, rgb(0 0 0 / 0.28) 100%)",
  };
  const photo: CSSProperties = {
    filter: "url(#cyano-backdrop)",
    // 切り替わるときに浮かび上がり、表示中はゆっくり寄る
    animation: `fade 2.4s ease-out both, drift ${intervalSeconds}s linear both`,
    animationPlayState: paused ? "paused" : "running",
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      style={frame}
    >
      <img key={current} src={current} alt="" className="size-full object-cover" style={photo} />
    </div>
  );
}
