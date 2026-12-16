import type { Settings } from "@acs/contracts";
import { TimeGauge } from "../../shared/TimeGauge";
import { fill } from "../../shared/text";
import type { Palette } from "../../shared/theme/Theme";
import { CameraNotice } from "../camera/CameraNotice";
import type { CameraState } from "../camera/useCamera";
import { GestureGuide } from "../gesture/GestureGuide";
import type { RecognitionView } from "../recognition/useRecognition";
import { FaceOverlay } from "../vision/FaceOverlay";
import type { VisionState } from "../vision/VisionProvider";
import { CyanotypeCamera } from "./CyanotypeCamera";

interface Props {
  settings: Settings;
  video: HTMLVideoElement;
  camera: CameraState;
  vision: VisionState;
  recognition: RecognitionView;
  palette: Palette;
  motion: boolean;
  /** 本人確認の画面に隠れている間は true。カメラ映像を描かない */
  paused?: boolean;
}

/** カメラ映像の左下に出す、いまの様子 */
function caption(settings: Settings, vision: VisionState, recognition: RecognitionView) {
  const text = settings.kioskText;
  if (vision.phase === "error") return text.modelsFailed;
  if (vision.phase === "models" && vision.models.state === "error") return text.modelsFailed;
  if (vision.phase !== "ready") return text.modelsPreparing;
  const { sighting } = recognition;
  if (sighting.kind === "unknown") return text.unknownFace;
  if (sighting.kind === "held" && text.heldFace) {
    const status = settings.status.labels[sighting.member.status];
    return fill(text.heldFace, { name: sighting.member.name, status });
  }
  return text.scanning;
}

/** 呼びかけの見出し、カメラ映像、手の形の案内 */
export function ScannerPanel({
  settings,
  video,
  camera,
  vision,
  recognition,
  palette,
  motion,
  paused = false,
}: Props) {
  const { appearance, kioskText: text } = settings;
  // 設定で改行した所で行を分ける
  const headline = text.headline.split("\n").filter((line) => line.trim() !== "");
  const label = camera === "live" ? caption(settings, vision, recognition) : "";
  const { sighting } = recognition;

  return (
    <section className="flex min-h-0 flex-col gap-8">
      {(headline.length > 0 || text.subline) && (
        <div>
          {headline.length > 0 && (
            <h1 className="display text-[4.5rem] leading-[1.15] font-light tracking-[-0.04em] motion-safe:animate-rise">
              {headline.map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 行の順番そのものが意味を持つ
                <span key={index} className="block">
                  {line}
                </span>
              ))}
            </h1>
          )}
          {text.subline && (
            <p
              className="mt-3 text-xl text-haze motion-safe:animate-rise"
              style={{ animationDelay: "120ms" }}
            >
              {text.subline}
            </p>
          )}
        </div>
      )}

      {/* キャラクタが前まで来て、腕を組んで眺める(寄り道) */}
      <figure
        data-character-spot="watch"
        className="relative min-h-56 flex-1 overflow-hidden rounded-[3px] bg-deep"
      >
        {camera === "live" ? (
          <>
            <CyanotypeCamera
              video={video}
              palette={palette}
              treatment={appearance.cameraTreatment}
              grain={appearance.grainSize}
              motion={motion}
              paused={paused}
              className="absolute inset-0 size-full"
            />
            <FaceOverlay
              video={recognition.video}
              bbox={sighting.kind === "none" ? null : sighting.face.bbox}
            />
          </>
        ) : (
          <CameraNotice text={text} />
        )}
        {label && (
          <figcaption className="absolute bottom-0 left-0 max-w-full bg-field px-4 py-2 text-base">
            {label}
            {/* 呼ばない時間の人は、また呼ぶまでの残りを示す */}
            {sighting.kind === "held" && (
              <TimeGauge key={sighting.until} seconds={sighting.seconds} endsAt={sighting.until} />
            )}
          </figcaption>
        )}
      </figure>

      <GestureGuide settings={settings} />
    </section>
  );
}
