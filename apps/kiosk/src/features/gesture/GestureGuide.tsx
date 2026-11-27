import type { Settings } from "@acs/contracts";
import type { StatusGesture } from "./gestures";
import { PaperIcon, RockIcon, ScissorsIcon, ThumbsUpIcon } from "./icons";
import { useGesturesReady } from "./useGesturesReady";

/** 状態を割り当てられる手の形の名前とアイコン。並びは gestures.ts の STATUS_GESTURES と同じ */
export const GESTURES = [
  { key: "rock", name: "グー", Icon: RockIcon },
  { key: "scissors", name: "チョキ", Icon: ScissorsIcon },
  { key: "paper", name: "パー", Icon: PaperIcon },
  { key: "thumbsUp", name: "親指を上", Icon: ThumbsUpIcon },
] as const satisfies readonly { key: StatusGesture; name: string; Icon: unknown }[];

/**
 * 手の形と在室状態の対応を案内する。割り当てのない手の形は出さない。
 * 手のモデルを読み込めていないなど、手の形が使えないときは何も出さない
 */
export function GestureGuide({ settings }: { settings: Settings }) {
  const ready = useGesturesReady(settings);
  if (!ready) return null;
  const assigned = GESTURES.flatMap((gesture) => {
    const status = settings.gesture.statusMap[gesture.key];
    return status === "none" ? [] : [{ ...gesture, status }];
  });
  if (assigned.length === 0) return null;

  return (
    <div className="flex items-center gap-10">
      {settings.kioskText.gestureHint && (
        <p className="text-lg text-haze">{settings.kioskText.gestureHint}</p>
      )}
      <ul className="flex gap-9">
        {assigned.map(({ key, name, Icon, status }) => (
          <li key={key} className="flex items-center gap-3">
            <Icon className="size-11" />
            <span className="leading-tight">
              <span className="block text-sm text-haze">{name}</span>
              <span className="block text-xl font-medium">{settings.status.labels[status]}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
