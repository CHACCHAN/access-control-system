# 設定仕様

## 保存方式

- `tauri-plugin-store` により、OS 標準の設定ディレクトリ配下の `settings.json` に
  `settings` キーで一括保存される(ブラウザ単体実行時は保存されず既定値のみ)。
- 設定画面は draft(編集バッファ)方式。どのセクションを編集しても、ヘッダーの
  「保存」1つで全設定が保存される。
- **保存した設定は端末を再起動せずに即時反映される**。エンドポイント・APIトークンは
  メンバー一覧の自動再取得、Socket.IO は再接続、Rust 側が読む項目(camera* /
  match* / gestureStatusMap)は store の再読込で追従する。
- 再起動が必要な項目は `src/widgets/settings-page/restartPolicy.ts` に宣言的に
  登録する(**現在は該当なし**)。登録した項目が変更された保存のみ、従来どおり
  確認モーダル → 端末再起動となる(モーダルには該当項目名を表示)。

```mermaid
flowchart TD
  edit["設定を編集(draft)"] --> save["保存ボタン"]
  save --> validate{"検証 OK ?"}
  validate -- "No" --> err["エラーバナー表示<br>該当セクションへ自動移動"]
  validate -- "Yes" --> restart{"要再起動項目の変更あり ?<br>(restartPolicy.ts / 現在は無し)"}
  restart -- "No" --> apply["保存 → 再起動なしで即時反映<br>(「保存済み」表示)"]
  restart -- "Yes" --> modal["確認モーダル(該当項目名を表示)<br>→ 保存 → 端末再起動"]
```
- 読み込み時は既定値とのマージを行い、後からキーが増えても古い保存データで
  欠損しない(ネストした `gestureStatusMap` / `performance` / `appearance` は個別にマージ)。

## Rust 側との共有

Rust 側(`src-tauri/src/settings.rs`・`vision/mod.rs`)も同じ settings.json を読む。

- `performance.camera*` / `match*` / `minFaceWidthRatio` — 推論・キャプチャのパラメータ
- `gestureStatusMap` — ジェスチャー→ステータスのマッピング

キー名と既定値はフロント(`src/shared/hooks/useSettings.ts`)と Rust で揃えること。
Rust 側は不正値を安全な範囲にクランプし、未設定なら既定値へフォールバックする。

## 設定項目一覧

### 一般(GENERAL)

| キー | 既定値 | 内容 |
|---|---|---|
| theme | dark | ライト / ダークテーマ |
| uiScale | 1.0 | UI 全体の拡大率(0.8〜1.5)。ルート font-size を倍率で変え、rem ベースのサイズ・余白・文字を一括で拡大縮小 |
| hardwareVolume | 80 | スピーカーの**ハードウェア音量**(0〜100%)。ソフトウェア音量ではなく端末の実音量を操作する。環境差を吸収するため **PipeWire(`wpctl`)→ PulseAudio(`pactl`)→ ALSA(`amixer`)の順に試し、最初に成功したもの**を使う(ALSA では Master / PCM / Speaker / Headphone / Digital を順に試し、いずれも無ければ `amixer scontrols` で実在コントロールを自動検出)。スライダー操作時に設定へ即時保存して端末へ反映するため、設定画面を閉じても値は維持される。起動時にも保存値を再適用する |
| rebootScheduleEnabled | true | 自動再起動のオン/オフ(トグル)。オフの間は rebootSchedule を保持したまま発火しない |
| rebootSchedule | (空) | 毎日この時刻(HH:MM)に端末を自動再起動 |
| screenOffEnabled | true | 自動消灯のオン/オフ(トグル)。オフの間は screenOffMinutes を保持したまま消灯しない |
| screenOffMinutes | 0 | **無操作がこの時間(分)続いたら**消灯(0 で無効)。時刻指定ではなく経過時間。フェード後に DPMS でディスプレイを物理消灯(発熱対策)。操作または人物接近(顔検出)で物理点灯して復帰 |
| presenceDimmingEnabled | true | **人物不在時の減光**(自動消灯とは別の第1段階)。カメラに顔が写っておらず操作も無い状態が10秒続くと画面を半分暗くする。顔が写るか操作すると即復帰。設定画面・外部サイト表示中・完全消灯中は判定しない → [system/kiosk-operations.md](../system/kiosk-operations.md) |

