import { ATTENDANCE_STATUSES, type AttendanceStatus, type Settings } from "@acs/contracts";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Icon } from "../../shared/Identity";
import { BoardClock } from "./BoardClock";
import { MemberLoadState } from "./MembersProvider";
import { Portrait } from "./Portrait";
import { normalizeName, rosterFor } from "./roster";
import type { Member } from "./types";

type Filter = AttendanceStatus | "all";
const filters: Filter[] = ["all", ...ATTENDANCE_STATUSES];
const time = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit" });

interface BoardProps {
  members: Member[] | null;
  settings: Settings;
  idle: boolean;
  changeId?: number;
  onSelect?: (member: Member) => void;
}

export const MemberBoard = memo(function MemberBoard({
  members,
  settings,
  idle,
  changeId,
  onSelect,
}: BoardProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState<string | null>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const labels = { all: "全員", ...settings.status.labels };
  const text = settings.kioskText;
  const query = normalizeName(search ?? "");
  const { groups, total } = useMemo(() => rosterFor(members ?? [], query), [members, query]);

  // 離席・状態変更のあとに次の人が前の絞り込みを引き継がないようにする
  const previousChange = useRef(changeId);
  useEffect(() => {
    if (!idle && previousChange.current === changeId) return;
    previousChange.current = changeId;
    setFilter("all");
    setSearch(null);
  }, [idle, changeId]);

  const closeSearch = () => {
    setSearch(null);
    searchButton.current?.focus();
  };

  if (members?.length === 0 && text.registerButton) {
    return (
      <section className="board on-paper" aria-label="メンバー一覧">
        <BoardClock />
        <div className="flex flex-1 flex-col items-start justify-center gap-5 overflow-auto border-t border-field py-8 motion-safe:animate-rise">
          <h2 className="display text-3xl font-medium lg:text-4xl">まだメンバーがいません</h2>
          <p className="text-lg text-deep">顔を登録すると、ここに名前と在室状態が表示されます。</p>
          <Link className="btn btn-solid" to="/register">
            <Icon name="add" />
            {text.registerButton}
          </Link>
        </div>
      </section>
    );
  }
  return (
    <section className="board on-paper" aria-label="メンバー一覧">
      <BoardClock />
      <fieldset className="board-filters" aria-label="状態で絞り込み">
        {filters.map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === filter}
            onClick={() => setFilter(filter === key ? "all" : key)}
          >
            <span>{labels[key]}</span>
            <strong className="font-figure">
              {members ? (key === "all" ? total : groups[key].length) : "–"}
            </strong>
            {text.countUnit && <span className="unit">{text.countUnit}</span>}
          </button>
        ))}
        <button
          type="button"
          ref={searchButton}
          aria-label={search === null ? "名前をさがす" : "検索を閉じる"}
          aria-expanded={search !== null}
          onClick={() => {
            if (search === null) {
              setSearch("");
              setFilter("all");
            } else closeSearch();
          }}
        >
          <Icon name={search === null ? "search" : "close"} />
        </button>
      </fieldset>
      {search !== null && (
        <input
          // biome-ignore lint/a11y/noAutofocus: 検索を押した直後に入力できるようにする
          autoFocus
          type="search"
          className="field mt-2"
          maxLength={64}
          value={search}
          placeholder="名前をさがす"
          aria-label="名前をさがす"
          autoComplete="off"
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) closeSearch();
          }}
        />
      )}
      <div data-character-spot="climb" className="roster" key={`${filter}:${query}`}>
        {!members ? (
          <MemberLoadState />
        ) : query && !total ? (
          <p role="status">該当する名前がありません</p>
        ) : (
          ATTENDANCE_STATUSES.map((status) => {
            const rows = groups[status];
            if (filter !== "all" && filter !== status) return null;
            if (filter === "all" && query && !rows.length) return null;
            return (
              <section key={status} data-group={status}>
                <h2 data-character-ledge>
                  <Icon name={status} />
                  {labels[status]}
                </h2>
                {!rows.length &&
                  (query ? (
                    <p role="status">該当する名前がありません</p>
                  ) : (
                    text.empty[status] && <p>{text.empty[status]}</p>
                  ))}
                <ul>
                  {rows.map((member, index) => {
                    const content = (
                      <>
                        {status !== "left" && <Portrait member={member} className="size-9" />}
                        <span className="min-w-0 flex-1 truncate">{member.name}</span>
                        {status !== "left" && (
                          <time dateTime={member.since.toISOString()}>
                            <span className="font-figure">{time.format(member.since)}</span>
                            {text.sinceSuffix}
                          </time>
                        )}
                        {onSelect && <Icon name="next" />}
                      </>
                    );
                    return (
                      <li
                        key={member.id}
                        style={{ animationDelay: `${Math.min(8, index) * 26}ms` }}
                      >
                        {onSelect ? (
                          <button
                            type="button"
                            data-sound="select"
                            title={member.name}
                            onClick={() => onSelect(member)}
                          >
                            {content}
                          </button>
                        ) : (
                          <div title={member.name}>{content}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </section>
  );
});
