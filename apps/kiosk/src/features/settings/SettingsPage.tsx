import {
  DEFAULT_SETTINGS,
  getSettingValue,
  type SettingKey,
  type SettingsErrors,
} from "@acs/contracts";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { sound } from "../sound/sound";
import { AboutPanel } from "./AboutPanel";
import { DraftValues } from "./draft";
import { FieldInput } from "./fields/FieldInput";
import { useSettingsContext } from "./SettingsProvider";
import { type FormField, formSections } from "./schemaForm";

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 設定画面。項目はすべて packages/contracts のスキーマから自動で並ぶ。
 * 変更は下書きに溜め、「保存」でまとめて送る。
 */
export function SettingsPage() {
  const { snapshot, loadError, connection, save } = useSettingsContext();
  const [activeSection, setActiveSection] = useState(formSections[0]?.key);
  /** 編集中の値(キー → 値)。保存されるまでサーバーには送らない */
  const [draft, setDraft] = useState<Partial<Record<SettingKey, unknown>>>({});
  /** 初期値に戻す予定のキー */
  const [resets, setResets] = useState<Set<SettingKey>>(new Set());
  const [errors, setErrors] = useState<SettingsErrors>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 保存していない変更があるのに「キオスクに戻る」を押した */
  const [leaving, setLeaving] = useState(false);
  const navigate = useNavigate();

  const dirtyCount = Object.keys(draft).length + resets.size;

  // 効果音の試し聞きは、画面を離れたら保存されている設定に戻す
  useEffect(() => () => sound.endPreview(), []);
  const section = useMemo(
    () => formSections.find((s) => s.key === activeSection) ?? formSections[0],
    [activeSection],
  );

  if (!snapshot) {
    return (
      <div className="grid h-full place-items-center text-haze">
        {loadError ? `設定を読み込めませんでした: ${loadError}` : "読み込み中…"}
      </div>
    );
  }

  const displayedValue = (key: SettingKey) => {
    if (key in draft) return draft[key];
    if (resets.has(key)) return getSettingValue(DEFAULT_SETTINGS, key);
    return getSettingValue(snapshot.values, key);
  };

  const isOverridden = (key: SettingKey) =>
    !resets.has(key) &&
    (key in draft
      ? !sameValue(draft[key], getSettingValue(DEFAULT_SETTINGS, key))
      : snapshot.overridden.includes(key));

  /** 効果音の項目を変えたら、その値で鳴らしてみる */
  const previewSound = (key: SettingKey, value: unknown) => {
    if (!key.startsWith("sound.")) return;
    const fields = Object.keys(DEFAULT_SETTINGS.sound).map((field) => {
      const k = `sound.${field}` as SettingKey;
      return [field, k === key ? value : displayedValue(k)];
    });
    sound.preview(Object.fromEntries(fields));
  };

  const change = (key: SettingKey, value: unknown) => {
    setNotice(null);
    setLeaving(false);
    previewSound(key, value);
    setResets((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setDraft((prev) => {
      const next = { ...prev };
      if (sameValue(value, getSettingValue(snapshot.values, key))) delete next[key];
      else next[key] = value;
      return next;
    });
  };

  const resetToDefault = (key: SettingKey) => {
    setNotice(null);
    previewSound(key, getSettingValue(DEFAULT_SETTINGS, key));
    setDraft((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (snapshot.overridden.includes(key)) setResets((prev) => new Set(prev).add(key));
  };

  const discard = () => {
    sound.endPreview();
    setDraft({});
    setResets(new Set());
    setErrors({});
    setNotice(null);
  };

  const submit = async () => {
    setSaving(true);
    try {
      const result = await save({ set: draft, reset: [...resets] });
      if (result.ok) {
        discard();
        setNotice("保存しました");
      } else {
        setErrors(result.errors);
        // エラーのある項目が入っているセクションへ移動する
        const firstKey = Object.keys(result.errors)[0];
        const target = formSections.find((s) => s.fields.some((f) => f.key === firstKey));
        if (target) setActiveSection(target.key);
      }
    } catch (error) {
      setErrors({ _: String(error) });
    } finally {
      setSaving(false);
    }
  };

  const sectionHasChanges = (key: string) =>
    formSections
      .find((s) => s.key === key)
      ?.fields.some((f) => f.key in draft || resets.has(f.key) || f.key in errors);

  return (
    <div className="on-paper flex h-full flex-col bg-paper text-field">
      <header className="flex items-center gap-8 border-b border-field/20 px-12 py-5">
        <Link
          to="/kiosk"
          className="btn px-5 py-2"
          onClick={(event) => {
            // 保存していない変更があれば、黙って捨てずに確かめる
            if (dirtyCount === 0) return;
            event.preventDefault();
            setLeaving(true);
          }}
        >
          キオスクに戻る
        </Link>
        <h1 className="display text-4xl font-light">設定</h1>
        {leaving && dirtyCount > 0 ? (
          <div className="ml-auto flex items-center gap-4" role="alert">
            <p className="font-medium text-warn-ink">
              保存していない変更が {dirtyCount} 件あります。捨てて戻りますか
            </p>
            <button
              type="button"
              data-sound="back"
              onClick={() => {
                discard();
                navigate("/kiosk");
              }}
              className="btn px-5 py-2"
            >
              捨てて戻る
            </button>
            <button
              type="button"
              onClick={() => setLeaving(false)}
              className="btn btn-solid px-5 py-2"
            >
              設定を続ける
            </button>
          </div>
        ) : (
          connection !== "open" && (
            <p className="ml-auto font-medium text-warn-ink">
              サーバーとの接続が切れています。保存はつながってからにしてください
            </p>
          )
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="w-72 shrink-0 overflow-y-auto border-r border-field/20 py-6">
          {formSections.map((s) => {
            const active = s.key === section?.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setActiveSection(s.key)}
                aria-current={active ? "page" : undefined}
                className={`flex w-full items-center justify-between px-12 py-3.5 text-left text-lg transition-colors ${
                  active ? "bg-field text-paper" : "hover:bg-field/8"
                }`}
              >
                {s.title}
                {sectionHasChanges(s.key) && (
                  <span className={`text-sm ${active ? "text-paper/80" : "text-field/70"}`}>
                    変更あり
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto px-14 py-10">
          <DraftValues value={displayedValue}>
            {section && (
              <div key={section.key} className="max-w-5xl motion-safe:animate-fade">
                <h2 className="display text-5xl font-light">{section.title}</h2>
                {section.description && (
                  <p className="mt-3 text-lg text-field/70">{section.description}</p>
                )}
                <div className="mt-8">
                  {section.fields.map((field) => (
                    <FieldRow
                      key={field.key}
                      field={field}
                      value={displayedValue(field.key)}
                      dirty={field.key in draft || resets.has(field.key)}
                      overridden={isOverridden(field.key)}
                      error={errors[field.key]}
                      onChange={(value) => change(field.key, value)}
                      onReset={() => resetToDefault(field.key)}
                    />
                  ))}
                </div>
                {section.key === "system" && <AboutPanel settings={snapshot.values} />}
              </div>
            )}
          </DraftValues>
        </main>
      </div>

      <footer className="flex items-center justify-end gap-4 border-t border-field/20 px-12 py-4">
        {errors._ && <p className="mr-auto font-medium text-warn-ink">{errors._}</p>}
        {notice && dirtyCount === 0 && <p className="mr-auto font-medium">{notice}</p>}
        {dirtyCount > 0 && <p className="text-field/70">{dirtyCount} 件の変更</p>}
        <button
          type="button"
          onClick={discard}
          disabled={dirtyCount === 0 || saving}
          className="btn"
        >
          変更を取り消す
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={dirtyCount === 0 || saving}
          className="btn btn-solid px-10"
        >
          {saving ? "保存しています" : "保存する"}
        </button>
      </footer>
    </div>
  );
}

function FieldRow(props: {
  field: FormField;
  value: unknown;
  dirty: boolean;
  overridden: boolean;
  error?: string;
  onChange: (value: unknown) => void;
  onReset: () => void;
}) {
  const { field, value, dirty, overridden, error, onChange, onReset } = props;
  return (
    <section className="relative grid gap-4 border-t border-dotted border-field/30 py-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-10">
      {/* 未保存の変更がある項目は、左端に線を引く */}
      {dirty && (
        <span aria-hidden="true" className="absolute top-6 bottom-6 -left-5 w-[3px] bg-field" />
      )}
      <div>
        <label htmlFor={field.key} className="text-lg font-medium">
          {field.node.title}
        </label>
        {field.node.description && <p className="mt-1 text-field/70">{field.node.description}</p>}
        {overridden && (
          <button
            type="button"
            onClick={onReset}
            className="mt-2 text-sm text-field/70 underline underline-offset-4 hover:text-field"
          >
            初期値に戻す
          </button>
        )}
      </div>
      <div className="min-w-0 self-center">
        <FieldInput id={field.key} node={field.node} value={value} onChange={onChange} />
        {error && <p className="mt-2 font-medium text-warn-ink">{error}</p>}
      </div>
    </section>
  );
}
