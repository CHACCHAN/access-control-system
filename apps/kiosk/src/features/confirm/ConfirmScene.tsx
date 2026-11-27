import { ATTENDANCE_STATUSES, type AttendanceStatus, type Settings } from "@acs/contracts";
import { useEffect, useRef } from "react";
import type { Palette } from "../../shared/theme/Theme";
import { atmosphere } from "../atmosphere/atmosphere";
import { GESTURES } from "../gesture/GestureGuide";
import type { Member } from "../members/types";
import { CyanotypeCamera } from "../scanner/CyanotypeCamera";

/** その状態に割り当てられた手の形(なければ null) */
function gestureFor(settings: Settings, status: AttendanceStatus) {
  if (!settings.gesture.enabled) return null;
  return GESTURES.find((g) => settings.gesture.statusMap[g.key] === status) ?? null;
}

interface Props {
  member: Member;
  settings: Settings;
  video: HTMLVideoElement;
  palette: Palette;
  motion: boolean;
  onSelect: (status: AttendanceStatus) => void;
  onReject: () => void;
}

/**
 * 顔が分かったときの画面。カメラは顔に寄り、粒子がその周りに集まる。
 * 名前がぼけた状態から焼き付き、状態のボタンが下から順に出る。
 */
export function ConfirmScene({
  member,
  settings,
  video,
  palette,
  motion,
  onSelect,
  onReject,
}: Props) {
  const frameRef = useRef<HTMLElement>(null);
  const labels = settings.status.labels;
  const text = settings.confirmText;
  const hint = settings.gesture.enabled ? text.hintGesture : text.hintButton;
  const showThumbsDown =
    settings.gesture.enabled && settings.gesture.rejectByThumbsDown && text.hintThumbsDown;

  useEffect(() => {
    atmosphere.gather(frameRef.current);
    return () => atmosphere.release();
  }, []);

  const select = (status: AttendanceStatus, button: HTMLElement) => {
    atmosphere.burstFrom(button);
    onSelect(status);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-name"
      className="fixed inset-0 z-30 grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-16 bg-field px-14 py-12 motion-safe:animate-fade"
    >
      <figure ref={frameRef} className="relative min-h-0 overflow-hidden rounded-[3px] bg-deep">
        <CyanotypeCamera
          video={video}
          palette={palette}
          treatment={settings.appearance.cameraTreatment}
          grain={settings.appearance.grainSize}
          zoom={1.6}
          center={[0.5, 0.45]}
          motion={motion}
          className="absolute inset-0 size-full"
        />
      </figure>

      <div className="flex min-h-0 flex-col">
        {text.lead && <p className="text-xl text-haze motion-safe:animate-fade">{text.lead}</p>}
        <h2
          id="confirm-name"
          className="display mt-4 text-[8.5rem] leading-none font-light motion-safe:animate-develop"
          style={{ animationDelay: "250ms" }}
        >
          {member.name}
        </h2>
        {text.question && (
          <p
            className="display mt-5 text-6xl font-light motion-safe:animate-develop"
            style={{ animationDelay: "550ms" }}
          >
            {text.question}
          </p>
        )}
        {text.current && (
          <p
            className="mt-8 text-xl text-haze motion-safe:animate-fade"
            style={{ animationDelay: "800ms" }}
          >
            {text.current.replaceAll("{status}", labels[member.status])}
          </p>
        )}

        <div className="mt-auto grid grid-cols-3 gap-4">
          {ATTENDANCE_STATUSES.map((status, index) => {
            const gesture = gestureFor(settings, status);
            const isCurrent = status === member.status;
            return (
              <button
                key={status}
                type="button"
                disabled={isCurrent}
                onClick={(event) => select(status, event.currentTarget)}
                className="btn h-40 flex-col items-start justify-between p-6 text-left motion-safe:animate-rise"
                style={{ animationDelay: `${900 + index * 90}ms` }}
              >
                <span className="flex w-full items-start justify-between">
                  {gesture ? <gesture.Icon className="size-12" /> : <span />}
                  {gesture && <span className="text-base opacity-75">{gesture.name}</span>}
                </span>
                <span className="flex w-full items-baseline justify-between">
                  <span className="display text-4xl font-medium">{labels[status]}</span>
                  {isCurrent && text.currentBadge && (
                    <span className="text-base">{text.currentBadge}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div
          className="mt-6 flex items-center justify-between gap-6 motion-safe:animate-fade"
          style={{ animationDelay: "1200ms" }}
        >
          <div className="text-lg text-haze">
            {hint && <p>{hint}</p>}
            {showThumbsDown && <p>{text.hintThumbsDown}</p>}
          </div>
          <button type="button" onClick={onReject} className="btn px-8 py-4 text-xl">
            {text.reject}
          </button>
        </div>
      </div>
    </div>
  );
}
