import type { Dispatch, SetStateAction } from "react";
import {
  REQUIRED_MEMBER_PLACEHOLDERS,
  REQUIRED_SOCKET_PLACEHOLDERS,
  type AppSettings,
  type MemberCardSlots,
} from "@/shared/hooks/useSettings";
import { isValidJsonTemplate } from "@/shared/lib/apiBodyTemplate";
import { collectPlaceholders, validateResponseTemplate } from "@/shared/lib/apiResponseTemplate";
import { BracesIcon } from "@/shared/ui/icons";
import { Field, INPUT_CLASS, SectionHeader, SettingsCard, TEXTAREA_CLASS } from "../fields";

interface SectionProps {
  draft: AppSettings;
  setDraft: Dispatch<SetStateAction<AppSettings>>;
}

// メンバーカードのどのスロットに、テンプレートで取り出したどの値を出すか。
const CARD_SLOTS: { key: keyof MemberCardSlots; label: string; hint: string }[] = [
  { key: "title", label: "主表示", hint: "カード中央の大きい文字" },
  { key: "subtitle", label: "副表示", hint: "その下の小さい文字" },
  { key: "badge", label: "バッジ", hint: "右上の小さなラベル" },
  { key: "icon", label: "アイコン画像URL", hint: "画像が無ければ主表示の先頭1文字" },
];

