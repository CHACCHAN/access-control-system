import { useState } from "react";
import {
  aspectLabel,
  clampSize,
  fitsWithin,
  type SizeLimits,
  sameSize,
  sizeChoices,
  sizeLimits,
  type VideoSize,
} from "../../camera/resolution";
import { type CameraInfo, type CameraState, useCamera } from "../../camera/useCamera";
import type { FieldNode } from "../schemaForm";

type ObjectNode = Extract<FieldNode, { kind: "object" }>;
type NumberNode = Extract<FieldNode, { kind: "number" }>;

const chip =
  "cursor-pointer rounded-[3px] border border-field/35 px-5 py-2.5 transition-colors has-checked:border-field has-checked:bg-field has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-field";

const times = (size: VideoSize) => `${size.width} × ${size.height}`;

const numberChild = (node: ObjectNode, name: string): NumberNode | undefined => {
  const child = node.children.find((c) => c.name === name)?.node;
  return child?.kind === "number" ? child : undefined;
};

/** カメラの状態に応じて、選べる大きさがどう決まっているかを伝える文 */
function cameraNote(state: CameraState, info: CameraInfo | null): string {
  if (!info) {
    return state === "starting"
      ? "カメラを開いています。開けたら、このカメラが出せる大きさだけを選べるようにします"
      : "カメラが映っていないので、出せる大きさを確かめられません。いまはどの大きさも選べますが、カメラが出せない大きさを保存すると、出せる近い大きさで映ります";
  }
  const name = info.label ? `いまのカメラ(${info.label})` : "いまのカメラ";
  if (!info.max) {
    return state === "live"
      ? `このブラウザはカメラが出せる最大の大きさを教えないので、どの大きさも選べます。いま届いている映像は ${times(info.actual)} です`
      : "このブラウザはカメラが出せる最大の大きさを教えないので、どの大きさも選べます";
  }
  switch (state) {
    case "live":
      return `${name}が出せるのは最大 ${times(info.max)} です。いま届いている映像は ${times(info.actual)} です`;
    case "starting":
      return `カメラを開き直しています。${name}が出せるのは最大 ${times(info.max)} です`;
    case "unavailable":
      return `カメラが映っていません。最後に映したカメラ${info.label ? `(${info.label})` : ""}が出せた最大 ${times(info.max)} までを選べるようにしています`;
  }
}

/**
 * カメラの映像の大きさ(camera.resolution)を選ぶ。
 * よく使う大きさとカメラの最大を並べ、横と縦は数値でも入れられる。
 * 選べるのは、いま(または最後に)映したカメラが出せる最大の大きさまで。
 * それより大きい値は、入力欄を離れたときに最大に直す
 */
export function CameraResolutionInput(props: {
  id: string;
  node: ObjectNode;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { id, node, value, onChange } = props;
  const { state, info } = useCamera();
  /** 横か縦の入力欄に入力中 */
  const [editing, setEditing] = useState(false);

  const widthNode = numberChild(node, "width");
  const heightNode = numberChild(node, "height");
  const schema: SizeLimits = {
    min: { width: widthNode?.min ?? 1, height: heightNode?.min ?? 1 },
    max: {
      width: widthNode?.max ?? Number.MAX_SAFE_INTEGER,
      height: heightNode?.max ?? Number.MAX_SAFE_INTEGER,
    },
  };
  const cameraMax = info?.max ?? null;
  const limits = sizeLimits(schema, cameraMax);
  const choices = sizeChoices(limits, cameraMax);

  const obj = (value ?? {}) as Partial<VideoSize>;
  const current: VideoSize = {
    width: typeof obj.width === "number" ? obj.width : Number.NaN,
    height: typeof obj.height === "number" ? obj.height : Number.NaN,
  };
  const overMax =
    cameraMax !== null &&
    Number.isFinite(current.width) &&
    Number.isFinite(current.height) &&
    !fitsWithin(current, limits.max);

  const fitted = clampSize(current, limits);
  /** 入力欄を離れたら、選べる範囲に直す */
  const fitToLimits = () => {
    setEditing(false);
    if (JSON.stringify(fitted) !== JSON.stringify(current)) onChange(fitted);
  };

  const numberInput = (name: "width" | "height", child: NumberNode | undefined) => (
    <>
      <label htmlFor={`${id}.${name}`} className="text-field/75">
        {child?.title ?? name}
      </label>
      <input
        id={`${id}.${name}`}
        type="number"
        min={limits.min[name]}
        max={limits.max[name]}
        step={child?.step ?? 1}
        value={Number.isNaN(current[name]) ? "" : current[name]}
        onChange={(e) =>
          onChange({
            ...current,
            [name]: e.target.value === "" ? Number.NaN : Number(e.target.value),
          })
        }
        onFocus={() => setEditing(true)}
        onBlur={fitToLimits}
        className="field w-32 font-figure text-xl tabular-nums"
      />
    </>
  );

  return (
    <div className="grid gap-4">
      <div id={id} role="radiogroup" aria-label={node.title} className="flex flex-wrap gap-2">
        {choices.map(({ size, isMax }) => {
          const ratio = aspectLabel(size);
          return (
            <label key={times(size)} className={chip}>
              <input
                type="radio"
                name={id}
                checked={sameSize(current, size)}
                onChange={() => onChange({ ...size })}
                className="sr-only"
              />
              <span className="font-figure tabular-nums">{times(size)}</span>
              {ratio && <span className="ml-2 text-sm opacity-70">{ratio}</span>}
              {isMax && <span className="ml-2 text-sm font-medium">最大</span>}
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {numberInput("width", widthNode)}
        <span aria-hidden="true" className="text-field/60">
          ×
        </span>
        {numberInput("height", heightNode)}
        {widthNode?.unit && <span className="text-field/70">{widthNode.unit}</span>}
      </div>

      <p className="text-field/70">{cameraNote(state, info)}</p>
      {overMax && (
        <p className="font-medium text-warn-ink">
          {editing
            ? `${times(current)} はこのカメラでは出せません。入力欄を離れると ${times(fitted)} に直します`
            : `${times(current)} はこのカメラでは出せないので、カメラが出せる近い大きさで映ります。${times(limits.max)} までの大きさを選んでください`}
        </p>
      )}
    </div>
  );
}
