import type { Settings } from "@acs/contracts";
import type { Palette } from "../../shared/theme/Theme";
import { GestureGuide } from "../gesture/GestureGuide";
import { CyanotypeCamera } from "./CyanotypeCamera";
import type { CameraState } from "./useCamera";

interface Props {
  settings: Settings;
  video: HTMLVideoElement;
  camera: CameraState;
  palette: Palette;
  motion: boolean;
}

/** 呼びかけの見出し、カメラ映像、手の形の案内 */
export function ScannerPanel({ settings, video, camera, palette, motion }: Props) {
  const { appearance, kioskText: text } = settings;
  // 設定で改行した所で行を分ける
  const headline = text.headline.split("\n").filter((line) => line.trim() !== "");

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

      <figure className="relative min-h-56 flex-1 overflow-hidden rounded-[3px] bg-deep">
        {camera === "live" ? (
          <CyanotypeCamera
            video={video}
            palette={palette}
            treatment={appearance.cameraTreatment}
            grain={appearance.grainSize}
            motion={motion}
            className="absolute inset-0 size-full"
          />
        ) : (
          <p className="absolute inset-0 grid place-items-center px-8 text-center text-xl text-haze">
            {camera === "starting" ? text.cameraStarting : text.cameraUnavailable}
          </p>
        )}
        {text.scanning && camera === "live" && (
          <figcaption className="absolute bottom-0 left-0 bg-field px-4 py-2 text-base">
            {text.scanning}
          </figcaption>
        )}
      </figure>

      <GestureGuide settings={settings} />
    </section>
  );
}
