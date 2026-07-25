import type { Dispatch, SetStateAction } from "react";
import { MAX_EXTERNAL_SITES, type AppSettings, type ExternalSite } from "@/shared/hooks/useSettings";
import { CloseIcon } from "@/shared/ui/icons";
import { INPUT_CLASS, MONO_INPUT_CLASS } from "../fields";

interface ExternalSitesFieldProps {
  draft: AppSettings;
  setDraft: Dispatch<SetStateAction<AppSettings>>;
}

// 追加ボタンの控えめな破線スタイル
const ADD_BUTTON_CLASS =
  "rounded-lg border border-dashed border-slate-300 px-4 py-2 text-xs font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/15 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400";

const REMOVE_BUTTON_CLASS =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-500 transition hover:border-rose-400/60 hover:text-rose-500 dark:border-white/10 dark:text-slate-400 dark:hover:border-rose-400/50 dark:hover:text-rose-400";

/**
 * 設定(API接続)の「外部サイト」編集フィールド。
 * サイトごとに表示名・URLを編集できる(ネイティブWebviewで直接開くため、
 * HTTPヘッダーの付与はできない → docs/ui/screens.md)。
 * 幅の配分は grid 側で行う(INPUT_CLASS の w-full と行内の幅指定を
 * 1要素に共存させると Tailwind の幅ユーティリティが競合するため)。
 */
export function ExternalSitesField({ draft, setDraft }: ExternalSitesFieldProps) {
  function updateSite(index: number, patch: Partial<ExternalSite>) {
    setDraft((d) => ({
      ...d,
      externalSites: d.externalSites.map((site, i) =>
        i === index ? { ...site, ...patch } : site,
      ),
    }));
  }

  function removeSite(index: number) {
    setDraft((d) => ({
      ...d,
      externalSites: d.externalSites.filter((_, i) => i !== index),
    }));
  }

  function addSite() {
    setDraft((d) => {
      if (d.externalSites.length >= MAX_EXTERNAL_SITES) return d;
      return {
        ...d,
        externalSites: [...d.externalSites, { name: "", url: "" }],
      };
    });
  }

  return (
    <div className="space-y-3">
      {draft.externalSites.map((site, index) => (
        <div
          key={index}
          className="grid grid-cols-[9rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-white/10 dark:bg-slate-950/40"
        >
          <input
            type="text"
            value={site.name}
            onChange={(e) => updateSite(index, { name: e.target.value })}
            placeholder="表示名"
            aria-label={`外部サイト${index + 1}の表示名`}
            className={INPUT_CLASS}
          />
          <input
            type="text"
            value={site.url}
            onChange={(e) => updateSite(index, { url: e.target.value })}
            placeholder="https://portal.example.com"
            aria-label={`外部サイト${index + 1}のURL`}
            spellCheck={false}
            className={MONO_INPUT_CLASS}
          />
          <button
            type="button"
            onClick={() => removeSite(index)}
            aria-label={`外部サイト${index + 1}を削除`}
            className={REMOVE_BUTTON_CLASS}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={addSite}
        disabled={draft.externalSites.length >= MAX_EXTERNAL_SITES}
        className={ADD_BUTTON_CLASS}
      >
        + サイトを追加
      </button>
    </div>
  );
}
