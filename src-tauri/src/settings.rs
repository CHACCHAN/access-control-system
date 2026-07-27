// フロントエンドの設定(tauri-plugin-store の settings.json)のうち、
// Rust 側の処理が参照する項目の読み出しヘルパー。
// キー名と既定値はフロント側 src/shared/hooks/useSettings.ts の
// PerformanceSettings / DEFAULT_PERFORMANCE と揃えること。
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

pub const SETTINGS_STORE_FILE: &str = "settings.json";
pub const SETTINGS_KEY: &str = "settings";
const PERFORMANCE_KEY: &str = "performance";
const EXTERNAL_SITE_ZOOM_KEY: &str = "externalSiteZoom";
const DETECTION_KEY: &str = "detection";

/// 推論の判定領域(ROI)。フレーム全体に対する 0〜1 の割合(左上原点)。
/// フロント(useSettings.ts の DetectionRegion)とキー名・既定値を揃えること。
///
/// **フロントへ配信する映像はフレーム全体のまま**で、この領域は
/// 顔認証・ジェスチャー推論の入力を切り出すためだけに使う。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DetectionRegion {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

/// 領域が狭すぎると推論が成立しないため設ける最小サイズ(フロントと同じ値)
const MIN_REGION_SIZE: f32 = 0.1;

impl Default for DetectionRegion {
    fn default() -> Self {
        Self {
            left: 0.0,
            top: 0.0,
            right: 1.0,
            bottom: 1.0,
        }
    }
}

impl DetectionRegion {
    /// 絞り込み無し(フレーム全体)かどうか。真ならトリミングを丸ごと省略する。
    pub fn is_full(&self) -> bool {
        self.left <= 0.0 && self.top <= 0.0 && self.right >= 1.0 && self.bottom >= 1.0
    }

    /// 0〜1 に収め、left<right / top<bottom と最小サイズを保証する。
    /// 不正値は既定(全面)へフォールバックし、推論が止まらないようにする。
    fn sanitized(mut self) -> Self {
        let clamp01 = |v: f32| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
        self.left = clamp01(self.left);
        self.top = clamp01(self.top);
        self.right = clamp01(self.right);
        self.bottom = clamp01(self.bottom);

        if self.left > self.right {
            std::mem::swap(&mut self.left, &mut self.right);
        }
        if self.top > self.bottom {
            std::mem::swap(&mut self.top, &mut self.bottom);
        }
        if self.right - self.left < MIN_REGION_SIZE {
            self.left = self.left.min(1.0 - MIN_REGION_SIZE);
            self.right = self.left + MIN_REGION_SIZE;
        }
        if self.bottom - self.top < MIN_REGION_SIZE {
            self.top = self.top.min(1.0 - MIN_REGION_SIZE);
            self.bottom = self.top + MIN_REGION_SIZE;
        }
        self
    }
}

/// 顔認証・ジェスチャーそれぞれの判定領域。
#[derive(Clone, Copy, Debug, Default)]
pub struct DetectionSettings {
    pub face_region: DetectionRegion,
    pub gesture_region: DetectionRegion,
}

fn read_region(parent: &serde_json::Value, key: &str) -> DetectionRegion {
    let Some(obj) = parent.get(key) else {
        return DetectionRegion::default();
    };
    let default = DetectionRegion::default();
    let read = |name: &str, fallback: f32| {
        obj.get(name)
            .and_then(|v| v.as_f64())
            .map(|v| v as f32)
            .unwrap_or(fallback)
    };
    DetectionRegion {
        left: read("left", default.left),
        top: read("top", default.top),
        right: read("right", default.right),
        bottom: read("bottom", default.bottom),
    }
    .sanitized()
}

/// 判定領域の設定を読む。未設定・不正値は全面(従来と同じ挙動)になる。
pub fn load_detection(app: &AppHandle) -> DetectionSettings {
    let Some(obj) = app
        .store(SETTINGS_STORE_FILE)
        .ok()
        .and_then(|store| store.get(SETTINGS_KEY))
        .and_then(|settings| settings.get(DETECTION_KEY).cloned())
    else {
        return DetectionSettings::default();
    };

    DetectionSettings {
        face_region: read_region(&obj, "faceRegion"),
        gesture_region: read_region(&obj, "gestureRegion"),
    }
}

