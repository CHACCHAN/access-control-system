import type { CSSProperties } from "react";
import { type FieldNode, isMatrix, isShown } from "../schemaForm";
import { CameraResolutionInput } from "./CameraResolutionInput";
import {
  CharacterModelSelect,
  CharacterModelSetInput,
  CharacterModelsInput,
  CharacterRulesInput,
} from "./CharacterModelInput";
import { EnumMatrix } from "./EnumMatrix";
import { EnumSetInput } from "./EnumSetInput";
import { ListInput } from "./ListInput";
import { SecretInput } from "./SecretInput";
import { SpeakerSelect } from "./SpeakerSelect";
import { WeekdaysInput } from "./WeekdaysInput";

interface Props {
  node: FieldNode;
  value: unknown;
  onChange: (value: unknown) => void;
  /** 入力部品の id(ラベルとの対応用) */
  id: string;
  /** 一覧の件をすべて開いておく(保存したときにまちがいがあった項目) */
  expand?: boolean;
}

/** まとまりの中の項目名の列の幅(em)。いちばん長い名前に合わせ、長すぎるものは折り返す */
const labelColumn = (titles: string[]) =>
  `${Math.min(10, Math.max(6, ...titles.map((t) => t.length + 1)))}em`;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** スキーマから決めた種類に応じて入力部品を出し分ける(白地の設定画面用) */
export function FieldInput({ node, value, onChange, id, expand }: Props) {
  switch (node.kind) {
    case "boolean": {
      const on = value === true;
      return (
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => onChange(!on)}
          className={`relative h-8 w-15 shrink-0 rounded-[3px] border transition-colors ${
            on ? "border-field bg-field" : "border-field/40 bg-transparent"
          }`}
        >
          <span
            className={`absolute top-1 left-1 h-5.5 w-6 rounded-[2px] transition-[translate,background-color] duration-200 ${
              on ? "translate-x-6.5 bg-paper" : "bg-field/45"
            }`}
          />
        </button>
      );
    }

    case "number": {
      if (node.ui === "ttsSpeaker")
        return <SpeakerSelect id={id} value={value} onChange={onChange} />;
      const num = typeof value === "number" ? value : 0;
      return (
        <div className="flex items-center gap-4">
          {node.slider && node.min !== undefined && node.max !== undefined && (
            <input
              type="range"
              aria-label={node.title}
              min={node.min}
              max={node.max}
              step={node.step ?? (node.integer ? 1 : 0.01)}
              value={num}
              onChange={(e) => onChange(Number(e.target.value))}
              className="max-w-md flex-1 accent-field"
            />
          )}
          <input
            id={id}
            type="number"
            min={node.min}
            max={node.max}
            step={node.step ?? (node.integer ? 1 : "any")}
            value={Number.isNaN(num) ? "" : num}
            onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
            className="field w-32 font-figure text-xl tabular-nums"
          />
          {node.unit && <span className="text-field/70">{node.unit}</span>}
        </div>
      );
    }

    case "string": {
      if (node.secret) return <SecretInput id={id} value={value} onChange={onChange} />;
      if (node.ui === "characterModel")
        return <CharacterModelSelect id={id} value={value} onChange={onChange} />;
      const text = String(value ?? "");
      if (node.ui === "textarea") {
        return (
          <textarea
            id={id}
            value={text}
            onChange={(e) => onChange(e.target.value)}
            rows={4}
            className="field max-w-2xl"
          />
        );
      }
      if (node.ui === "color") {
        return (
          <div className="flex items-center gap-3">
            <input
              type="color"
              aria-label={node.title}
              value={HEX.test(text) ? text : "#000000"}
              onChange={(e) => onChange(e.target.value)}
              className="h-11 w-16 cursor-pointer rounded-[3px] border border-field/40 bg-transparent p-1"
            />
            <input
              id={id}
              type="text"
              value={text}
              onChange={(e) => onChange(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="field w-36 font-figure text-xl"
            />
          </div>
        );
      }
      const type = node.ui === "time" ? "time" : node.ui === "url" ? "url" : "text";
      return (
        <input
          id={id}
          type={type}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          className={`field ${type === "time" ? "w-40" : "max-w-2xl"}`}
        />
      );
    }

    case "enum":
      // ネイティブの <select> はタッチで扱いにくいので、選択肢を並べて選ばせる
      return (
        <div id={id} role="radiogroup" className="flex flex-wrap gap-2">
          {node.options.map((option) => (
            <label
              key={option.value}
              className="cursor-pointer rounded-[3px] border border-field/35 px-5 py-2.5 transition-colors has-checked:border-field has-checked:bg-field has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-field"
            >
              <input
                type="radio"
                name={id}
                value={option.value}
                checked={value === option.value}
                onChange={() => onChange(option.value)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </div>
      );

    case "object": {
      if (node.ui === "cameraResolution")
        return <CameraResolutionInput id={id} node={node} value={value} onChange={onChange} />;
      if (isMatrix(node))
        return <EnumMatrix id={id} node={node} value={value} onChange={onChange} />;
      const obj = (value ?? {}) as Record<string, unknown>;
      const children = node.children.filter((child) => isShown(child.node, obj));
      const column = labelColumn(children.map((child) => child.node.title));
      return (
        <div className="grid gap-3">
          {children.map((child) => (
            <div
              key={child.name}
              className="grid gap-1 sm:grid-cols-[var(--label)_minmax(0,42rem)] sm:items-center sm:gap-x-4"
              style={{ "--label": column } as CSSProperties}
            >
              <label htmlFor={`${id}.${child.name}`} className="text-field/75">
                {child.node.title}
              </label>
              <div>
                <FieldInput
                  id={`${id}.${child.name}`}
                  node={child.node}
                  value={obj[child.name]}
                  onChange={(next) => onChange({ ...obj, [child.name]: next })}
                />
                {child.node.description && (
                  <p className="mt-1 text-base text-field/65">{child.node.description}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      );
    }

    case "array":
      if (node.ui === "characterModels")
        return (
          <CharacterModelsInput
            id={id}
            node={node}
            value={value}
            onChange={onChange}
            expand={expand}
          />
        );
      if (node.ui === "characterRules")
        return (
          <CharacterRulesInput
            id={id}
            node={node}
            value={value}
            onChange={onChange}
            expand={expand}
          />
        );
      if (node.ui === "characterModelSet")
        return <CharacterModelSetInput id={id} value={value} onChange={onChange} />;
      if (node.ui === "weekdays")
        return <WeekdaysInput id={id} value={value} onChange={onChange} />;
      if (node.item.kind === "enum")
        return <EnumSetInput id={id} item={node.item} value={value} onChange={onChange} />;
      return <ListInput id={id} node={node} value={value} onChange={onChange} expand={expand} />;

    case "unsupported":
      return <code className="text-field/70">{JSON.stringify(value)}</code>;
  }
}
