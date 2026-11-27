import type { AttendanceStatus, Settings } from "@acs/contracts";
import { Portrait } from "./Portrait";
import type { Member } from "./types";

const formatTime = (date: Date) =>
  date.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });

/** 初回表示で行を上から順に出すときの間隔 */
const STAGGER_MS = 45;

type Text = Settings["kioskText"];

function GroupHeader({ label, count, unit }: { label: string; count: number; unit: string }) {
  return (
    <header className="flex items-end justify-between pb-2">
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

function Rows(props: { members: Member[]; offset: number; dim: boolean; text: Text }) {
  const { members, offset, dim, text } = props;
  return (
    <ul className="grid grid-cols-2 gap-x-10">
      {members.map((member, index) => (
        <li
          key={member.id}
          className="rule flex items-center gap-4 py-3.5 motion-safe:animate-rise"
          style={{ animationDelay: `${(offset + index) * STAGGER_MS}ms` }}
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
        </li>
      ))}
    </ul>
  );
}

/** 在室状態ごとにメンバーを並べる。帰宅した人は名前だけを薄く並べる */
export function MemberBoard({ members, settings }: { members: Member[]; settings: Settings }) {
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
          <Rows members={present} offset={0} dim={false} text={text} />
        )}
      </section>

      <section>
        <GroupHeader label={labels.away} count={away.length} unit={text.countUnit} />
        {away.length === 0 ? (
          <Empty>{text.empty.away}</Empty>
        ) : (
          <Rows members={away} offset={present.length} dim text={text} />
        )}
      </section>

      <section>
        <GroupHeader label={labels.left} count={home.length} unit={text.countUnit} />
        {home.length === 0 ? (
          <Empty>{text.empty.left}</Empty>
        ) : (
          <ul className="rule flex flex-wrap gap-x-7 gap-y-2 pt-4 text-xl text-haze">
            {home.map((member, index) => (
              <li
                key={member.id}
                className="motion-safe:animate-fade"
                style={{
                  animationDelay: `${(present.length + away.length + index) * STAGGER_MS}ms`,
                }}
              >
                {member.name}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