/// 外部サイトの表示ズーム倍率(設定画面「外部サイトの表示倍率」で調整可能)。
/// 0.0 は「自動」を意味し、モニタ解像度から動的に決める
/// (→ src-tauri/src/external_webview.rs の compute_content_zoom)。
/// 不正値・未設定は自動(0.0)にフォールバックする。
pub fn load_external_site_zoom(app: &AppHandle) -> f64 {
    app.store(SETTINGS_STORE_FILE)
        .ok()
        .and_then(|store| store.get(SETTINGS_KEY))
        .and_then(|settings| settings.get(EXTERNAL_SITE_ZOOM_KEY).cloned())
        .and_then(|v| v.as_f64())
        .map(|v| v.clamp(0.0, 3.0))
        .unwrap_or(0.0)
}

/// Rust 側が参照するパフォーマンス設定。設定画面から調整できる。
/// 不正値・未設定の場合は既定値(従来の定数と同じ値)にフォールバックし、
/// 端末が復帰不能にならないよう安全な範囲へクランプする。
pub struct PerfSettings {
    /// フロントへ base64 画像を送るフレーム間隔(ms)。100ms = 10fps
    pub camera_frame_interval_ms: u64,
    /// フロントへ送る JPEG の品質(1-100)
    pub camera_jpeg_quality: u8,
    /// 1:N 照合の類似度閾値(コサイン類似度)
    pub match_threshold: f32,
    /// 1位と2位の類似度差がこれ未満なら誤認識防止のため「該当者なし」にする
    pub match_margin: f32,
    /// 顔がフレーム幅に対してこの比率より小さい場合は照合しない
    pub min_face_width_ratio: f32,
}

impl Default for PerfSettings {
    fn default() -> Self {
        Self {
            camera_frame_interval_ms: 100,
            camera_jpeg_quality: 75,
            match_threshold: 0.5,
            match_margin: 0.05,
            min_face_width_ratio: 0.22,
        }
    }
}

pub fn load_perf(app: &AppHandle) -> PerfSettings {
    let mut perf = PerfSettings::default();

    let Some(obj) = app
        .store(SETTINGS_STORE_FILE)
        .ok()
        .and_then(|store| store.get(SETTINGS_KEY))
        .and_then(|settings| settings.get(PERFORMANCE_KEY).cloned())
    else {
        return perf;
    };

    let read_u64 = |key: &str| obj.get(key).and_then(|v| v.as_u64());
    let read_f32 = |key: &str| obj.get(key).and_then(|v| v.as_f64()).map(|v| v as f32);

    if let Some(v) = read_u64("cameraFrameIntervalMs") {
        // 33ms(約30fps)より速くしても v4l2 側が追従できず、遅すぎると映像が実用にならない
        perf.camera_frame_interval_ms = v.clamp(33, 2_000);
    }
    if let Some(v) = read_u64("cameraJpegQuality") {
        perf.camera_jpeg_quality = v.clamp(10, 100) as u8;
    }
    if let Some(v) = read_f32("matchThreshold") {
        perf.match_threshold = v.clamp(0.1, 0.95);
    }
    if let Some(v) = read_f32("matchMargin") {
        perf.match_margin = v.clamp(0.0, 0.5);
    }
    if let Some(v) = read_f32("minFaceWidthRatio") {
        perf.min_face_width_ratio = v.clamp(0.0, 0.9);
    }
    perf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_region_needs_no_crop() {
        assert!(DetectionRegion::default().is_full());
        assert!(!DetectionRegion {
            left: 0.1,
            top: 0.0,
            right: 1.0,
            bottom: 1.0,
        }
        .is_full());
    }

    #[test]
    fn inverted_region_is_swapped() {
        let region = DetectionRegion {
            left: 0.8,
            top: 0.9,
            right: 0.2,
            bottom: 0.1,
        }
        .sanitized();
        assert!(region.left < region.right);
        assert!(region.top < region.bottom);
    }

    #[test]
    fn collapsed_region_grows_to_minimum() {
        let region = DetectionRegion {
            left: 0.5,
            top: 0.5,
            right: 0.5,
            bottom: 0.5,
        }
        .sanitized();
        assert!((region.right - region.left) >= MIN_REGION_SIZE - f32::EPSILON);
        assert!((region.bottom - region.top) >= MIN_REGION_SIZE - f32::EPSILON);
    }

    #[test]
    fn out_of_range_and_nan_are_clamped() {
        let region = DetectionRegion {
            left: -5.0,
            top: f32::NAN,
            right: 9.0,
            bottom: f32::INFINITY,
        }
        .sanitized();
        assert!(region.left >= 0.0 && region.right <= 1.0);
        assert!(region.top >= 0.0 && region.bottom <= 1.0);
        assert!(region.left < region.right && region.top < region.bottom);
    }
}
