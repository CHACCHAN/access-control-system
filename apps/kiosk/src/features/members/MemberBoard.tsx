import type { AttendanceStatus, Settings } from "@acs/contracts";
import type { ReactNode } from "react";
import { Portrait } from "./Portrait";
import type { Member } from "./types";

const formatTime = (date: Date) =>
  date.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });

/** 初回表示で行を上から順に出すときの間隔 */
const STAGGER_MS = 45;

type Text = Settings["kioskText"];

function GroupHeader({ label, count, unit }: { label: string; count: number; unit: string }) {
  return (
    // 下の端(見出しの線)は、キャラクタがよじ登って腰かける所(寄り道)
    <header data-character-ledge className="flex items-end justify-between pb-2">
      <h2 className="display text-3xl font-light">{label}</h2>
      <p className="flex items-baseline gap-1.5">
        <span className="font-figure text-5xl leading-none font-light">{count}</span>
        {unit && <span className="text-haze">{unit}</span>}
      </p>
    </header>
  );
}

function Empty({ children }: { children: string }) {
  if (!children) return <div className="rule" />;
  return <p className="rule py-4 text-xl text-haze">{children}</p>;
}

/** 押すとメンバーの操作の画面を開く。onSelect がなければ押せない行にする */
type Select = ((member: Member) => void) | undefined;

/** 行の中身。押せるときはボタンにする */
function Pressable(props: {
  onSelect: Select;
  member: Member;
  className: string;
  children: ReactNode;
}) {
  const { onSelect, member, className, children } = props;
  if (!onSelect) return <div className={className}>{children}</div>;
  return (
    <button
      type="button"
      data-sound="select"
      onClick={() => onSelect(member)}
      className={`${className} cursor-pointer text-left transition-colors hover:bg-paper/8 active:bg-paper/12`}
    >
      {children}
    </button>
  );
}

function Rows(props: {
  members: Member[];
  offset: number;
  dim: boolean;
  text: Text;
  onSelect: Select;
}) {
  const { members, offset, dim, text, onSelect } = props;
  return (
    // 見出しの下の線は一覧全体に引く(2 列なので、行の線だけだと 1 人のとき半分で切れる)。
    // 行どうしの線は 2 行目から
    <ul className="rule grid grid-cols-2 gap-x-10">
      {members.map((member, index) => (
        <li
          key={member.id}
          className="rule motion-safe:animate-rise [&:nth-child(-n+2)]:border-t-0"
          style={{ animationDelay: `${(offset + index) * STAGGER_MS}ms` }}
        >
          <Pressable
            onSelect={onSelect}
            member={member}
            className="-mx-3 flex w-[calc(100%+1.5rem)] items-center gap-4 px-3 py-3.5"
          >
            <Portrait member={member} className="size-12" />
            <span
              className={`min-w-0 flex-1 truncate text-[1.75rem] font-medium ${dim ? "text-paper/85" : ""}`}
            >
              {member.name}
            </span>
            <span className="flex items-baseline gap-1 text-haze">
              <span className="font-figure text-2xl font-normal tabular-nums">
                {formatTime(member.since)}
              </span>
              {text.sinceSuffix && <span className="text-sm">{text.sinceSuffix}</span>}
            </span>
          </Pressable>
        </li>
      ))}
    </ul>
  );
}

/**
 * 在室状態ごとにメンバーを並べる。帰宅した人は名前だけを薄く並べる。
 * onSelect を渡すと、名前を押してメンバーの操作の画面を開けるようにする
 */
export function MemberBoard({
  members,
  settings,
  onSelect,
}: {
  members: Member[];
  settings: Settings;
  onSelect?: (member: Member) => void;
}) {
  const pick = (status: AttendanceStatus) =>
    members
      .filter((member) => member.status === status)
      .sort((a, b) => a.since.getTime() - b.since.getTime());
  const present = pick("present");
  const away = pick("away");
  const home = pick("left");
  const labels = settings.status.labels;
  const text = settings.kioskText;

  return (
    <div className="grid content-start gap-9">
      <section>
        <GroupHeader label={labels.present} count={present.length} unit={text.countUnit} />
        {present.length === 0 ? (
          <Empty>{text.empty.present}</Empty>
        ) : (
          <Rows members={present} offset={0} dim={false} text={text} onSelect={onSelect} />
        )}
      </section>

      <section>
        <GroupHeader label={labels.away} count={away.length} unit={text.countUnit} />
        {away.length === 0 ? (
          <Empty>{text.empty.away}</Empty>
        ) : (
          <Rows members={away} offset={present.length} dim text={text} onSelect={onSelect} />
        )}
      </section>

      <section>
        <GroupHeader label={labels.left} count={home.length} unit={text.countUnit} />
        {home.length === 0 ? (
          <Empty>{text.empty.left}</Empty>
        ) : (
          <ul className="rule flex flex-wrap gap-x-7 pt-3 text-xl text-haze">
            {home.map((member, index) => (
              <li
                key={member.id}
                className="motion-safe:animate-fade"
                style={{
                  animationDelay: `${(present.length + away.length + index) * STAGGER_MS}ms`,
                }}
              >
                <Pressable
                  onSelect={onSelect}
                  member={member}
                  className="-mx-2 block px-2 py-1 whitespace-nowrap"
                >
                  {member.name}
                </Pressable>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
