// 外部サイト(ポータル・Wiki等)を表示するためのコマンド群。
//
// 旧方式(Rust経由でHTMLをfetchし、<script>を除去してからアプリと同一オリジンの
// iframeへ描画する方式)は対象サイトのJavaScriptが一切動かなかった。この方式は
// フロント側の「プレースホルダー」divの座標・サイズに合わせて、対象URLを直接
// 読み込む別ウィンドウ(WebviewUrl::External)を重ねて表示する。
//
// 同時に開けるのは1サイトのみ(ExternalSitePage は一度に1件しか表示しない設計)
// のため、固定ラベルのウィンドウを使い回す。
//
// 認証用HTTPヘッダーの付与機能(旧方式でサイトごとに設定できた任意ヘッダー)は
// 廃止した: ネイティブのトップレベルナビゲーションには任意ヘッダーを付与する
// 手段が無い(WebKitGTK/Tauri共通の制約であり、回避策を採らない前提での既知の
// 仕様上の制約)。ヘッダー認証が必須のサイトは登録しても開けなくなる。
//
// **実装方式について(重要)**: 当初は `Window::add_child`(1ウィンドウ内に
// 複数Webviewを埋め込む、Tauri v2の「unstable」マルチウェブビューAPI)で実装
// していたが、実機(iMac19,2 4KモニタのDebian13 + Openbox)で検証したところ、
// 座標・サイズの計算値(devicePixelRatio・scale_factor・PhysicalPosition/Size
// いずれの組み合わせでも)が全て正しいことをログで確認済みにもかかわらず、
// 実際の表示位置が大きくズレる(画面が上下に分割され、下半分にしか描画されない
// 等)現象が解消しなかった。wryのソース(webkitgtk/mod.rs)を確認したところ、
// Linux/X11で `Window::add_child` が使う内部実装は「生のX11子ウィンドウを
// 作って親ウィンドウにreparentする」という特殊な方式で、wry自身のドキュメント
// コメントにも「X11/Waylandで確実に子Webviewを配置したいなら
// `WebViewBuilderExtUnix::new_gtk` + `gtk::Fixed` を推奨する」と明記されている
// (=通常の `add_child` はLinuxでは非推奨・不安定という公式の注記)。
//
// `gtk::Fixed` を使う方式は、既存のメインウィンドウ(アプリ全体のReact UI)を
// 新しいコンテナへ丸ごと入れ替える必要があり、失敗するとアプリ全体が描画
// されなくなるリスクがあるため採用しなかった。代わりに、メインウィンドウの
// 生成(起動時、tauri.conf.jsonから)と全く同じ、実績のある標準API
// (`WebviewWindowBuilder`)で、独立した別ウィンドウとして生成する方式に
// 変更した。装飾なし(`decorations(false)`)・常に最前面(`always_on_top(true)`)・
// タスクバー非表示にすることで、埋め込み表示と見た目上ほぼ区別がつかない
// (キオスクはウィンドウマネージャの装飾が無い前提のため)。
//
// **メインウィンドウのクリックで裏に隠れる問題**: 別ウィンドウ化した副作用として、
// メインウィンドウ(フルスクリーン)をクリックする(ヘッダーの戻る・ホーム・
// 再読み込み等のボタン操作を含む)とOpenboxがメインウィンドウをフォーカスと同時に
// 前面へ上げてしまい、`always_on_top(true)`のはずの外部サイトのウィンドウが裏に
// 隠れる現象を実機で確認した。そのため `register_focus_guard` でメインウィンドウの
// フォーカス取得イベントを監視し、そのたびに外部サイトのウィンドウが開いていれば
// `set_focus()`(GTKの`gtk_window_present()`相当。フォーカスと同時に最前面へ
// 上げる)で即座に前面へ戻している。
//
// **リンクを辿るうちに画面全体を覆うフルスクリーンになる問題**: HTML5 Fullscreen
// APIは`DISABLE_FULLSCREEN_SCRIPT`で無効化しているが、動画要素専用のレガシーAPI
// (`HTMLMediaElement.webkitEnterFullscreen`。動画プレイヤーのフルスクリーン
// ボタンが使う、`Element.requestFullscreen`とは別系統のAPI)は当初ブロックして
// おらず、埋め込み動画のフルスクリーンボタン経由ですり抜けていた可能性がある
// ため追加でブロックした。またOpenboxのF11等のウィンドウマネージャ側の
// キーバインドでウィンドウ自体がOSレベルでフルスクリーン化される経路は
// JavaScript側から制御できないため、`register_fullscreen_watchdog`で
// ウィンドウのリサイズイベントを監視し、意図せずフルスクリーンになっていたら
// 即座に`set_fullscreen(false)`で解除し元の座標・サイズへ戻す安全策を入れている。
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, Url, WebviewUrl,
    WebviewWindowBuilder,
};

