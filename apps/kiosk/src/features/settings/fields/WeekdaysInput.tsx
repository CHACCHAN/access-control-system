const DAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

const chip =
  "cursor-pointer rounded-[3px] border border-field/35 px-4 py-2.5 transition-colors has-checked:border-field has-checked:bg-field has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-field";

/** 曜日を複数選ぶ(0 が日曜)。値はいつも日曜から順に並べる */
export function WeekdaysInput(props: {
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { id, value, onChange } = props;
  const days = new Set(Array.isArray(value) ? value.filter((v) => typeof v === "number") : []);
  const toggle = (day: number) => {
    const next = new Set(days);
    if (next.has(day)) next.delete(day);
    else next.add(day);
    onChange([...next].sort((a, b) => a - b));
  };
  return (
    <div className="grid gap-2">
      <fieldset id={id} className="flex min-w-0 flex-wrap gap-2">
        {DAYS.map((label, day) => (
          <label key={label} className={chip}>
            <input
              type="checkbox"
              checked={days.has(day)}
              onChange={() => toggle(day)}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </fieldset>
      {days.size === 0 && (
        <p className="text-base text-field/70">
          曜日を選んでいないので、このルールは当てはまりません
        </p>
      )}
    </div>
  );
}

/** 曜日の組を短く書く(毎日・平日・土日・月水金 など) */
export function weekdaysLabel(days: readonly number[]) {
  const set = new Set(days);
  if (set.size === 7) return "毎日";
  if (set.size === 0) return "曜日なし";
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return "平日";
  if (set.size === 2 && set.has(0) && set.has(6)) return "土日";
  return DAYS.filter((_, day) => set.has(day)).join("");
}
