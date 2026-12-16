import type { FieldNode } from "../schemaForm";

type ObjectNode = Extract<FieldNode, { kind: "object" }>;
type EnumNode = Extract<FieldNode, { kind: "enum" }>;

interface Props {
  id: string;
  node: ObjectNode & { children: { name: string; node: EnumNode }[] };
  value: unknown;
  onChange: (value: unknown) => void;
}

/**
 * 同じ選択肢から 1 つずつ選ぶ項目のまとまりを、行が項目・列が選択肢の表で選ばせる
 * (状態ごとのしぐさ、ジェスチャーの割り当てなど)。行ごとに 1 つの radio のまとまりになる
 */
export function EnumMatrix({ id, node, value, onChange }: Props) {
  const obj = (value ?? {}) as Record<string, unknown>;
  const options = node.children[0]?.node.options ?? [];
  return (
    <table id={id} className="w-full max-w-4xl table-fixed border-collapse">
      <thead>
        <tr>
          <td className="w-32" />
          {options.map((option) => (
            <th
              key={option.value}
              scope="col"
              className="px-1 pb-2 align-bottom text-base font-normal text-field/75"
            >
              {option.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {node.children.map((child) => (
          <tr key={child.name} className="border-t border-dotted border-field/30">
            <th scope="row" className="py-2 pr-3 text-left font-normal text-field/75">
              {child.node.title}
            </th>
            {options.map((option) => (
              <td key={option.value} className="p-1">
                <label className="group grid h-11 cursor-pointer place-items-center rounded-[3px] border border-field/25 transition-colors hover:border-field/60 has-checked:border-field has-checked:bg-field has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-field">
                  <input
                    type="radio"
                    name={`${id}.${child.name}`}
                    value={option.value}
                    checked={obj[child.name] === option.value}
                    onChange={() => onChange({ ...obj, [child.name]: option.value })}
                    aria-label={`${child.node.title}: ${option.label}`}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className="size-3 rounded-full border border-field/40 group-has-checked:border-paper group-has-checked:bg-paper"
                  />
                </label>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