/// 別ウィンドウのラベル(固定・使い回し)。
const LABEL: &str = "external-site";
/// メインウィンドウのラベル(tauri.conf.json の既定値。モニタ情報の参照・
/// フォーカス監視に使う)。
const MAIN_WINDOW: &str = "main";
/// ナビゲーション(リンク遷移・フォーム送信・SPA内遷移含む)のたびにフロントへ
/// 通知するイベント名。ヘッダーの「現在のURL」表示・戻るボタンの活性判定に使う。
const NAVIGATED_EVENT: &str = "external-webview-navigated";

/// 直近でウィンドウへ適用したCSS論理ピクセルの座標・サイズ(x, y, width, height)。
/// 意図せずフルスクリーン化された際、元の座標・サイズへ戻すために保持する
/// (→ register_fullscreen_watchdog)。
#[derive(Default)]
pub struct LastBounds(Mutex<(f64, f64, f64, f64)>);

/// コンテンツズームの基準にする「これ以上なら追加ズーム不要」な横幅(論理px)。
/// 一般的なフルHD相当のデスクトップ環境を基準にしている。
const ZOOM_REFERENCE_WIDTH: f64 = 1920.0;
const ZOOM_MIN: f64 = 1.0;
const ZOOM_MAX: f64 = 3.0;

/// 対象サイトのコンテンツズーム倍率を決める。
///
/// OSがHiDPIスケーリングを適用済み(モニタの scale_factor > 1)なら、react側の
/// UIと同じくWebコンテンツも既に適切なサイズで描画されるため追加ズームしない。
/// scale_factor が 1(=OSレベルのスケーリングが効いていない、または無効化されて
/// いる)場合、解像度の高いモニタほどWebコンテンツが実寸で小さく(要素が画面の
/// 隅に小さく描画され余白だらけに)なるため、基準幅(1920論理px)に対する比率で
/// ズームして「普通のデスクトップで見たときと近い見た目」に補正する
/// (実機のiMac19,2 4Kモニタ + Debian13 + Openboxで、OSがスケーリングを一切
/// 適用しておらず、Googleのトップページが左上に小さく表示される現象を確認)。
/// 特定機種に決め打ちせず解像度から動的に決めることで、他の端末・モニタでも
/// 破綻しないようにしている。
fn compute_content_zoom(monitor: Option<&tauri::Monitor>) -> f64 {
    let Some(monitor) = monitor else {
        return 1.0;
    };
    if monitor.scale_factor() > 1.0 {
        return 1.0;
    }
    let width = monitor.size().width as f64;
    (width / ZOOM_REFERENCE_WIDTH).clamp(ZOOM_MIN, ZOOM_MAX)
}

fn main_window_monitor(app: &AppHandle) -> Option<tauri::Monitor> {
    app.get_window(MAIN_WINDOW)?.current_monitor().ok()?
}

