import type { FieldNode } from "../schemaForm";

type EnumNode = Extract<FieldNode, { kind: "enum" }>;

const chip =
  "cursor-pointer rounded-[3px] border border-field/35 px-5 py-2.5 transition-colors has-checked:border-field has-checked:bg-field has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-field";

/** 選択肢の配列(押したときのしぐさなど)。選択肢を並べ、押すたびに入れる・外す。並びは選択肢の順 */
export function EnumSetInput(props: {
  id: string;
  item: EnumNode;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { id, item, value, onChange } = props;
  const chosen = new Set(Array.isArray(value) ? value : []);
  const toggle = (option: string) => {
    const next = new Set(chosen);
    if (!next.delete(option)) next.add(option);
    onChange(item.options.map((o) => o.value).filter((v) => next.has(v)));
  };
  return (
    <fieldset id={id} className="flex min-w-0 flex-wrap gap-2">
      {item.options.map((option) => (
        <label key={option.value} className={chip}>
          <input
            type="checkbox"
            checked={chosen.has(option.value)}
            onChange={() => toggle(option.value)}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
