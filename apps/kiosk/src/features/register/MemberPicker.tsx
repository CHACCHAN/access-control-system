import type { Settings } from "@acs/contracts";
import { useState } from "react";
import { fill, Lines } from "../../shared/text";
import type { Member } from "../members/types";
import { sound } from "../sound/sound";

/** 名前の比べ方。空白の有無と大文字・小文字は区別しない */
const normalize = (name: string) => name.replace(/\s+/g, "").toLowerCase();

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
        className="mt-10 flex items-end gap-6"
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
        <input
          // biome-ignore lint/a11y/noAutofocus: キオスクでは開いたらすぐ名前を打てるようにする
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={text.searchPlaceholder}
          aria-label={text.searchPlaceholder || "名前"}
          maxLength={64}
          className="min-w-0 flex-1 border-0 border-b border-paper/50 bg-transparent px-1 py-3 text-4xl font-light text-paper placeholder:text-haze focus:border-paper focus:shadow-[inset_0_-1px_0_var(--color-paper)] focus-visible:outline-none"
        />
        {canAdd && text.addButton && (
          <button
            type="submit"
            data-sound="select"
            className="btn btn-solid shrink-0 px-6 py-4 text-xl"
          >
            {fill(text.addButton, { name })}
          </button>
        )}
      </form>

      <div className="scroll-fade -mr-8 mt-6 min-h-0 flex-1 overflow-y-auto pr-[calc(2rem-9px)] pb-12 [scrollbar-gutter:stable]">
        {shown.length === 0 ? (
          <p className="rule py-5 text-xl text-haze">
            {members.length === 0 ? text.emptyList : text.noMatch}
          </p>
        ) : (
          <ul>
            {shown.map((member, index) => (
              <li
                key={member.id}
                className="rule motion-safe:animate-rise"
                style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
              >
                <button
                  type="button"
                  data-sound="select"
                  onClick={() => onPick(member)}
                  className="flex w-full items-baseline justify-between gap-6 py-4 text-left transition-colors hover:bg-paper/5 focus-visible:bg-paper/10 focus-visible:outline-none"
                >
                  <span className="min-w-0 truncate text-[1.75rem] font-medium">{member.name}</span>
                  <span className="shrink-0 text-lg text-haze">
                    {member.faceCount > 0
                      ? fill(text.faceCount, { count: member.faceCount })
                      : text.noFace}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