/// 対象サイトのJS(動画のネイティブフルスクリーン等)がHTML5 Fullscreen APIを呼んでも
/// 無効化するスクリプト。装飾なしの別ウィンドウでもOS側のフルスクリーン要求自体は
/// 通ってしまい、アプリのUI(閉じる・戻る等)が完全に覆われて復帰不能になり得るため、
/// 全フレーム(埋め込み動画等のiframeも含む)に適用する。
const DISABLE_FULLSCREEN_SCRIPT: &str = r#"
(function () {
  var reject = function () {
    return Promise.reject(new DOMException("Fullscreen is disabled", "NotAllowedError"));
  };
  try {
    Element.prototype.requestFullscreen = reject;
    Element.prototype.webkitRequestFullscreen = reject;
    Element.prototype.webkitRequestFullScreen = reject;
    document.exitFullscreen = function () { return Promise.resolve(); };
    document.webkitExitFullscreen = function () {};
    Object.defineProperty(document, "fullscreenEnabled", { get: function () { return false; } });
    Object.defineProperty(document, "webkitFullscreenEnabled", { get: function () { return false; } });
  } catch (e) {}
  // <video>要素専用のレガシーフルスクリーンAPI(動画プレイヤーのフルスクリーン
  // ボタンが使う。Element.requestFullscreenとは別系統でブロック漏れしていた)。
  try {
    if (window.HTMLMediaElement) {
      HTMLMediaElement.prototype.webkitEnterFullscreen = function () {};
      HTMLMediaElement.prototype.webkitExitFullscreen = function () {};
      Object.defineProperty(HTMLMediaElement.prototype, "webkitDisplayingFullscreen", {
        get: function () { return false; },
      });
      Object.defineProperty(HTMLMediaElement.prototype, "webkitSupportsFullscreen", {
        get: function () { return false; },
      });
    }
  } catch (e) {}
})();
"#;

/// コンテンツズーム(compute_content_zoom)を適用するスクリプト。
///
/// CSSの`zoom`プロパティを`<html>`へ直接設定する(ページのCSSレイアウト自体を
/// ズーム後のサイズで再計算させる、ブラウザの実ズームと同じ挙動。
/// `transform: scale()`のような見た目だけの拡大と違いオーバーフローしない)。
/// `document.documentElement`は(子要素の解析前でも)常に存在するため、
/// 初期化スクリプト(HTML解析前に実行)から直接設定できる。
fn zoom_script(factor: f64) -> String {
    format!(
        r#"(function () {{
  try {{ document.documentElement.style.zoom = "{factor}"; }} catch (e) {{}}
}})();"#
    )
}

