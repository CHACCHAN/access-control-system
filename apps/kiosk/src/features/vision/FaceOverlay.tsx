import type { Box, Point } from "@acs/vision";
import { useEffect, useRef, useState } from "react";

interface View {
  zoom: number;
  center: readonly [number, number];
}

/**
 * 映像の座標(左上が 0,0・左右反転前)を、CyanotypeCamera が描いた枠の中の座標に直す。
 * シェーダーの videoUv と逆の計算(枠いっぱいに切り抜き、zoom で寄り、左右を反転する)。
 */
export function videoToView(
  [x, y]: Point,
  video: { width: number; height: number },
  frame: { width: number; height: number },
  { zoom, center }: View,
): Point {
  const frameAspect = frame.width / frame.height;
  const videoAspect = video.width / video.height;
  const [sx, sy] =
    frameAspect > videoAspect ? [1, videoAspect / frameAspect] : [frameAspect / videoAspect, 1];
  const u = (1 - x / video.width - center[0]) * (zoom / sx) + 0.5;
  const v = (y / video.height - center[1]) * (zoom / sy) + 0.5;
  return [u * frame.width, v * frame.height];
}

interface Props {
  /** 映像の大きさ */
  video: { width: number; height: number };
  bbox: Box | null;
  /** 106 点のランドマーク。渡すと点で描く */
  landmarks?: Point[] | null;
  zoom?: number;
  center?: readonly [number, number];
}

/** カメラ映像の上に、見つけた顔の位置を点線の枠と点で重ねる */
export function FaceOverlay({ video, bbox, landmarks, zoom = 1, center = [0.5, 0.5] }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFrame({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const ready = frame.width > 0 && video.width > 0;
  const toView = (p: Point) => videoToView(p, video, frame, { zoom, center });
  let rect: { left: number; top: number; width: number; height: number } | null = null;
  if (ready && bbox) {
    const [ax, ay] = toView([bbox[0], bbox[1]]);
    const [bx, by] = toView([bbox[2], bbox[3]]);
    rect = {
      left: Math.min(ax, bx),
      top: Math.min(ay, by),
      width: Math.abs(bx - ax),
      height: Math.abs(by - ay),
    };
  }

  return (
    <div ref={ref} className="pointer-events-none absolute inset-0" aria-hidden="true">
      {rect && (
        <div
          className="absolute rounded-[3px] border border-paper/80 border-dotted transition-[left,top,width,height] duration-300 ease-out"
          style={rect}
        />
      )}
      {ready && landmarks && (
        <svg className="absolute inset-0 size-full" role="presentation">
          {landmarks.map((point, index) => {
            const [x, y] = toView(point);
            // biome-ignore lint/suspicious/noArrayIndexKey: 点の番号そのものが意味を持つ
            return <circle key={index} cx={x} cy={y} r={1.4} className="fill-paper" />;
          })}
        </svg>
      )}
    </div>
  );
}
