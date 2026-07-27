# 顔認証(認識・照合)仕様

## 概要

カメラに写った顔を検出し、登録済みメンバーの顔特徴ベクトル(embedding)と 1:N 照合して
本人を特定する。特定後は確認カード(「◯◯さんですか?」)を表示し、承認されると
在室ステータスの操作シートへ進む。

推論はすべて Rust 側(`src-tauri/src/vision/`)で実行され、フロントエンドは
`recognize_face` コマンドの結果だけを扱う。

## パイプライン(Rust 側 / `recognize_face`)

```mermaid
flowchart TD
  frame["SharedFrame から最新フレーム取得<br>(3秒より古ければエラー)"] --> roi["判定エリアで切り出し<br>(detection.faceRegion / 既定は全体)"]
  roi --> det["顔検出 SCRFD(det_10g)"]
  det -- "顔なし" --> clear["オーバーレイ消去・未検出で返す"]
  det -- "最高スコアの顔" --> gate{"顔幅比率 ≥ minFaceWidthRatio ?"}
  gate -- "No" --> bboxonly["bbox のみ返す(照合スキップ)"]
  gate -- "Yes" --> lmk["106点ランドマーク(2d106det)<br>→ アライメント5点(失敗時は SCRFD の5点)"]
  lmk --> embed["ArcFace(w600k_r50)で<br>512次元 embedding 抽出"]
  embed --> match["登録済み全件と 1:N コサイン類似度"]
  match --> decide{"1位 ≥ matchThreshold かつ<br>1位-2位 ≥ matchMargin ?"}
  decide -- "Yes" --> ok["recognized = true(userId 確定)"]
  decide -- "No" --> ng["該当者なし"]
```

1. **フレーム取得** — `SharedFrame` から最新のデコード済み RGB フレームを読む。
   3秒(`FRAME_STALE_MS`)より古いフレームしか無い場合は「カメラ映像なし」エラー。
2. **顔検出** — SCRFD(det_10g.onnx)。最もスコアの高い顔1件を対象とする。
   検出結果の bbox・スコアは常に返す(オーバーレイ描画用)。
3. **顔サイズゲート** — 顔幅がフレーム幅の `minFaceWidthRatio`(既定 0.22)未満なら、
   ランドマーク・embedding・照合を省略してbboxだけを返す(使われない結果へ高コストな
   推論をかけない)。フロントは同じ `minFaceWidthRatio` を近接判定(下記「近づいて
   ください」)にも使うため、Rust とフロントで同一のしきい値になる。
4. **ランドマーク補正** — 2d106det.onnx の106点ランドマークから5点を作りアライメント。
   妥当性チェックに失敗した場合は SCRFD の5点にフォールバック。
5. **embedding 抽出** — ArcFace(w600k_r50.onnx)で 512次元・正規化済みベクトルを抽出。
6. **1:N 照合** — 登録済み全件とコサイン類似度を計算。
   - 1位のスコアが `matchThreshold`(既定 0.5)以上で本人判定
   - ただし登録が2件以上あり、1位と2位の差が `matchMargin`(既定 0.05)未満なら
     誤認識防止のため「該当者なし」

閾値・比率は設定(パフォーマンス設定)で調整可能。→ [settings/settings.md](../settings/settings.md)

## 判定エリア(ROI)

設定(認識 → 顔認証の判定エリア、`detection.faceRegion`)で、フレームのうち
**推論の対象にする範囲**を絞れる。背景を通る人や隣の席の写り込みによる誤検出を、
カメラの画角を変えずに抑えるための仕組み。

- 切り出しは推論の直前のみ。**フロントへ配信する映像はフレーム全体のまま**で、
  画面の見え方は変わらない(`RoiFrame` → `RgbBuf::crop`)。
- 検出結果(bbox・106点ランドマーク・手の骨格)は切り出し座標で返るため、
  `RoiFrame::to_full_bbox` / `to_full_points` で**全フレーム座標へ戻してから**
  オーバーレイと戻り値に載せる。したがって顔枠は従来どおり正しい位置に描かれる。
- `frame_width` / `frame_height` は切り出し後ではなく**元フレームの寸法**を返す
  (フロントは全体映像に対して bbox を配置するため)。