fn parse_http_url(raw: &str) -> Result<Url, String> {
    let parsed: Url = raw
        .parse()
        .map_err(|e| format!("URLの形式が不正です: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        other => Err(format!("http/https 以外のURLは開けません({other})")),
    }
}

/// メインウィンドウがフォーカスを得るたび(=クリックされるたび)、外部サイトの
/// 別ウィンドウが開いていれば最前面へ戻す。アプリ起動時に一度だけ呼び出すこと。
pub fn register_focus_guard(app: &AppHandle) {
    let Some(main_window) = app.get_window(MAIN_WINDOW) else {
        return;
    };
    let app_handle = app.clone();
    main_window.on_window_event(move |event| {
        if let tauri::WindowEvent::Focused(true) = event {
            if let Some(external) = app_handle.get_webview_window(LABEL) {
                let _ = external.set_focus();
            }
        }
    });
}

/// 外部サイトの別ウィンドウが、ウィンドウマネージャ側のキーバインド(Openboxの
/// F11等)でOSレベルのフルスクリーンにされていないかリサイズイベントで監視し、
/// なっていれば即座に解除して直前の座標・サイズへ戻す。JavaScript側の
/// Fullscreen APIブロック(DISABLE_FULLSCREEN_SCRIPT)では防げない、WM側の
/// 操作によるフルスクリーン化(→ external_webview.rs 冒頭コメント)への対策。
fn register_fullscreen_watchdog(app: &AppHandle, window: &tauri::WebviewWindow) {
    let watch_window = window.clone();
    let app_handle = app.clone();
    window.on_window_event(move |event| {
        if !matches!(event, tauri::WindowEvent::Resized(_)) {
            return;
        }
        if !watch_window.is_fullscreen().unwrap_or(false) {
            return;
        }
        let _ = watch_window.set_fullscreen(false);
        let (x, y, width, height) = *app_handle.state::<LastBounds>().0.lock().unwrap();
        let _ = watch_window.set_position(LogicalPosition::new(x, y));
        let _ = watch_window.set_size(LogicalSize::new(width.max(1.0), height.max(1.0)));
    });
}

/// 対象URLで別ウィンドウを生成する。プレースホルダーの初期座標・サイズ
/// (CSS論理ピクセル。getBoundingClientRect() そのまま)を渡す。装飾なし・
/// 常に最前面・タスクバー非表示にし、埋め込み表示と見た目上区別がつかないようにする。
///
/// 呼び出し忘れ・異常終了で前回分が残っている場合に備え、生成前に必ず一度
/// 破棄する(同一ラベルでの生成はエラーになるため)。
#[tauri::command]
pub fn create_external_webview(
    app: AppHandle,
    last_bounds: State<LastBounds>,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let parsed = parse_http_url(&url)?;

    if let Some(existing) = app.get_webview_window(LABEL) {
        existing.close().map_err(|e| e.to_string())?;
    }

    *last_bounds.0.lock().unwrap() = (x, y, width, height);

    // 設定「外部サイトの表示倍率」で手動指定(0より大きい値)されていればそれを
    // 優先し、未指定(0 = 自動)ならモニタ解像度から動的に決める。
    let manual_zoom = crate::settings::load_external_site_zoom(&app);
    let zoom = if manual_zoom > 0.0 {
        manual_zoom
    } else {
        compute_content_zoom(main_window_monitor(&app).as_ref())
    };

    let emit_app = app.clone();
    let mut builder = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(parsed))
        .position(x, y)
        .inner_size(width.max(1.0), height.max(1.0))
        .decorations(false)
        .resizable(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(true)
        .initialization_script_for_all_frames(DISABLE_FULLSCREEN_SCRIPT)
        .on_navigation(move |url| {
            // http/https 以外への遷移(tauri:// 等のカスタムスキームやfile://)は
            // 拒否する。対象サイトが乗っ取られていても、アプリの内部スキームへの
            // 遷移や意図しないローカルファイルアクセスは起きない。
            let allowed = url.scheme() == "http" || url.scheme() == "https";
            if allowed {
                let _ = emit_app.emit(NAVIGATED_EVENT, url.to_string());
            }
            allowed
        })
        // target="_blank" のリンクや window.open() 等の新規ウィンドウ要求を
        // 全て拒否する。ハンドラを設定しない場合、WebKitGTKの既定動作で
        // こちらの管理外の(装飾あり・サイズ制御なし・always_on_top等の設定も
        // 効かない)ポップアップウィンドウが生成されてしまう。広告等が要求する
        // ポップアップがOSレベルのフルスクリーン相当のサイズ・状態で開き、
        // 画面全体を覆っているように見える不具合を実機で確認したための対策。
        .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny);
    if zoom != 1.0 {
        builder = builder.initialization_script_for_all_frames(zoom_script(zoom));
    }

    let window = builder
        .build()
        .map_err(|e| format!("ウィンドウの生成に失敗しました: {e}"))?;
    register_fullscreen_watchdog(&app, &window);
    Ok(())
}

/// プレースホルダーのリサイズ・スクロールに追従して座標・サイズを更新する。
/// ウィンドウ生成前後の一瞬の呼び出しは無視する(エラーにしない)。
#[tauri::command]
pub fn update_external_webview_bounds(
    app: AppHandle,
    last_bounds: State<LastBounds>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    *last_bounds.0.lock().unwrap() = (x, y, width, height);
    window
        .set_position(LogicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(LogicalSize::new(width.max(1.0), height.max(1.0)))
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// ホーム・再読み込み(URL指定あり)で使う、既存ウィンドウの明示的な遷移。
#[tauri::command]
pub fn navigate_external_webview(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = parse_http_url(&url)?;
    let window = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "外部サイトのウィンドウが見つかりません".to_string())?;
    window.navigate(parsed).map_err(|e| e.to_string())
}

/// 同一URLの再読み込み。
#[tauri::command]
pub fn reload_external_webview(app: AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    window.reload().map_err(|e| e.to_string())
}

/// 「戻る」。TauriのWindowにブラウザ履歴を直接操作するAPIが無いため、
/// 対象ページのJavaScript履歴操作(history.back())へ委譲する。履歴が
/// 無い場合は no-op になるだけで安全。
#[tauri::command]
pub fn go_back_external_webview(app: AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    window.eval("history.back()").map_err(|e| e.to_string())
}

/// 別ウィンドウを破棄する。画面遷移時・非表示時に必ず呼ぶこと
/// (呼び忘れるとウィンドウが残り続ける)。存在しない場合は何もしない。
#[tauri::command]
pub fn destroy_external_webview(app: AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    window.close().map_err(|e| e.to_string())
}