`theme` / `uiScale` / `hardwareVolume` は**保存不要の即時反映**(操作した瞬間に
設定へ書き込まれ、端末にも適用される)。その他の項目は「保存」で一括反映
(再起動なしで即時反映)。uiScale の不正・範囲外の値は読み込み時に
0.8〜1.5 へクランプされる。

### デザイン(APPEARANCE)→ 詳細は [ui/design-customization.md](../ui/design-customization.md)

| キー | 既定値 | 内容 |
|---|---|---|
| appearance.accentColor | cyan | アクセントカラー(cyan/blue/emerald/violet/rose/amber) |
| appearance.backgroundPattern | grid | 背景パターン(grid/dots/diagonal/circuit/signal/none)。静的はトップ画面全体、アニメ付き(circuit/signal)は顔認証パネルの背景のみに描画 |
| appearance.memberListLayout | grid | メンバー一覧レイアウト(grid/compact/list) |
| appearance.memberCardStyle | status | メンバーカード1枚の見た目(status=在室状況で配色/solid=単色/outline=枠線のみ/minimal=枠線も塗りもなし/glass=すりガラス)。並べ方(memberListLayout)とは独立 |
| appearance.memberCardRoundIcon | false | メンバーカードのアイコンを円形にするか(false は角丸の四角) |
| appearance.memberPanelBg | (空) | トップ左パネルの背景色(空は既定) |
| appearance.authPanelBg | (空) | トップ右パネルの背景色(空は既定) |
| appearance.registerPanelBg | (空) | 顔登録画面の背景色(空は既定) |

### パフォーマンス(PERFORMANCE)

| キー | 既定値 | 反映 | 内容 |
|---|---|---|---|
| performance.recognitionIntervalMs | 1000 | 即時 | 顔認証の推論間隔(ms) |
| performance.recognitionStableCount | 1 | 即時 | 顔認証の連続一致回数(確認カード表示まで)。最小値は1。保存済みの0は1として扱う |
| performance.gesturePollIntervalMs | 700 | 即時 | ジェスチャー認識の間隔(ms) |
| performance.gestureStableCount | 2 | 即時 | ジェスチャーの連続一致回数。最小値は1。保存済みの0は1として扱う |
| performance.cameraFrameIntervalMs | 100 | 数秒で反映 | カメラ映像の送信間隔(ms)。100ms=10fps |
| performance.cameraJpegQuality | 75 | 数秒で反映 | カメラ映像の JPEG 品質(10-100) |
| performance.matchThreshold | 0.5 | 即時 | 照合閾値(コサイン類似度) |
| performance.matchMargin | 0.05 | 即時 | 1位2位の差がこれ未満なら該当者なし |
| performance.minFaceWidthRatio | 0.22 | 即時 | 照合する最小顔サイズ比率(近接判定)。この比率未満は「近づいてください」を表示。下げるほど遠くても認証を試みる |

カメラの送信間隔・JPEG品質は、キャプチャスレッドが 2 秒間隔で設定を読み直すため、
端末を再起動しなくても数秒で反映される(カメラは掴み直さないので映像は途切れない)。
照合パラメータ(match* / minFaceWidthRatio)は Rust 側が推論のたびに読むため即時反映される。
いずれも「保存」だけで反映され、端末の再起動は不要。

### API 接続(CONNECTION)

