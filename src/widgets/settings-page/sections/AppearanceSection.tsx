import type { Dispatch, SetStateAction } from "react";
import {
  type AccentColor,
  type AppSettings,
  type AppearanceSettings,
  type BackgroundPattern,
  type MemberCardStyle,
  type MemberListLayout,
} from "@/shared/hooks/useSettings";
import { PaletteIcon } from "@/shared/ui/icons";
import { Field, SectionHeader, SettingsCard, ToggleField } from "../fields";

interface SectionProps {
  draft: AppSettings;
  setDraft: Dispatch<SetStateAction<AppSettings>>;
}

// スウォッチ表示用の代表色(各パレットの 500)。実際の適用は App.css の
// :root[data-accent=...] が行うため、ここは見本表示のみに使う。
const ACCENT_OPTIONS: { value: AccentColor; label: string; swatch: string }[] = [
  { value: "cyan", label: "シアン", swatch: "#06b6d4" },
  { value: "blue", label: "ブルー", swatch: "#3b82f6" },
  { value: "emerald", label: "エメラルド", swatch: "#10b981" },
  { value: "violet", label: "バイオレット", swatch: "#8b5cf6" },
  { value: "rose", label: "ローズ", swatch: "#f43f5e" },
  { value: "amber", label: "アンバー", swatch: "#f59e0b" },
];

const PATTERN_OPTIONS: { value: BackgroundPattern; label: string; previewClass: string }[] = [
  { value: "grid", label: "グリッド", previewClass: "cyber-grid" },
  { value: "dots", label: "ドット", previewClass: "cyber-dots" },
  { value: "diagonal", label: "斜線", previewClass: "cyber-diagonal" },
  { value: "circuit", label: "回路(動)", previewClass: "cyber-circuit" },
  { value: "signal", label: "信号(動)", previewClass: "cyber-signal" },
  { value: "none", label: "なし", previewClass: "" },
];

const LAYOUT_OPTIONS: { value: MemberListLayout; label: string; hint: string }[] = [
  { value: "grid", label: "グリッド", hint: "2列のカード(既定)" },
  { value: "compact", label: "コンパクト", hint: "3列の小さめカード" },
  { value: "list", label: "リスト", hint: "1列の横長リスト" },
];

// カード1枚の見た目。previewClass は設定画面の見本表示用で、実際の適用は
// MemberCard.tsx の CARD_STYLE_CLASS が行う(両方を変えること)。
const CARD_STYLE_OPTIONS: {
  value: MemberCardStyle;
  label: string;
  hint: string;
  previewClass: string;
}[] = [
  {
    value: "status",
    label: "ステータス色",
    hint: "在室状況で色が変わる(既定)",
    previewClass:
      "border-emerald-400/40 bg-linear-to-br from-emerald-500/20 via-emerald-500/5 to-white/60 dark:border-emerald-400/30 dark:from-emerald-500/25 dark:to-slate-900/60",
  },
  {
    value: "solid",
    label: "ソリッド",
    hint: "単色の塗り",
    previewClass: "border-transparent bg-slate-100 dark:bg-slate-800/70",
  },
  {
    value: "outline",
    label: "アウトライン",
    hint: "枠線のみ",
    previewClass: "border-slate-300 bg-transparent dark:border-white/15",
  },
  {
    value: "minimal",
    label: "ミニマル",
    hint: "枠線も塗りもなし",
    previewClass: "border-transparent bg-transparent",
  },
  {
    value: "glass",
    label: "グラス",
    hint: "すりガラス風",
    previewClass: "border-white/40 bg-white/50 backdrop-blur-md dark:border-white/10 dark:bg-white/5",
  },
];

const PANEL_BG_FIELDS: {
  key: "memberPanelBg" | "authPanelBg" | "registerPanelBg";
  label: string;
  hint: string;
}[] = [
  {
    key: "memberPanelBg",
    label: "左パネル(メンバー一覧)の背景色",
    hint: "トップ画面左側の背景を任意の色にします。未設定はテーマの既定色",
  },
  {
    key: "authPanelBg",
    label: "右パネル(顔認証)の背景色",
    hint: "トップ画面右側の背景を任意の色にします。未設定はテーマの既定色",
  },
  {
    key: "registerPanelBg",
    label: "顔登録画面の背景色",
    hint: "顔登録中に左パネルへ表示される登録フォームの背景色。未設定はテーマの既定色",
  },
];

