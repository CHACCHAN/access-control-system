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
  hasMembers: boolean;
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
  hasMembers,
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
  const unavailable =
    camera === "unavailable" ||
    vision.phase === "error" ||
    (vision.phase === "models" && vision.models.state === "error");
  const manual = unavailable && settings.memberSheet.enabled && hasMembers;
  const headline = (manual ? "名前を選んで\n状態を変更" : unavailable ? "" : text.headline)
    .split("\n")
    .filter((line) => line.trim() !== "");
  const subline = manual ? "一覧から自分の名前を押してください" : unavailable ? "" : text.subline;
  const label = camera === "live" ? caption(settings, vision, recognition) : "";
  const { sighting } = recognition;

  return (
    <section className="scanner" data-live={camera === "live"}>
      {(headline.length > 0 || subline) && (
        <div className="instructions">
          {headline.length > 0 && (
            <h1 className="display motion-safe:animate-rise">
              {headline.map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 行の順番そのものが意味を持つ
                <span key={index} className="block">
                  {line}
                </span>
              ))}
            </h1>
          )}
          {subline && (
            <p className="motion-safe:animate-rise" style={{ animationDelay: "120ms" }}>
              {subline}
            </p>
          )}
        </div>
      )}

      {/* キャラクタが前まで来て、腕を組んで眺める(寄り道) */}
      <figure data-character-spot="watch" className="camera-frame">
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
          <figcaption role="status" key={label} className="camera-caption">
            {label}
            {/* 呼ばない時間の人は、また呼ぶまでの残りを示す */}
            {sighting.kind === "held" && (
              <TimeGauge key={sighting.until} seconds={sighting.seconds} endsAt={sighting.until} />
            )}
          </figcaption>
        )}
      </figure>

      {camera === "live" && <GestureGuide settings={settings} />}
    </section>
  );
}
