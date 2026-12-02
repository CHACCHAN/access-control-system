import {
  DEFAULT_SETTINGS,
  getSettingValue,
  type SettingKey,
  type SettingsErrors,
} from "@acs/contracts";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { sound } from "../sound/sound";
import { DraftValues } from "./draft";
import {
  isAdvancedKey,
  type LayoutPage,
  layoutPages,
  pageKeys,
  pageOfKey,
  settingsLayout,
} from "./layout";
import { PageView, type RowState, SearchView } from "./SettingsContent";
import { SettingsNav } from "./SettingsNav";
import { useSettingsContext } from "./SettingsProvider";
import { formFields } from "./schemaForm";
import { searchSettings } from "./search";

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 開いていたページを覚えておく(更新のあとに画面が読み込み直されても、同じページに戻るように)。
 * 使えない環境(プライベートウィンドウなど)では、いつも最初のページを開く
 */
const PAGE_KEY = "acs.settings.page";
function savedPageId() {
  try {
    const id = sessionStorage.getItem(PAGE_KEY);
    return layoutPages.some((p) => p.id === id) ? id : null;
  } catch {
    return null;
  }
}
function savePageId(id: string) {
  try {
    sessionStorage.setItem(PAGE_KEY, id);
  } catch {
    // 覚えられなくても困らない
  }
}

/**
 * 設定画面。入力部品は packages/contracts のスキーマから自動で選び、並べ方は layout.ts で決める。
 * 左に分類ごとのページの一覧とさがす欄、右に選んだページ(またはさがした結果)を出す。
 * 変更は下書きに溜め、「保存」でまとめて送る。
 */
export function SettingsPage() {
  const { snapshot, loadError, connection, save } = useSettingsContext();
  const [activePageId, setActivePageId] = useState(() => savedPageId() ?? layoutPages[0]?.id);
  /** さがす言葉。空でなければ、ページの代わりにさがした結果を出す */
  const [query, setQuery] = useState("");
  /** 「詳しい設定」を開いたページ */
  const [openAdvanced, setOpenAdvanced] = useState<Set<string>>(new Set());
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
  const page = layoutPages.find((p) => p.id === activePageId) ?? layoutPages[0];
  const category = settingsLayout.find((c) => c.pages.includes(page as LayoutPage));
  const hits = useMemo(() => searchSettings(query, (key) => formFields.get(key)?.node), [query]);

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
        // エラーのある項目が入っているページへ移動する(詳しい設定の項目なら、そこも開く)
        const firstKey = Object.keys(result.errors)[0] ?? "";
        const target = pageOfKey(firstKey);
        if (target) openPage(target);
        if (target && isAdvancedKey(firstKey)) {
          setOpenAdvanced((prev) => new Set(prev).add(target.id));
        }
      }
    } catch (error) {
      setErrors({ _: String(error) });
    } finally {
      setSaving(false);
    }
  };

  const pageHasChanges = (target: LayoutPage) =>
    pageKeys(target).some((key) => key in draft || resets.has(key) || key in errors);

  /** ページを開く。さがしている途中なら、さがすのをやめる */
  function openPage(target: LayoutPage) {
    setActivePageId(target.id);
    savePageId(target.id);
    setQuery("");
  }

  const rows: RowState = {
    value: displayedValue,
    dirty: (key) => key in draft || resets.has(key),
    overridden: isOverridden,
    error: (key) => errors[key],
    change,
    reset: resetToDefault,
  };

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
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="設定をさがす"
          aria-label="設定をさがす"
          autoComplete="off"
          spellCheck={false}
          className="field w-96 text-lg"
        />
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
        <SettingsNav
          activePageId={query.trim() ? null : (page?.id ?? null)}
          onOpenPage={openPage}
          hasChanges={pageHasChanges}
        />

        <main className="min-w-0 flex-1 overflow-y-auto px-14 pt-10 pb-24">
          <DraftValues value={displayedValue}>
            {query.trim() ? (
              <SearchView query={query} hits={hits} rows={rows} onOpenPage={openPage} />
            ) : (
              page &&
              category && (
                <PageView
                  key={page.id}
                  category={category}
                  page={page}
                  rows={rows}
                  settings={snapshot.values}
                  advancedOpen={openAdvanced.has(page.id)}
                  onToggleAdvanced={() =>
                    setOpenAdvanced((prev) => {
                      const next = new Set(prev);
                      if (!next.delete(page.id)) next.add(page.id);
                      return next;
                    })
                  }
                />
              )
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
