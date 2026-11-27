import type { Settings } from "@acs/contracts";
import { PaperIcon, RockIcon, ScissorsIcon } from "./icons";

export const GESTURES = [
  { key: "rock", name: "グー", Icon: RockIcon },
  { key: "scissors", name: "チョキ", Icon: ScissorsIcon },
  { key: "paper", name: "パー", Icon: PaperIcon },
] as const;

/** 手の形と在室状態の対応を案内する。割り当てのない手の形は出さない */
export function GestureGuide({ settings }: { settings: Settings }) {
  if (!settings.gesture.enabled) return null;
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
