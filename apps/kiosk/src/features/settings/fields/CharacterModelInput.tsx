import { useContext } from "react";
import { DraftValues } from "../draft";
import type { FieldNode } from "../schemaForm";
import { ListInput } from "./ListInput";
import { weekdaysLabel } from "./WeekdaysInput";

type ArrayNode = Extract<FieldNode, { kind: "array" }>;

interface ModelEntry {
  id: string;
  name: string;
}

interface ListProps {
  id: string;
  node: ArrayNode;
  value: unknown;
  onChange: (value: unknown) => void;
  expand?: boolean;
}

const isModel = (value: unknown): value is ModelEntry =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ModelEntry).id === "string" &&
  typeof (value as ModelEntry).name === "string";

/** 画面に出ている(保存前を含む)モデルの一覧 */
export function useDraftModels(): ModelEntry[] {
  const draft = useContext(DraftValues);
  const models = draft("character.models");
  return Array.isArray(models) ? models.filter(isModel) : [];
}

const chip =
  "cursor-pointer rounded-[3px] border border-field/35 px-5 py-2.5 transition-colors has-checked:border-field has-checked:bg-field has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-field";

/** モデルの ID を 1 つ選ぶ(character.model)。選択肢は、いま画面にあるモデルの一覧 */
export function CharacterModelSelect(props: {
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { id, value, onChange } = props;
  const models = useDraftModels();
  const missing = typeof value === "string" && !models.some((m) => m.id === value);
  return (
    <div className="grid gap-2">
      <div id={id} role="radiogroup" className="flex flex-wrap gap-2">
        {models.map((model) => (
          <label key={model.id} className={chip}>
            <input
              type="radio"
              name={id}
              value={model.id}
              checked={value === model.id}
              onChange={() => onChange(model.id)}
              className="sr-only"
            />
            {model.name}
          </label>
        ))}
      </div>
      {missing && (
        <p className="text-base text-field/70">
          「{String(value)}」はモデルの一覧にないので、一覧の最初のモデルを使います
        </p>
      )}
    </div>
  );
}

/** 使われていない ID を作る(model-2、model-3…) */
function freshId(items: unknown[]) {
  const used = new Set(items.filter(isModel).map((m) => m.id));
  let n = items.length + 1;
  while (used.has(`model-${n}`)) n += 1;
  return `model-${n}`;
}

/** たたんだモデルの見出しの下に出す、大きさ・速さ・声・ファイル */
function modelSummary(item: unknown) {
  const model = (item ?? {}) as Record<string, unknown>;
  const voice = model.ownVoice === true ? "このモデルの声" : "読み上げの声";
  return `身長 ${String(model.height)} · 歩く速さ ${String(model.walkSpeed)} · ${voice} · ${String(model.url)}`;
}

/** キャラクタのモデルの一覧(character.models) */
export function CharacterModelsInput(props: ListProps) {
  const { node } = props;
  return (
    <ListInput
      {...props}
      newItem={(items) => ({
        ...(node.itemDefault as object),
        id: freshId(items),
        name: `モデル ${items.length + 1}`,
      })}
      labelOf={(item, index) => (isModel(item) ? `${item.name}(${item.id})` : `${index + 1} 件目`)}
      summaryOf={modelSummary}
    />
  );
}

/** モデルの ID を複数選ぶ(切り替えのルールの「出すモデル」)。並びはモデルの一覧の順 */
export function CharacterModelSetInput(props: {
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { id, value, onChange } = props;
  const models = useDraftModels();
  const chosen = Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
  const missing = chosen.filter((v) => !models.some((m) => m.id === v));
  const toggle = (modelId: string) => {
    const next = new Set(chosen);
    if (next.has(modelId)) next.delete(modelId);
    else next.add(modelId);
    // 一覧にない ID は勝手に消さず、後ろに残す(一覧に戻せばまた使える)
    onChange([
      ...models.filter((m) => next.has(m.id)).map((m) => m.id),
      ...missing.filter((v) => next.has(v)),
    ]);
  };
  return (
    <div className="grid gap-2">
      <fieldset id={id} className="flex min-w-0 flex-wrap gap-2">
        {models.map((model) => (
          <label key={model.id} className={chip}>
            <input
              type="checkbox"
              checked={chosen.includes(model.id)}
              onChange={() => toggle(model.id)}
              className="sr-only"
            />
            {model.name}
          </label>
        ))}
      </fieldset>
      {missing.length > 0 && (
        <p className="text-base text-field/70">
          「{missing.join("」「")}」はモデルの一覧にないので飛ばします
        </p>
      )}
    </div>
  );
}

interface RuleEntry {
  scene?: unknown;
  days?: unknown;
  from?: unknown;
  to?: unknown;
  models?: unknown;
  rotation?: unknown;
  rotationMinutes?: unknown;
}

/** 複数のモデルを出すルールの、交代のしかた(1 つだけなら書かない) */
function ruleSummary(value: unknown) {
  const rule = (value ?? {}) as RuleEntry;
  const count = Array.isArray(rule.models) ? rule.models.length : 0;
  if (count < 2) return "";
  return rule.rotation === "daily"
    ? `${count} つを日替わりで交代`
    : `${count} つを ${String(rule.rotationMinutes)} 分ごとに交代`;
}

/** キャラクタのモデルを切り替えるルールの一覧(character.rules)。見出しにルールの中身を短く書く */
export function CharacterRulesInput(props: ListProps) {
  const { node } = props;
  const models = useDraftModels();
  const item = node.item.kind === "object" ? node.item : null;
  const sceneNode = item?.children.find((c) => c.name === "scene")?.node;
  const sceneLabel = (scene: unknown) =>
    sceneNode?.kind === "enum"
      ? (sceneNode.options.find((o) => o.value === scene)?.label ?? String(scene))
      : String(scene);
  const modelName = (id: unknown) => models.find((m) => m.id === id)?.name ?? String(id);

  const labelOf = (value: unknown, index: number) => {
    const rule = (value ?? {}) as RuleEntry;
    const days = Array.isArray(rule.days) ? rule.days.filter((d) => typeof d === "number") : [];
    const hours = rule.from === rule.to ? "一日中" : `${String(rule.from)}〜${String(rule.to)}`;
    const names = Array.isArray(rule.models) ? rule.models.map(modelName).join("・") : "";
    return `${index + 1}. ${sceneLabel(rule.scene)} · ${weekdaysLabel(days)} · ${hours} → ${names || "モデルなし"}`;
  };

  return (
    <ListInput
      {...props}
      newItem={() => ({
        ...(node.itemDefault as object),
        models: models[0] ? [models[0].id] : [],
      })}
      labelOf={labelOf}
      summaryOf={ruleSummary}
    />
  );
}