- 顔幅比率(`minFaceWidthRatio`)も**元フレームの幅**に対して評価する。切り出し後の
  幅で割ると、領域を絞るほどしきい値の意味が変わってしまうため。
- 顔登録(`capture_face_embedding`)と消灯中の人感復帰(wake watch)にも同じ
  領域を適用する → [settings/settings.md](../settings/settings.md)。

## レスポンス(`FaceAuthResult`)

```ts
{
  faceDetected: boolean;
  bbox: [x, y, width, height] | null;  // フレーム座標
  detScore: number;
  frameWidth: number; frameHeight: number;
  recognized: boolean;
  userId: string | null;               // 一致したメンバーの username
  confidence: number;                  // 1位のコサイン類似度
}
```

## フロント側ループ(`useFaceRecognitionLoop`)

- `recognitionIntervalMs`(既定 1000ms)間隔でポーリング。前回の推論が終わるまで次は投げない。
- **連続一致ガード**: 同一人物が `recognitionStableCount`(既定 1)回連続で認識されたときだけ
  確認カードを表示する。別人・非検出でカウントはリセット。有効な最小値は1で、
  保存済みの0は1として扱い、1回の一致で確認カードを表示する。
- 顔幅比率が `minFaceWidthRatio`(既定 0.22、設定のパフォーマンス項目で調整可)未満の
  うちは「もう少し近づいてください」を表示。値を下げるほど遠くても認証を試みる。
- 確認カード表示中はSCRFDの顔検出だけを実行し、ランドマーク・embedding・照合を
  やり直さない。2回(`MISS_STREAK_TO_DISMISS`)連続で顔が検出されなければ離れたと
  みなしてカードを自動で閉じる。否認(「ちがう」・サムズダウン)した場合のみ、
  一度顔が外れるまで再確定を抑止する。記録完了・確定後は顔の離脱を待たず、同じ人物が
  フレームに残っていても連続一致カウントを0から取り直し、設定回数に達すると再び確認カードを表示する。

## 検出オーバーレイ(Rust 側でフレームへ焼き込み)

検出結果(顔枠・106点ランドマーク・手の骨格)は **Rust 側がカメラフレームへ直接
描画**し、オーバーレイ済みの JPEG をフロントへ送る。フロント(React)は送られてきた
フレームを表示するだけで、canvas への重ね描きは行わない。

- `recognize_face` / `detect_gesture` が呼ばれるたびに、検出ジオメトリを共有状態
  (`vision/overlay.rs` の `OverlayState`)へ書き込む。
- カメラキャプチャスレッド(`camera_capture.rs`)は各フレームについて、
  **推論用のクリーンなフレームを `SharedFrame` に保存した後**、表示用フレームの
  コピーへオーバーレイ状態を焼き込んでから JPEG 化する(推論はオーバーレイ無しの
  フレームで行うため精度に影響しない)。
- 検出が途切れると一定時間(顔 1.5s / 手 1.2s)で自動的に消える。
- 顔枠は未認識=シアン / 認識成功=エメラルドで色分けする。手は骨格線+関節点。
  確認カード表示中は照合を省略する(`matchFaces=false`)ため素の判定は常に
  「未認識」になるが、フロントが `overlayRecognized=true` を渡して**本人特定済みの
  緑の枠を維持する**(カードが出ているのに枠がシアンへ戻る、を防ぐ)。
- 映像は CSS で左右反転(ミラー)表示されるが、オーバーレイもフレームに焼き込まれて
  いるため映像と一緒に反転し、常に一致する。

## 登録済み顔の同期

- メンバー一覧 API が返す `descriptor`(512次元)を初期値とし、セッション中に
  端末で登録した顔で上書きした一覧を、変更のたびに `set_enrolled_faces` で Rust 側へ同期する。
- 512次元以外のベクトル(旧 faceapi.js 時代の128次元など)は Rust 側で照合対象外となる。

## 起動時初期化

ONNX Runtime とモデル5点のロードは `init_vision`(冪等)で行い、ブートチェック時に
実行される。顔認証とジェスチャーは個別にも初期化でき、一方のモデル破損で他方まで
停止しない。モデルパスの解決規約は `src-tauri/src/vision/paths.rs` を参照。
