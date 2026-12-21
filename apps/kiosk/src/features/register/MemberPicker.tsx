import type { Settings } from "@acs/contracts";
import { useState } from "react";
import { Icon } from "../../shared/Identity";
import { fill, Lines } from "../../shared/text";
import { Portrait } from "../members/Portrait";
import { normalizeName as normalize } from "../members/roster";
import type { Member } from "../members/types";
import { sound } from "../sound/sound";

interface Props {
  members: Member[];
  text: Settings["registerText"];
  onPick: (member: Member) => void;
  onAdd: (name: string) => void;
}

/** だれの顔を登録するかを選ぶ。名前を入れると、一覧を絞り込むか新しく追加できる */
export function MemberPicker({ members, text, onPick, onAdd }: Props) {
  const [query, setQuery] = useState("");
  const name = query.trim();
  const key = normalize(name);
  const shown = key ? members.filter((m) => normalize(m.name).includes(key)) : members;
  const exists = members.some((m) => normalize(m.name) === key);
  const canAdd = name !== "" && !exists;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="display text-[4.5rem] leading-[1.15] font-light tracking-[-0.04em] motion-safe:animate-rise">
        <Lines text={text.pickLead} />
      </h1>
      {text.pickHint && (
        <p
          className="mt-3 text-xl text-haze motion-safe:animate-rise"
          style={{ animationDelay: "120ms" }}
        >
          {text.pickHint}
        </p>
      )}

      <form
        className="picker-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (canAdd) onAdd(name);
          else if (shown.length === 1 && shown[0]) {
            // ボタンを押さずに Enter で選んだときも、同じ音を鳴らす
            sound.play("select");
            onPick(shown[0]);
          }
        }}
      >
        <label className="flex w-full items-center gap-3 border-b border-field bg-field/5 px-4 focus-within:ring-2">
          <Icon name="search" />
          <input
            type="search"
            autoComplete="off" // biome-ignore lint/a11y/noAutofocus: キオスクでは開いたらすぐ名前を打てるようにする
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={text.searchPlaceholder}
            aria-label={text.searchPlaceholder || "名前"}
            maxLength={64}
            className="min-w-0 flex-1 bg-transparent py-3 text-lg font-medium text-field placeholder:text-field/70 focus-visible:outline-none"
          />
        </label>
        {canAdd && text.addButton && (
          <button type="submit" data-sound="select" className="btn btn-solid w-full wrap-anywhere">
            {fill(text.addButton, { name })}
          </button>
        )}
      </form>

      <div className="picker-results">
        {shown.length === 0 ? (
          <p className="rule py-5 text-xl text-haze">
            {members.length === 0 ? text.emptyList : text.noMatch}
          </p>
        ) : (
          <ul>
            {shown.map((member, index) => (
              <li
                key={member.id}
                className="motion-safe:animate-rise"
                style={{ animationDelay: `${Math.min(index, 8) * 26}ms` }}
              >
                <button
                  type="button"
                  data-sound="select"
                  onClick={() => onPick(member)}
                  className="flex w-full items-center gap-3 border-b border-field/20 py-3 text-left transition-colors hover:bg-field/5 focus-visible:bg-field/10 focus-visible:outline-offset-[-2px]"
                >
                  <Portrait member={member} className="size-10" />
                  <span className="min-w-0 flex-1 truncate text-xl font-medium">{member.name}</span>
                  <span className="shrink-0 text-lg text-haze">
                    {member.faceCount > 0
                      ? fill(text.faceCount, { count: member.faceCount })
                      : text.noFace}
                  </span>
                  <Icon name="next" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