| キー | 内容 |
|---|---|
| getEndpoint | メンバー一覧取得 API(GET) |
| postEndpoint | 顔特徴ベクトル登録 API(POST {postEndpoint}/{username}) |
| attendanceEndpoint | 在室状況更新 API(POST) |
| wsEndpoint | 在室状況の更新通知を受け取る Socket.IO サーバー(http/https) |
| apiToken | Authorization ヘッダーへそのまま送る値(例: `Bearer xxx`) |
| externalSites | 外部サイトの一覧(`{ name, url }` の配列、最大12件)。トップ画面の地球儀ボタンからアプリ内のフルスクリーンページとして開く。複数登録すると一覧から選択、1件なら直接開く。**装飾なしの別ウィンドウで対象URLを直接開く**ため、サイト側の JavaScript もそのまま動作する。一方、サイトごとの HTTP ヘッダー付与(認証トークン等)には対応しない(ネイティブのトップレベルナビゲーションには任意ヘッダーを付与する手段が無いため)。旧設定 `portalUrl`(単一URL)は読み込み時に1件目として自動移行される → [ui/screens.md](../ui/screens.md) |
| externalSiteZoom | 外部サイトの表示ズーム倍率(0〜3、既定0)。0は自動(モニタ解像度から判定。→ [ui/screens.md](../ui/screens.md) のコンテンツズーム)。OSのHiDPI対応が正しく検出できない環境向けに、設定画面(API接続 →「外部サイトの表示倍率」)から固定値を手動指定できる |

### API ボディ(REQUEST BODY)

| キー | 既定値 |
|---|---|
| memberResponseTemplate | `[{"username":"{{username}}","name":"{{name}}","status":"{{status}}","iconUrl":"{{iconUrl}}","descriptor":"{{descriptor}}"}]` |
| memberCardSlots.title | `name` |
| memberCardSlots.subtitle | `username` |
| memberCardSlots.badge | `status` |
| memberCardSlots.icon | `iconUrl` |
| descriptorBodyTemplate | `{"descriptor": "{{descriptor}}"}` |
| attendanceBodyTemplate | `{"userName": "{{username}}", "name": "{{name}}", "newStatus": "{{status}}"}` |
| socketEventName | `statusUpdated` |
| socketPayloadTemplate | `{"userName": "{{username}}", "newStatus": "{{status}}"}` |

4つのテンプレートはいずれも「通常の JSON の、値の位置に `{{名前}}` を置く」
同じ書き方だが、**向きが2種類ある**。

- **送信**(`descriptorBodyTemplate` / `attendanceBodyTemplate`): 送る JSON の形を
  書き、`{{名前}}` の位置へ実値が埋め込まれる。
- **受信**(`memberResponseTemplate` / `socketPayloadTemplate`): 受け取る JSON の
  形を書き、`{{名前}}` を置いた位置から値を読み取る。テンプレートに書いていない
  キーは無視されるので、応答に余分な項目があっても構わない。

受信テンプレートでは配列を**要素1件分だけ**書き、その位置が一覧本体を表す。
たとえば応答が `{"data":{"members":[{"id":...}]}}` なら
`{"data":{"members":[{"id":"{{username}}", ...}]}}` と書く。ドット区切りのパス
指定ではなく、応答と同じ入れ子構造をそのまま書く点に注意。

`memberResponseTemplate` には `{{username}}` / `{{name}}` / `{{status}}` が必須
(欠けていると保存時に弾く)。`{{iconUrl}}` / `{{descriptor}}` は省略可。
`{{status}}` の**値**は `在室` / `外出` / `帰宅` のいずれかである必要がある
(位置は自由に変えられるが、値の読み替えには対応しない)。
`socketPayloadTemplate` には `{{username}}` / `{{status}}` が必須。

`memberCardSlots` はメンバーカードのどの位置にどの値を出すかの割り当てで、
値は `memberResponseTemplate` で取り出したプレースホルダー名。**表示専用の値を
独自の名前**(例 `{{team}}`)でテンプレートに足すと、そのままカードへ出せる。
空文字にするとその部分は表示されない。`icon` は画像 URL(`http`/`https`/
`data:image` のみ許可)として解釈し、URL が無い・読み込めない場合は主表示の
先頭 1 文字を表示する → [ui/screens.md](../ui/screens.md)。

`socketEventName` は購読する Socket.IO のイベント名で、空にすると既定値へ戻る。

旧設定(フィールド名を個別に持つ `memberFieldMap` / `socketUserField` /
`socketStatusField`)は、読み込み時に同じ意味のテンプレートへ自動移行される。

