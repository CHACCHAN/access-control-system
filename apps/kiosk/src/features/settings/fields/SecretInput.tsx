import { getSettingValue, isSettingKey, SECRET_MASK } from "@acs/contracts";
import { useEffect, useRef, useState } from "react";
import { useSettingsContext } from "../SettingsProvider";

interface Props {
  /** 最上位の項目では設定のキーと同じ(SettingsPage の FieldRow がそう渡す) */
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
}

/**
 * 秘密の値(API トークンなど)の入力。サーバーは本当の値を送らず、入っていれば SECRET_MASK を送る。
 * 値は SECRET_MASK のまま(=今の値を残す)、新しい文字列(=入れ替える)、空(=消す)のどれかにする。
 */
export function SecretInput({ id, value, onChange }: Props) {
  const { snapshot } = useSettingsContext();
  const saved = snapshot && isSettingKey(id) ? getSettingValue(snapshot.values, id) : undefined;
  /** 保存してある値があるか */
  const stored = saved === SECRET_MASK;

  // 「新しい値に替える」を押したときの設定を覚える。保存して設定が替わったら入力をやめる
  const [editingFor, setEditingFor] = useState<object | null>(null);
  const editing = editingFor !== null && editingFor === snapshot;
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const keep = () => {
    setEditingFor(null);
    onChange(SECRET_MASK);
  };

  // 項目名のラベル(htmlFor)は、今の状態を書いた <output> に向ける。ボタンに向けると、ボタンの名前が項目名に替わってしまう
  if (stored && value === SECRET_MASK && !editing) {
    return (
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <output id={id} className="flex items-center gap-3 font-medium">
            <span aria-hidden="true" className="tracking-[0.25em] text-field/55">
              ••••••••
            </span>
            設定済み
          </output>
          <button type="button" className="btn" onClick={() => setEditingFor(snapshot)}>
            新しい値に替える
          </button>
          <button type="button" className="btn" onClick={() => onChange("")}>
            消す
          </button>
        </div>
        <p className="text-field/70">保存してある値は、この画面にも出しません</p>
      </div>
    );
  }

  if (stored && value === "" && !editing) {
    return (
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <output id={id} className="font-medium">
          保存すると、今の値を消します
        </output>
        <button type="button" className="btn" onClick={keep}>
          消すのをやめる
        </button>
      </div>
    );
  }

  const text = typeof value === "string" && value !== SECRET_MASK ? value : "";
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          id={id}
          type="password"
          value={text}
          // 保存してある値があるときは、空のままなら今の値を残す(消すのは「消す」ボタンだけ)
          onChange={(e) => onChange(e.target.value === "" && stored ? SECRET_MASK : e.target.value)}
          autoComplete="new-password"
          spellCheck={false}
          placeholder={stored ? "新しい値" : undefined}
          className="field max-w-2xl flex-1"
        />
        {stored && (
          <button type="button" className="btn" onClick={keep}>
            替えるのをやめる
          </button>
        )}
      </div>
      {stored && (
        <p className="text-field/70">
          {text ? "保存すると、今の値と入れ替わります" : "空のままなら、今の値を残します"}
        </p>
      )}
    </div>
  );
}
