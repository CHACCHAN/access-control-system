import type { Dispatch, SetStateAction } from "react";
import {
  clampExternalSiteZoom,
  EXTERNAL_SITE_ZOOM_AUTO,
  EXTERNAL_SITE_ZOOM_MAX,
  EXTERNAL_SITE_ZOOM_MIN,
  MAX_EXTERNAL_SITES,
  type AppSettings,
} from "@/shared/hooks/useSettings";
import { LinkIcon } from "@/shared/ui/icons";
import { Field, INPUT_CLASS, MONO_INPUT_CLASS, SectionHeader, SettingsCard } from "../fields";
import { ExternalSitesField } from "./ExternalSitesField";

interface SectionProps {
  draft: AppSettings;
  setDraft: Dispatch<SetStateAction<AppSettings>>;
}

// エンドポイント系の入力定義。ラベル・プレースホルダをここに集約する。
const ENDPOINTS: {
  key: "getEndpoint" | "postEndpoint" | "attendanceEndpoint" | "wsEndpoint";
  label: string;
  hint: string;
  placeholder: string;
}[] = [
  {
    key: "getEndpoint",
    label: "メンバー取得 API (GET)",
    hint: "在室者一覧を取得するエンドポイント",
    placeholder: "https://example.com/api/kiosk_device",
  },
  {
    key: "postEndpoint",
    label: "顔特徴ベクトル登録 API (POST)",
    hint: "登録した顔の embedding を送信する先",
    placeholder: "https://example.com/api/kiosk_device",
  },
  {
    key: "attendanceEndpoint",
    label: "在室状況更新 API (POST)",
    hint: "在室・外出・帰宅の状態を更新する先",
    placeholder: "https://example.com/api/kiosk_device",
  },
  {
    key: "wsEndpoint",
    label: "Socket.IO エンドポイント",
    hint: "在室状況の更新通知を受け取る Socket.IO サーバー(http/https)",
    placeholder: "https://example.com",
  },
];

export function ConnectionSection({ draft, setDraft }: SectionProps) {
  return (
    <SettingsCard>
      <SectionHeader
        icon={LinkIcon}
        eyebrow="CONNECTION"
        title="API接続"
        description="サーバーとの通信先・認証情報をまとめて設定します"
      />

      <div className="space-y-5">
        {ENDPOINTS.map(({ key, label, hint, placeholder }) => (
          <Field key={key} label={label} htmlFor={key} hint={hint}>
            <input
              id={key}
              type="text"
              value={draft[key]}
              onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
              placeholder={placeholder}
              spellCheck={false}
              className={MONO_INPUT_CLASS}
            />
          </Field>
        ))}

        <div className="border-t border-dashed border-slate-200 pt-5 dark:border-white/10">
          <Field
            label="APIトークン"
            htmlFor="api-token"
            hint="全リクエストの Authorization ヘッダーに使用します(例: Bearer xxxxx)"
          >
            <input
              id="api-token"
              type="password"
              value={draft.apiToken}
              onChange={(e) => setDraft((d) => ({ ...d, apiToken: e.target.value }))}
              autoComplete="off"
              placeholder="Bearer ..."
              className={`${INPUT_CLASS} font-mono`}
            />
          </Field>
        </div>

        <div className="border-t border-dashed border-slate-200 pt-5 dark:border-white/10">
          <Field
            label="外部サイト"
            hint={`トップ画面の地球儀ボタンから開くサイト(ポータル等)。複数登録すると一覧から選べます(最大${MAX_EXTERNAL_SITES}件)。別ウィンドウでネイティブに開くため、サイト側のJavaScriptもそのまま動作します。ヘッダー認証が必要なサイトは開けません`}
          >
            <ExternalSitesField draft={draft} setDraft={setDraft} />
          </Field>

          <div className="mt-5">
            <Field
              label="外部サイトの表示倍率"
              htmlFor="external-site-zoom"
              hint="モニタの解像度からOSのHiDPI対応が検出できない場合、外部サイトの表示が小さくなることがあります。自動判定がずれる場合はここで固定の倍率を指定してください(0=自動)"
            >
              <div className="flex items-center gap-3">
                <input
                  id="external-site-zoom"
                  type="range"
                  aria-label="外部サイトの表示倍率"
                  min={EXTERNAL_SITE_ZOOM_MIN}
                  max={EXTERNAL_SITE_ZOOM_MAX}
                  step={0.1}
                  value={draft.externalSiteZoom}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      externalSiteZoom: clampExternalSiteZoom(e.target.valueAsNumber),
                    }))
                  }
                  className="h-2 flex-1 cursor-pointer appearance-none rounded-full bg-slate-200 accent-cyan-500 dark:bg-slate-800"
                />
                <span className="w-16 shrink-0 text-right font-mono text-sm text-slate-600 dark:text-slate-300">
                  {draft.externalSiteZoom === EXTERNAL_SITE_ZOOM_AUTO
                    ? "自動"
                    : `${draft.externalSiteZoom.toFixed(1)}倍`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({ ...d, externalSiteZoom: EXTERNAL_SITE_ZOOM_AUTO }))
                  }
                  className="shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
                >
                  自動に戻す
                </button>
              </div>
            </Field>
          </div>
        </div>
      </div>
    </SettingsCard>
  );
}