export function AppearanceSection({ draft, setDraft }: SectionProps) {
  function setAppearance<K extends keyof AppearanceSettings>(
    key: K,
    value: AppearanceSettings[K],
  ) {
    setDraft((d) => ({ ...d, appearance: { ...d.appearance, [key]: value } }));
  }

  return (
    <SettingsCard>
      <SectionHeader
        icon={PaletteIcon}
        eyebrow="APPEARANCE"
        title="デザイン"
        description="アクセントカラー・背景・メンバー一覧の並べ方をカスタマイズします(保存前でも画面にプレビューされます)"
      />

      <div className="space-y-7">
        <div>
          <p className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            アクセントカラー
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
            ボタン・見出し・グローなどアプリ全体の差し色が切り替わります
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {ACCENT_OPTIONS.map(({ value, label, swatch }) => {
              const active = draft.appearance.accentColor === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAppearance("accentColor", value)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    active
                      ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:border-cyan-400/50 dark:text-cyan-300"
                      : "border-slate-300 text-slate-600 hover:border-slate-400 dark:border-white/10 dark:text-slate-300 dark:hover:border-white/25"
                  }`}
                >
                  <span
                    className="h-4 w-4 rounded-full shadow-inner"
                    style={{ backgroundColor: swatch }}
                  />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            背景パターン
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
            トップ画面に薄く敷く装飾です。回路(動)・信号(動)は右側(顔認証パネル)の背景でアニメーションします
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PATTERN_OPTIONS.map(({ value, label, previewClass }) => {
              const active = draft.appearance.backgroundPattern === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAppearance("backgroundPattern", value)}
                  className={`overflow-hidden rounded-lg border text-xs font-medium transition ${
                    active
                      ? "border-cyan-500/60 text-cyan-700 ring-1 ring-cyan-500/40 dark:border-cyan-400/50 dark:text-cyan-300"
                      : "border-slate-300 text-slate-600 hover:border-slate-400 dark:border-white/10 dark:text-slate-300 dark:hover:border-white/25"
                  }`}
                >
                  <span
                    className={`block h-12 w-full bg-slate-50 dark:bg-[#070b14] ${previewClass}`}
                  />
                  <span className="block border-t border-inherit py-1.5 text-center">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            メンバー一覧のレイアウト
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {LAYOUT_OPTIONS.map(({ value, label, hint }) => {
              const active = draft.appearance.memberListLayout === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAppearance("memberListLayout", value)}
                  className={`rounded-lg border px-3 py-2.5 text-left transition ${
                    active
                      ? "border-cyan-500/60 bg-cyan-500/10 dark:border-cyan-400/50"
                      : "border-slate-300 hover:border-slate-400 dark:border-white/10 dark:hover:border-white/25"
                  }`}
                >
                  <span
                    className={`block text-xs font-medium ${
                      active
                        ? "text-cyan-700 dark:text-cyan-300"
                        : "text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {label}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-slate-400 dark:text-slate-500">
                    {hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            メンバーカードのデザイン
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
            カード1枚の見た目です(並べ方とは独立)。カードに何を表示するかは 設定 →
            APIボディ →「メンバーカードの表示項目」で変えられます
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {CARD_STYLE_OPTIONS.map(({ value, label, hint, previewClass }) => {
              const active = draft.appearance.memberCardStyle === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAppearance("memberCardStyle", value)}
                  className={`overflow-hidden rounded-lg border text-xs font-medium transition ${
                    active
                      ? "border-cyan-500/60 text-cyan-700 ring-1 ring-cyan-500/40 dark:border-cyan-400/50 dark:text-cyan-300"
                      : "border-slate-300 text-slate-600 hover:border-slate-400 dark:border-white/10 dark:text-slate-300 dark:hover:border-white/25"
                  }`}
                >
                  {/* カードの見本(アイコン + 2行のテキストという実物と同じ構成) */}
                  <span className="flex h-16 w-full items-center justify-center bg-slate-50 p-2 dark:bg-[#070b14]">
                    <span
                      className={`flex w-full items-center gap-1.5 rounded-md border p-1.5 ${previewClass}`}
                    >
                      <span
                        className={`h-5 w-5 shrink-0 bg-linear-to-br from-cyan-500 to-indigo-500 ${
                          draft.appearance.memberCardRoundIcon ? "rounded-full" : "rounded"
                        }`}
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="block h-1.5 w-3/4 rounded-full bg-slate-400/60 dark:bg-white/25" />
                        <span className="block h-1 w-1/2 rounded-full bg-slate-400/40 dark:bg-white/15" />
                      </span>
                    </span>
                  </span>
                  <span className="block border-t border-inherit px-1 py-1.5 text-center">
                    <span className="block">{label}</span>
                    <span className="block text-[10px] text-slate-400 dark:text-slate-500">
                      {hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <ToggleField
          label="アイコンを丸くする"
          hint="メンバーカードのアイコン(画像・先頭1文字)を円形にします"
          checked={draft.appearance.memberCardRoundIcon}
          onChange={(checked) => setAppearance("memberCardRoundIcon", checked)}
        />

        {PANEL_BG_FIELDS.map(({ key, label, hint }) => (
          <Field key={key} label={label} htmlFor={`appearance-${key}`} hint={hint}>
            <div className="flex items-center gap-2">
              <input
                id={`appearance-${key}`}
                type="color"
                // 未設定時はテーマに馴染む仮の色を見せる(クリアで既定に戻る)
                value={draft.appearance[key] || "#0f172a"}
                onChange={(e) => setAppearance(key, e.target.value)}
                className="h-10 w-14 cursor-pointer rounded-lg border border-slate-300 bg-white p-1 dark:border-white/10 dark:bg-slate-900/50"
              />
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {draft.appearance[key] || "既定"}
              </span>
              {draft.appearance[key] && (
                <button
                  type="button"
                  onClick={() => setAppearance(key, "")}
                  className="ml-auto rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
                >
                  既定に戻す
                </button>
              )}
            </div>
          </Field>
        ))}
      </div>
    </SettingsCard>
  );
}
