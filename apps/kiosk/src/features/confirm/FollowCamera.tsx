import type { Settings } from "@acs/contracts";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Palette } from "../../shared/theme/Theme";
import type { RecognitionView } from "../recognition/useRecognition";
import { CyanotypeCamera } from "../scanner/CyanotypeCamera";
import { followCenter, type Point, smoothToward } from "./follow";

/** 顔がまだ分からないときの中心 */
const DEFAULT_CENTER: Point = [0.5, 0.5];

/** 追う顔。本人確認している人と一致した顔があればそれ、なければいちばん大きい顔 */
function focusFace(view: RecognitionView, memberId: string) {
  const { sighting } = view;
  if (sighting.kind === "match" && sighting.member.id === memberId) return sighting.face;
  return view.primary;
}

/** 要素の大きさ(CSS ピクセル)。描く前に測り、変わったら測り直す */
function useElementSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () =>
      setSize((prev) =>
        prev.width === element.clientWidth && prev.height === element.clientHeight
          ? prev
          : { width: element.clientWidth, height: element.clientHeight },
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * target へ followSeconds かけてなめらかに近づく位置。target が null(顔を見失った)の間はその場で止まる。
 * 最初に target が分かったときは、動かさずにその位置から始める
 */
function useFollowPoint(target: Point | null, followSeconds: number) {
  const [point, setPoint] = useState<Point | null>(target);
  const current = useRef(point);
  const x = target?.[0];
  const y = target?.[1];

  useEffect(() => {
    if (x === undefined || y === undefined) return;
    const to: Point = [x, y];
    if (!current.current || followSeconds <= 0) {
      current.current = to;
      setPoint(to);
      return;
    }
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const next = smoothToward(current.current ?? to, to, (now - last) / 1000, followSeconds);
      last = now;
      current.current = next;
      setPoint(next);
      if (next !== to) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [x, y, followSeconds]);

  return point;
}

interface Props {
  video: HTMLVideoElement;
  palette: Palette;
  settings: Settings;
  motion: boolean;
  /** 本人確認している人の id */
  memberId: string;
  recognition: RecognitionView;
}

/**
 * 本人確認の画面のカメラ。顔に寄せて拡大し、顔が動いたらなめらかに追う(検出のぶれで揺れないように)。
 * アニメーションを切っているときは追わず、本人確認を出した(人が替わった)ときの位置で止める。
 * 毎フレーム位置が変わるので、本人確認の画面全体ではなく、この部品だけを描き直す
 */
export function FollowCamera({ video, palette, settings, motion, memberId, recognition }: Props) {
  const { appearance } = settings;
  const boxRef = useRef<HTMLDivElement>(null);
  const view = useElementSize(boxRef);
  const face = focusFace(recognition, memberId);
  const target =
    face && view.width > 0 && recognition.video.width > 0
      ? followCenter(
          face.bbox,
          recognition.video,
          view,
          appearance.confirmZoom,
          appearance.confirmFaceY,
        )
      : null;

  // アニメーションを切っているときは、人ごとに最初の位置で止める
  const [fixed, setFixed] = useState<{ memberId: string; center: Point } | null>(null);
  if (!motion && target && fixed?.memberId !== memberId) setFixed({ memberId, center: target });
  const goal = motion ? target : fixed?.memberId === memberId ? fixed.center : target;
  const center = useFollowPoint(goal, motion ? appearance.confirmFollowSeconds : 0);

  return (
    <div ref={boxRef} className="absolute inset-0">
      <CyanotypeCamera
        video={video}
        palette={palette}
        treatment={appearance.cameraTreatment}
        grain={appearance.grainSize}
        zoom={appearance.confirmZoom}
        center={center ?? DEFAULT_CENTER}
        motion={motion}
        className="absolute inset-0 size-full"
      />
    </div>
  );
}
