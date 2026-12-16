import { useState } from "react";
import type { FieldNode } from "../schemaForm";
import { FieldInput } from "./FieldInput";

type ArrayNode = Extract<FieldNode, { kind: "array" }>;

interface Props {
  id: string;
  node: ArrayNode;
  value: unknown;
  onChange: (value: unknown) => void;
  /** 足すときの 1 件分。省略すると項目ごとの初期値から作る */
  newItem?: (items: unknown[]) => unknown;
  /** 各件の見出し(省略すると「1 件目」など) */
  labelOf?: (item: unknown, index: number) => string;
  /** たたんだときに見出しの下に出す、中身の短い説明 */
  summaryOf?: (item: unknown) => string;
  /** すべての件を開いておく(保存したときにまちがいがあった項目) */
  expand?: boolean;
}

/** 開いている件の位置を、並べ替え・消す操作に合わせて付け替える */
function moved(open: ReadonlySet<number>, from: number, to: number) {
  const next = new Set(open);
  const a = open.has(from);
  const b = open.has(to);
  next.delete(from);
  next.delete(to);
  if (a) next.add(to);
  if (b) next.add(from);
  return next;
}

function removed(open: ReadonlySet<number>, index: number) {
  return new Set([...open].filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)));
}

/**
 * 一覧(配列)の入力。1 件ずつ枠に入れ、ふだんは見出しと短い説明だけにたたんでおく。
 * 見出しを押すと開いて中の項目を並べる。足す・消す・並べ替えるボタンは、たたんだままでも使える。
 * 件数の下限と上限はスキーマ(min / max)に合わせ、超える操作のボタンは押せなくする
 */
export function ListInput(props: Props) {
  const { id, node, value, onChange, newItem, labelOf, summaryOf, expand } = props;
  const items = Array.isArray(value) ? value : [];
  const canAdd = node.maxItems === undefined || items.length < node.maxItems;
  const canRemove = node.minItems === undefined || items.length > node.minItems;
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());

  const replace = (index: number, next: unknown) =>
    onChange(items.map((item, i) => (i === index ? next : item)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    setOpen((prev) => moved(prev, index, index + by));
    onChange(next);
  };
  const remove = (index: number) => {
    setOpen((prev) => removed(prev, index));
    onChange(items.filter((_, i) => i !== index));
  };
  // 足した件は、そのまま中身を入れられるよう開いておく
  const add = () => {
    setOpen((prev) => new Set(prev).add(items.length));
    onChange([...items, newItem ? newItem(items) : structuredClone(node.itemDefault)]);
  };
  const toggle = (index: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(index)) next.add(index);
      return next;
    });

  return (
    <div id={id} className="grid max-w-4xl gap-3">
      {items.map((item, index) => {
        const shown = expand || open.has(index);
        const bodyId = `${id}.${index}.body`;
        const summary = summaryOf?.(item);
        return (
          <section
            // 並べ替えても入力中の欄を取り違えないよう、件の中身ではなく位置をキーにする
            // biome-ignore lint/suspicious/noArrayIndexKey: 1 件ずつに固有の値がない
            key={index}
            className={`rounded-[3px] border transition-colors ${
              shown ? "border-field/40" : "border-field/20"
            }`}
          >
            <header className="flex items-center gap-4 py-2 pr-3 pl-2">
              <button
                type="button"
                aria-expanded={shown}
                aria-controls={bodyId}
                disabled={expand}
                onClick={() => toggle(index)}
                className="flex min-w-0 flex-1 items-baseline gap-3 rounded-[2px] px-2 py-1 text-left hover:bg-field/5 disabled:cursor-default"
              >
                <span aria-hidden="true" className="w-4 shrink-0 text-center text-field/60">
                  {shown ? "−" : "+"}
                </span>
                <span className="min-w-0">
                  <span className="block text-xl font-medium">
                    {labelOf ? labelOf(item, index) : `${index + 1} 件目`}
                  </span>
                  {summary && !shown && (
                    <span className="mt-0.5 block text-base text-field/65">{summary}</span>
                  )}
                </span>
              </button>
              {/* 長い見出しは折り返し、ボタンは右にまとめておく */}
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  className="btn px-3 py-1"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  上へ
                </button>
                <button
                  type="button"
                  className="btn px-3 py-1"
                  disabled={index === items.length - 1}
                  onClick={() => move(index, 1)}
                >
                  下へ
                </button>
                <button
                  type="button"
                  className="btn px-3 py-1"
                  disabled={!canRemove}
                  onClick={() => remove(index)}
                >
                  消す
                </button>
              </div>
            </header>
            {shown && (
              <div id={bodyId} className="border-t border-dotted border-field/25 px-5 pt-4 pb-5">
                <FieldInput
                  id={`${id}.${index}`}
                  node={node.item}
                  value={item}
                  onChange={(next) => replace(index, next)}
                />
              </div>
            )}
          </section>
        );
      })}
      <div>
        <button type="button" className="btn px-5 py-2" disabled={!canAdd} onClick={add}>
          足す
        </button>
      </div>
    </div>
  );
}