### 認識(RECOGNITION)

判定エリア(推論の対象範囲)とジェスチャー操作をまとめたセクション
(旧「ジェスチャー(GESTURE)」を改称し、判定エリアを追加した)。

#### 判定エリア

| キー | 既定値 |
|---|---|
| detection.faceRegion | `{ left: 0, top: 0, right: 1, bottom: 1 }`(全体) |
| detection.gestureRegion | `{ left: 0, top: 0, right: 1, bottom: 1 }`(全体) |

カメラフレームのうち、**顔認証・ジェスチャーの推論対象にする範囲**を
フレーム全体に対する 0〜1 の割合(左上原点)で指定する。背景を人が通る・
隣の席が写り込むといった誤検出を、カメラの画角を変えずに抑えるための設定。

- **フロントへ配信する映像は従来どおりフレーム全体**。絞られるのは推論の
  入力だけで、画面に映る範囲は変わらない。
- Rust 側(`src-tauri/src/settings.rs` の `load_detection`)が推論のたびに
  読み、`RgbBuf::crop` でフレームを切り出してからモデルへ渡す
  (→ `src-tauri/src/vision/mod.rs` の `RoiFrame`)。検出結果の座標は
  全フレーム座標へ戻してからオーバーレイ・戻り値に載せるため、顔枠や手の
  骨格は従来どおり正しい位置に描画される。
- 顔の判定エリアは**顔認証・顔登録・消灯中の人感復帰**の全てに適用される
  (登録できたのに認証されない、といったズレを防ぐため)。
- 顔サイズの近接判定(`performance.minFaceWidthRatio`)は、切り出し後ではなく
  **フレーム全体の幅**に対する比率で評価する。領域を絞っても既存のしきい値の
  意味が変わらないようにするため。
- 幅・高さの下限は 10%。反転・潰れた値は読み込み時に救済され、不正値は全体へ
  フォールバックするため、設定ミスで推論が止まることはない。

設定画面では簡易的な人物サンプルの上に判定エリアを重ねてプレビューし、
**グレーの部分が認識対象外**であることを示す(実カメラは開かない)。

#### ジェスチャー

| キー | 既定値 |
|---|---|
| gestureStatusMap.rock | 在室 |
| gestureStatusMap.scissors | 外出 |
| gestureStatusMap.paper | 帰宅 |

空文字は「割り当てなし(そのジェスチャーでは更新しない)」。

| キー | 既定値 | 内容 |
|---|---|---|
| rejectGesture | ThumbsDown | 確認カードで「ちがう」を意味するジェスチャー(サムズダウン👎)。空文字で無効 |
| gestureCountdownSeconds | 3 | ジェスチャー確定から在室状況の送信までのカウントダウン秒数(0〜10)。画面に 3→2→1 のアニメーションを表示し、カウント中に手を下ろすとキャンセルできる。**0 は即時送信** |

### ジェスチャー割り当ての選択UI

各ジェスチャーへのステータス割り当ては、ダークテーマで見づらい OS 標準の
プルダウンではなくボタン選択式(在室 / 外出 / 帰宅 / なし)。

同じ理由で、**設定画面では OS 標準の `<select>` を使わない**(ダークテーマで
白く塗り潰されて読めなくなるため)。選択肢はボタン選択式にすること。
メンバーカードの表示項目(APIボディ)も同じ方式。

### ログ(LOGS)/ システム(SYSTEM)

- ログ: アプリ内イベントログの閲覧。
- システム: バージョン表示、**電源操作(いずれも確認ダイアログ付き。
  旧トップ画面左下の電源パネルを統合)**、クレジット
  (作成者: 中山裕哉 24G3102 / MIT License)。
  電源操作は重さで色分けする: **再起動=黄(caution)/
  シャットダウン=赤(danger zone)/ 終了(シェルに戻る)=グレー(exit)**。
  ボタン・確認ダイアログの見出し・アイコンとも同じ配色で、終了には
  ターミナルアイコンを使う。