export function ApiBodySection({ draft, setDraft }: SectionProps) {
  const descriptorValid = isValidJsonTemplate(draft.descriptorBodyTemplate);
  const attendanceValid = isValidJsonTemplate(draft.attendanceBodyTemplate);
  const memberError = validateResponseTemplate(
    draft.memberResponseTemplate,
    REQUIRED_MEMBER_PLACEHOLDERS,
    { requireList: true },
  );
  const socketError = validateResponseTemplate(
    draft.socketPayloadTemplate,
    REQUIRED_SOCKET_PLACEHOLDERS,
  );
  // カードのスロットで選べるのは、GETテンプレートで実際に取り出している値だけ。
  const memberPlaceholders = collectPlaceholders(draft.memberResponseTemplate);

  return (
    <SettingsCard>
      <SectionHeader
        icon={BracesIcon}
        eyebrow="REQUEST BODY"
        title="APIボディ"
        description="送受信するJSONのテンプレート。送信は {{値}} の位置へ実値が入り、受信は {{値}} を置いた位置から読み取ります"
      />

      <div className="space-y-6">
        <div>
          <div className="flex items-center justify-between">
            <label
              htmlFor="member-response-template"
              className="text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              メンバー取得 (GET) の応答
            </label>
            <ValidityBadge error={memberError} />
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-cyan-600/70 dark:text-cyan-400/60">
            {"{{username}}  {{name}}  {{status}}  {{iconUrl}}  {{descriptor}}"}
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
            受け取るJSONと同じ形を書き、読み取りたい位置へ
            <code className="font-mono">{"{{値}}"}</code>
            を置きます。配列は<strong>要素1件分だけ</strong>書くと、その位置が一覧本体になります。
            表示専用の値(所属など)を独自の名前で追加すると、下のカード割り当てで選べます
          </p>
          <textarea
            id="member-response-template"
            value={draft.memberResponseTemplate}
            onChange={(e) => setDraft((d) => ({ ...d, memberResponseTemplate: e.target.value }))}
            spellCheck={false}
            className={`${TEXTAREA_CLASS} mt-1.5 h-44 ${
              memberError
                ? "border-rose-400 dark:border-rose-500/50"
                : "border-slate-200 dark:border-white/10"
            }`}
          />
        </div>

        <div className="border-t border-dashed border-slate-200 pt-5 dark:border-white/10">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            メンバーカードの表示項目
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
            上のテンプレートで取り出した値を、一覧カードのどこに出すか割り当てます(「表示しない」で非表示)
          </p>
          {/* OS標準のプルダウン(select)はダークテーマで白く塗り潰されて読めなく
              なるため、ジェスチャー割り当てと同じくボタン選択式にする。 */}
          <div className="mt-2 space-y-3">
            {CARD_SLOTS.map(({ key, label, hint }) => {
              const current = draft.memberCardSlots[key];
              // テンプレートから消された値が選ばれたままでも選択を失わないよう、
              // 現在値が候補に無ければ末尾へ補う。
              const choices = memberPlaceholders.includes(current)
                ? memberPlaceholders
                : [...memberPlaceholders, ...(current === "" ? [] : [current])];
              return (
                <div
                  key={key}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-white/10 dark:bg-slate-950/40"
                >
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
                    {hint}
                  </p>
                  <div
                    className="mt-2 flex flex-wrap gap-1.5"
                    role="radiogroup"
                    aria-label={label}
                  >
                    <SlotChoice
                      label="表示しない"
                      active={current === ""}
                      missing={false}
                      onSelect={() =>
                        setDraft((d) => ({
                          ...d,
                          memberCardSlots: { ...d.memberCardSlots, [key]: "" },
                        }))
                      }
                    />
                    {choices.map((placeholder) => (
                      <SlotChoice
                        key={placeholder}
                        label={placeholder}
                        active={current === placeholder}
                        missing={!memberPlaceholders.includes(placeholder)}
                        onSelect={() =>
                          setDraft((d) => ({
                            ...d,
                            memberCardSlots: { ...d.memberCardSlots, [key]: placeholder },
                          }))
                        }
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="border-t border-dashed border-slate-200 pt-5 dark:border-white/10">
          <div className="flex items-center justify-between">
            <label
              htmlFor="descriptor-body-template"
              className="text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              顔特徴ベクトル登録 (POST)
            </label>
            <ValidityBadge error={descriptorValid ? null : "正しいJSONではありません"} />
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-cyan-600/70 dark:text-cyan-400/60">
            {"{{username}}  {{descriptor}}"}
          </p>
          <textarea
            id="descriptor-body-template"
            value={draft.descriptorBodyTemplate}
            onChange={(e) => setDraft((d) => ({ ...d, descriptorBodyTemplate: e.target.value }))}
            spellCheck={false}
            className={`${TEXTAREA_CLASS} mt-1.5 h-28 ${
              descriptorValid
                ? "border-slate-200 dark:border-white/10"
                : "border-rose-400 dark:border-rose-500/50"
            }`}
          />
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label
              htmlFor="attendance-body-template"
              className="text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              在室状況更新 (POST)
            </label>
            <ValidityBadge error={attendanceValid ? null : "正しいJSONではありません"} />
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-cyan-600/70 dark:text-cyan-400/60">
            {"{{username}}  {{name}}  {{status}}"}
          </p>
          <textarea
            id="attendance-body-template"
            value={draft.attendanceBodyTemplate}
            onChange={(e) => setDraft((d) => ({ ...d, attendanceBodyTemplate: e.target.value }))}
            spellCheck={false}
            className={`${TEXTAREA_CLASS} mt-1.5 h-28 ${
              attendanceValid
                ? "border-slate-200 dark:border-white/10"
                : "border-rose-400 dark:border-rose-500/50"
            }`}
          />
        </div>

        <div className="border-t border-dashed border-slate-200 pt-5 dark:border-white/10">
          <Field
            label="Socket.IO のイベント名"
            htmlFor="socket-event-name"
            hint="このイベント名で受信したペイロードを、下のテンプレートで読み取って一覧へ即時反映します(読み取れない場合は一覧を再取得します)"
          >
            <input
              id="socket-event-name"
              type="text"
              value={draft.socketEventName}
              onChange={(e) => setDraft((d) => ({ ...d, socketEventName: e.target.value }))}
              placeholder="statusUpdated"
              spellCheck={false}
              className={`${INPUT_CLASS} font-mono`}
            />
          </Field>

          <div className="mt-4">
            <div className="flex items-center justify-between">
              <label
                htmlFor="socket-payload-template"
                className="text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Socket.IO 更新通知のペイロード
              </label>
              <ValidityBadge error={socketError} />
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-cyan-600/70 dark:text-cyan-400/60">
              {"{{username}}  {{status}}"}
            </p>
            <textarea
              id="socket-payload-template"
              value={draft.socketPayloadTemplate}
              onChange={(e) => setDraft((d) => ({ ...d, socketPayloadTemplate: e.target.value }))}
              spellCheck={false}
              className={`${TEXTAREA_CLASS} mt-1.5 h-28 ${
                socketError
                  ? "border-rose-400 dark:border-rose-500/50"
                  : "border-slate-200 dark:border-white/10"
              }`}
            />
          </div>
        </div>
      </div>
    </SettingsCard>
  );
}

/**
 * カードのスロットへ割り当てる値を選ぶボタン。`missing` はテンプレートから
 * 消えた値がまだ選ばれている状態で、直せるよう警告色で残す。
 */
function SlotChoice({
  label,
  active,
  missing,
  onSelect,
}: {
  label: string;
  active: boolean;
  missing: boolean;
  onSelect: () => void;
}) {
  const base = "rounded-lg border px-3 py-1.5 font-mono text-xs font-medium transition";
  const state = active
    ? missing
      ? "border-rose-400 bg-rose-500/10 text-rose-600 ring-1 ring-rose-400/40 dark:text-rose-300"
      : "border-cyan-500/60 bg-cyan-500/10 text-cyan-700 ring-1 ring-cyan-500/40 dark:border-cyan-400/50 dark:text-cyan-300 dark:ring-cyan-400/40"
    : "border-slate-300 text-slate-500 hover:border-slate-400 hover:text-slate-700 dark:border-white/10 dark:text-slate-400 dark:hover:border-white/25 dark:hover:text-slate-200";

  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onSelect}
      title={missing ? "テンプレートにありません" : undefined}
      className={`${base} ${state}`}
    >
      {label}
      {missing && <span className="ml-1 not-italic">(なし)</span>}
    </button>
  );
}

function ValidityBadge({ error }: { error: string | null }) {
  return error === null ? (
    <span className="font-mono text-[10px] uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
      ● valid
    </span>
  ) : (
    <span className="font-mono text-[10px] tracking-wider text-rose-500">● {error}</span>
  );
}
