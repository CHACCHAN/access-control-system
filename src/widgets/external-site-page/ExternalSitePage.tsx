import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useSettings, type ExternalSite } from "@/shared/hooks/useSettings";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  GlobeIcon,
  HomeIcon,
  RestartIcon,
} from "@/shared/ui/icons";
import {
  createExternalWebview,
  destroyExternalWebview,
  EXTERNAL_WEBVIEW_NAVIGATED_EVENT,
  goBackExternalWebview,
  navigateExternalWebview,
  reloadExternalWebview,
  updateExternalWebviewBounds,
  type ExternalWebviewBounds,
} from "@/shared/lib/externalWebviewApi";

interface ExternalSitePageProps {
  onClose: () => void;
}

function isValidSiteUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** 一覧・ヘッダーに表示するサイト名(名前が空なら URL のホスト名)。 */
function siteDisplayName(site: ExternalSite): string {
  const name = site.name.trim();
  if (name) return name;
  try {
    return new URL(site.url).host;
  } catch {
    return site.url;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * プレースホルダーの座標・サイズ(CSS論理ピクセル)を返す。
 *
 * Rust側(external_webview.rs)へはこの論理ピクセル値をそのまま渡す。物理
 * ピクセルへの変換はRust側で window.scale_factor()(他コマンドと同じ、GDK基準の
 * 信頼できる値)を使って行う。WebKitGTKのdevicePixelRatioがこのLinux環境で
 * GDKのスケールと食い違う可能性を避けるため、フロント側では変換しない。
 */
function boundsOf(el: HTMLElement): ExternalWebviewBounds {
  const rect = el.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/**
 * 外部サイト(ポータル・Wiki 等)の閲覧ページ。
 *
 * 設定(API接続)に登録した外部サイトを一覧表示し、選択したサイトを開く
 * (1件だけ登録されている場合は直接開く)。
 *
 * 表示方式: このコンポーネントは「プレースホルダー」のdiv(位置・サイズの
 * 基準)を用意するだけで、実際の描画は Rust 側が生成する**装飾なしの別
 * ウィンドウ**(WebviewUrl::External、常に最前面・タスクバー非表示)が担う。
 * 対象サイトのJavaScript・フォーム・SPA的な画面遷移がそのまま動作する
 * (→ src-tauri/src/external_webview.rs)。
 *
 * 当初はTauriのマルチウェブビュー機能(1ウィンドウ内に複数Webviewを埋め込む
 * `Window::add_child`)で実装したが、Linux/X11実機でウィンドウ内の座標計算が
 * 正しいにもかかわらず表示位置が大きくズレる問題が解消しなかったため、
 * メインウィンドウの生成と同じ標準API(WebviewWindowBuilder)による独立した
 * 別ウィンドウ方式に変更した(→ external_webview.rs 冒頭コメント)。
 *
 * 旧方式(Rust経由でHTMLをfetchし<script>除去のうえ同一オリジンiframeへ
 * 描画)はサイト側JSが一切動かず、サイトごとのHTTPヘッダー(認証トークン等)
 * を付与できていたが、別ウィンドウへの直接ナビゲーションには任意ヘッダーを
 * 付与する手段が無いため、この置き換えでヘッダー機能は廃止した。
 *
 * 開発時(bun run dev, isTauri() が false)はRust側が動かないため別ウィンドウ
 * 生成を無効化し、プレースホルダーには案内とリンクのみ出す。
 */
export function ExternalSitePage({ onClose }: ExternalSitePageProps) {
  const { settings } = useSettings();
  // URL 形式が正しいものだけを開ける対象にする
  const sites = settings.externalSites.filter((site) => isValidSiteUrl(site.url));

  // 1件だけならランチャーを挟まず直接開く
  const [activeSite, setActiveSite] = useState<ExternalSite | null>(() =>
    sites.length === 1 ? sites[0] : null,
  );

  const placeholderRef = useRef<HTMLDivElement | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [webviewError, setWebviewError] = useState<string | null>(null);
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  // Webview生成のやり直し(再試行ボタン)を促す世代カウンタ
  const [attempt, setAttempt] = useState(0);
  // 1回目のナビゲーション(初回ロード)以降が来たら「戻る」を活性化する近似値。
  // Webview側にブラウザ履歴を直接問い合わせるAPIが無いための簡易カウント。
  const navigationCountRef = useRef(0);

  const activeSiteUrl = activeSite?.url ?? null;
  const runningInTauri = isTauri();

  // 別ウィンドウの生成・座標追従・破棄。
  useEffect(() => {
    if (!activeSiteUrl || !runningInTauri) return;
    const el = placeholderRef.current;
    if (!el) return;

    let cancelled = false;
    let ready = false;
    let animationFrame: number | null = null;

    navigationCountRef.current = 0;
    setCurrentUrl(activeSiteUrl);
    setCanGoBack(false);
    setWebviewError(null);
    setIsCreating(true);

    function scheduleBoundsSync() {
      if (!ready || animationFrame !== null) return;
      animationFrame = requestAnimationFrame(() => {
        animationFrame = null;
        if (!el) return;
        void updateExternalWebviewBounds(boundsOf(el)).catch(() => {});
      });
    }

    (async () => {
      try {
        await createExternalWebview(activeSiteUrl, boundsOf(el));
        if (cancelled) {
          void destroyExternalWebview().catch(() => {});
          return;
        }
        ready = true;
      } catch (err) {
        if (!cancelled) setWebviewError(errorMessage(err));
      } finally {
        if (!cancelled) setIsCreating(false);
      }
    })();

    const observer = new ResizeObserver(scheduleBoundsSync);
    observer.observe(el);
    window.addEventListener("resize", scheduleBoundsSync);

    return () => {
      cancelled = true;
      observer.disconnect();
      window.removeEventListener("resize", scheduleBoundsSync);
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
      void destroyExternalWebview().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSiteUrl, runningInTauri, attempt]);

  // Rust側からのナビゲーション通知(現在URL・「戻る」活性判定に使う)
  useEffect(() => {
    if (!runningInTauri) return;
    let unlisten: UnlistenFn | undefined;
    let cancelled = false;
    void listen<string>(EXTERNAL_WEBVIEW_NAVIGATED_EVENT, (event) => {
      setCurrentUrl(event.payload);
      navigationCountRef.current += 1;
      if (navigationCountRef.current > 1) setCanGoBack(true);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [runningInTauri]);

  function goBack(): void {
    void goBackExternalWebview().catch(() => {});
  }

  function goHome(): void {
    if (!activeSite) return;
    void navigateExternalWebview(activeSite.url).catch((err) => setWebviewError(errorMessage(err)));
  }

  function reload(): void {
    if (webviewError) {
      setAttempt((n) => n + 1); // 生成自体が失敗している場合は作り直す
      return;
    }
    void reloadExternalWebview().catch((err) => setWebviewError(errorMessage(err)));
  }

  /** ランチャーへ戻る(閲覧状態は破棄する)。 */
  function backToList(): void {
    setActiveSite(null);
    setCurrentUrl(null);
    setCanGoBack(false);
    setWebviewError(null);
    setIsCreating(false);
  }

  return (
    // pb-7 はシステム状態フッター(h-7, z-[60])ぶんの余白。外部サイトは別ウィンドウ
    // (常に最前面)のため、CSSのz-indexでは対抗できない。プレースホルダー(≒別
    // ウィンドウの範囲)自体をフッターの高さぶん手前で止め、重ならないようにする。
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50 pb-7 text-slate-900 animate-page-in dark:bg-[#070b14] dark:text-slate-100">
      {/* ヘッダー(設定ページと同じ構成: 閉じる + タイトル + ナビゲーション) */}
      <header className="relative z-10 flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white/70 px-6 py-4 backdrop-blur dark:border-cyan-400/10 dark:bg-slate-950/50">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
            aria-label="外部サイトを閉じる"
          >
            <ArrowLeftIcon className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.3em] text-cyan-600/80 dark:text-cyan-400/70">
              // external sites
            </p>
            <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
              {activeSite ? siteDisplayName(activeSite) : "外部サイト"}
            </h1>
          </div>
          {activeSite && runningInTauri && currentUrl && (
            <span className="ml-2 hidden max-w-md truncate rounded-md border border-slate-300 px-2.5 py-1 font-mono text-xs text-slate-500 sm:inline-block dark:border-white/10 dark:text-slate-400">
              {currentUrl}
            </span>
          )}
        </div>

        {activeSite && runningInTauri && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={goBack}
              disabled={!canGoBack || !!webviewError}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
              aria-label="前のページへ戻る"
            >
              <ChevronRightIcon className="h-5 w-5 rotate-180" />
            </button>
            <button
              type="button"
              onClick={goHome}
              disabled={!!webviewError}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
              aria-label="このサイトのトップへ"
            >
              <HomeIcon className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={reload}
              className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
            >
              <RestartIcon className="h-4 w-4" />
              再読み込み
            </button>
            {sites.length > 1 && (
              <button
                type="button"
                onClick={backToList}
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
              >
                <GlobeIcon className="h-4 w-4" />
                サイト一覧
              </button>
            )}
          </div>
        )}
        {activeSite && !runningInTauri && sites.length > 1 && (
          <button
            type="button"
            onClick={backToList}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
          >
            <GlobeIcon className="h-4 w-4" />
            サイト一覧
          </button>
        )}
      </header>

      {/* 本体 */}
      <div className="relative min-h-0 flex-1">
        {sites.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <GlobeIcon className="h-10 w-10 text-slate-400 dark:text-slate-600" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              外部サイトが登録されていません
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              設定 → API接続 →「外部サイト」で、名前と URL(http/https)を登録できます
            </p>
          </div>
        ) : activeSite === null ? (
          // ランチャー: 登録済みサイトの一覧から選ぶ
          <div className="h-full overflow-y-auto p-8">
            <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
              {sites.map((site) => (
                <button
                  key={`${site.name}\0${site.url}`}
                  type="button"
                  onClick={() => setActiveSite(site)}
                  className="cyber-corners flex items-center gap-4 rounded-xl border border-slate-200 bg-white/80 p-5 text-left shadow-sm transition hover:border-cyan-400/60 hover:shadow-md dark:border-white/10 dark:bg-slate-900/40 dark:shadow-none dark:hover:border-cyan-400/50"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/5 text-cyan-600 dark:border-cyan-400/20 dark:text-cyan-400">
                    <GlobeIcon className="h-6 w-6" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {siteDisplayName(site)}
                    </span>
                    <span className="block truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                      {site.url}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : !runningInTauri ? (
          // 開発モード(bun run dev): Rust側が動かないため別ウィンドウ生成を無効化する
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <GlobeIcon className="h-10 w-10 text-slate-400 dark:text-slate-600" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              開発モード(bun run dev)では外部サイトの表示機能は無効です
            </p>
            <a
              href={activeSite.url}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-xs text-cyan-600 underline underline-offset-2 dark:text-cyan-400"
            >
              {activeSite.url} を別タブで開く
            </a>
          </div>
        ) : (
          <>
            {/* 位置・サイズの基準にするだけのプレースホルダー。実際の描画は
                Rust側が生成する装飾なしの別ウィンドウが、この座標に重ねて行う。 */}
            <div ref={placeholderRef} className="absolute inset-0 bg-transparent" />
            {isCreating && !webviewError && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 bg-slate-50/90 backdrop-blur-sm dark:bg-[#070b14]/90">
                <span className="h-8 w-8 animate-spin rounded-full border-2 border-cyan-400 border-t-transparent" />
                <p className="font-mono text-xs uppercase tracking-wider text-cyan-600/80 dark:text-cyan-400/70">
                  loading…
                </p>
              </div>
            )}
            {webviewError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-slate-50 px-6 text-center dark:bg-[#070b14]">
                <GlobeIcon className="h-10 w-10 text-rose-400" />
                <p className="max-w-lg text-sm text-slate-600 dark:text-slate-300">
                  ページを表示できませんでした: {webviewError}
                </p>
                <button
                  type="button"
                  onClick={reload}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 transition hover:border-cyan-500/50 hover:text-cyan-600 dark:border-white/10 dark:text-slate-300 dark:hover:border-cyan-400/50 dark:hover:text-cyan-400"
                >
                  <RestartIcon className="h-4 w-4" />
                  再試行
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
