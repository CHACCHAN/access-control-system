# 全体構成

## 概要

ACS2.0 は、研究室の入口に置くキオスクで、カメラの前に立った人を顔で見分け、在室・外出・帰宅の状態を記録・表示するシステムである。状態の変更は、確認画面のボタンか手の形(グー・チョキ・パー)で行う。顔認識を通さずに、待ち受けの一覧でメンバーを押して変えることもできる。

旧実装(v0.7.x、Tauri v2 + Rust + ONNX Runtime のデスクトップアプリ)は Rust・Tauri・WebKitGTK 固有の回避策が積み重なり、引き継ぎと更新が難しくなっていた。ACS2.0 は同じコンセプトを **TypeScript だけで読める Web システム**として作り直したもので、旧実装は `legacy` ブランチに残している。

この文書は「今動いているもの」の全体像をまとめる。まだ作っていない部分(画面の電源操作など)と、その設計の方針は [design-plan.md](design-plan.md) にまとめている。本番機の導入と更新は [../system/production.md](../system/production.md) にある。

## 技術スタック

| 層                       | 使うもの                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 言語                     | TypeScript のみ                                                                                                |
| 実行環境・パッケージ管理 | Bun(workspaces によるモノレポ)                                                                                 |
| サーバー                 | Hono(HTTP と WebSocket)、Prisma 7(PostgreSQL)、zod                                                             |
| キオスク画面             | React 19、React Router、Vite、Tailwind CSS v4、WebGL(カメラの青焼き表示と粒子)                                 |
| キャラクタ               | Three.js、@pixiv/three-vrm(VRM モデル)、@pixiv/three-vrm-animation(VRMA のしぐさ)                              |
| 推論                     | ブラウザの Web Worker で onnxruntime-web(WASM、SIMD、マルチスレッド)。CPU のみ                                 |
| 顔のモデル               | SCRFD `det_10g`(検出)→ `2d106det`(106 点)→ ArcFace `w600k_r50`(512 次元の顔ベクトル)。InsightFace の buffalo_l |
| 手のモデル               | MediaPipe の palm detection と handpose(OpenCV Zoo の ONNX 版)                                                 |
| 読み上げ                 | VOICEVOX Engine(公式コンテナ、CPU 版)。読み上げるセリフは llama.cpp の llama-server(CPU)で作り置きする         |
| 効果音                   | Web Audio でその場で合成(音声ファイルなし)                                                                     |
| データ                   | PostgreSQL(設定・メンバー・顔ベクトル・履歴)。Redis(作り置きのセリフと音声。消えても作り直すだけ)              |
| lint / format            | Biome                                                                                                          |
| テスト                   | `bun test`                                                                                                     |

本番機は iMac 2012(Core i7-3770、AVX2 なし、Kepler 世代の GPU は画面表示だけに使う)で、Debian 13 + Sway + Chromium のキオスクモードで動かす予定である(→ [design-plan.md](design-plan.md))。

## 構成図

```mermaid
flowchart LR
  subgraph Browser["Chromium(キオスク)"]
    UI["React の画面<br/>/kiosk /register /settings"]
    Worker["推論 Worker<br/>onnxruntime-web (WASM)"]
    Audio["Web Audio<br/>効果音・読み上げの再生"]
  end
  Cam[(カメラ)]
  subgraph Server["app(Bun + Hono)"]
    API["HTTP API<br/>/api/*"]
    WS["WebSocket<br/>/api/events"]
    Bus["イベントバス"]
    Mods["モジュール<br/>settings / members / attendance / face<br/>upstream / vision / tts / lines<br/>monitor / host / realtime"]
  end
  PG[(PostgreSQL)]
  VV["VOICEVOX Engine"]
  LLM["llm<br/>llama-server"]
  Redis[(Redis)]
  Models[("モデルの置き場所<br/>MODELS_DIR")]
  Net(("インターネット<br/>モデルの取得元"))
  Up["上流 API<br/>HTTP + Socket.IO"]

  Cam --> UI
  UI -- "ImageBitmap" --> Worker
  Worker -- "顔・手の結果" --> UI
  UI <-- "Hono RPC" --> API
  WS -- "設定・メンバー・状態の変更" --> UI
  API --- Mods
  Mods --- Bus
  Bus --- WS
  Mods --> PG
  Mods -- "声の一覧・音声合成" --> VV
  Mods -- "セリフを作る" --> LLM
  Mods -- "作り置きのセリフと音声" --> Redis
  Mods -- "初回に取得" --> Net
  Mods --> Models
  Mods <-- "取り込み・送信キュー・通知" --> Up
  API -- "モデルの配信" --> Worker
  UI --> Audio
```

- **カメラ・推論・画面描画はブラウザ側**、**データの保存・モデルの取得と配信・音声合成の中継はサーバー側**に分ける。サーバーは画像を受け取らず、ブラウザで作った顔ベクトルだけを受け取る。
- 推論をブラウザで行うのは、旧実装で Rust 側に推論を置いたために複雑になった映像の受け渡しをなくすため。カメラの映像はブラウザの中で表示と推論に使い、外へ出さない。
- 認証はない。app は `127.0.0.1` にだけ公開し、LAN から設定画面に触れないようにする。サーバーは既定で `127.0.0.1` で待ち受け(env の `HOST`)、本番の compose では app をホストのネットワークで動かし、`127.0.0.1` でだけ待ち受ける(→ [../system/production.md](../system/production.md))。API トークンなどの秘密の値は、キオスクへ送る設定では伏せる。

## リポジトリ構成

```
.devcontainer/        開発環境(workspace + PostgreSQL + Redis + VOICEVOX + llm)。data/ は bind mount の置き場所
apps/
  server/             Bun + Hono + Prisma
    prisma/           schema.prisma と migrations/
    src/index.ts      依存関係を組み立てる場所(composition root)
    src/app.ts        モジュールの routes を /api の下に束ねる
    src/lib/          env、DB、イベントバス、zip の展開
    src/modules/      モジュールごとのディレクトリ
  kiosk/              React の画面
    public/photos/    背景の写真(出典は CREDITS.md)
    public/characters/ キャラクタの VRM モデル(中身と利用条件は README.md)
    src/app/          プロバイダーとルーティング
    src/pages/        待ち受け(KioskPage)と顔の登録(RegisterPage)
    src/features/     機能ごとの部品とフック
    src/shared/       共通の部品(テーマ、WebGL、文言の差し込み、残り時間の線など)
packages/
  contracts/          サーバーとキオスクで共有する zod スキーマと型(設定・API・イベント)
    scripts/          docs/settings/settings.md の一覧を作るスクリプト
  vision/             推論の前処理・後処理(純粋な関数)と onnxruntime-web を使うエンジン
docs/                 この文書群
```

## サーバー

サーバーはモジュラモノリスで、モジュールごとに `routes`(Hono)/ `service` / `repository`(Prisma)/ `types` に分ける。**モジュール同士は直接 import せず、プロセス内のイベントバスでやり取りする。** 組み立ては `apps/server/src/index.ts` の 1 か所で行う。

| モジュール   | 役割                                                                        | 状態     |
| ------------ | --------------------------------------------------------------------------- | -------- |
| `settings`   | 設定の検証・保存・変更履歴・配信                                            | 実装済み |
| `members`    | メンバーの一覧・追加・名前の変更・削除・上流の人へのまとめ                  | 実装済み |
| `attendance` | 在室状態の変更と履歴                                                        | 実装済み |
| `face`       | 顔ベクトルの保存と、照合用の一覧(ギャラリー)の配布                          | 実装済み |
| `upstream`   | 上流 API とのミラー(全件同期)・送信キュー・Socket.IO の通知                 | 実装済み |
| `vision`     | 顔と手のモデルを初回に取得して保存し、キオスクへ配信する                    | 実装済み |
| `tts`        | VOICEVOX への中継(声の一覧と音声合成)とキャッシュ                           | 実装済み |
| `lines`      | LLM によるセリフの作り置き(天気・ニュースの話題、音声も作って Redis に置く) | 実装済み |
| `monitor`    | CPU・メモリ・温度・ネットワーク・上流 API への到達を測って配る              | 実装済み |
| `realtime`   | キオスクへの WebSocket 配信                                                 | 実装済み |
| `host`       | 本体の更新・再起動・電源オフ・音量・ログ(本番機の acs-host に頼む)          | 実装済み |
| `logs`       | イベントログの保存と表示                                                    | 未実装   |

イベントバスに流れるイベントは次のとおり。`realtime` がこれを受けて WebSocket でキオスクへ配る。

| イベント                              | 出すモジュール                         | キオスクでの使い道                                               |
| ------------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| `settings.changed`                    | settings                               | 新しい設定に切り替える                                           |
| `members.changed`                     | members / attendance / face / upstream | メンバー一覧を差し替える(一覧ごと送る。顔の枚数も一覧に含まれる) |
| `faces.changed`                       | face / members / upstream              | 照合用の顔ベクトルの一覧を取り直す                               |
| `upstream.status`                     | upstream                               | 送信待ちの件数と、設定画面の「いまのつながり」を更新する         |
| `monitor.sampled`                     | monitor                                | 画面下のステータス行を更新する(WebSocket では `monitor.sample`)  |
| `vision.models` / `vision.handModels` | vision                                 | モデルの取得の進み具合を出し、そろったら推論を始める             |
| `lines.status`                        | lines                                  | 設定の「セリフの生成」の「いまの様子」を更新する                 |

`upstream.enqueued`(attendance・face が送信ジョブを積んだときに upstream を起こす)はサーバーの中だけで使う。詳しくは [../server/modules.md](../server/modules.md)、上流 API とのやり取りは [../server/upstream.md](../server/upstream.md)、API は [../api/http-api.md](../api/http-api.md)、テーブルは [../server/database.md](../server/database.md)。

## キオスク

画面は 3 つ。どれも同じ SPA で、`apps/kiosk/src/app/App.tsx` でルーティングする。

| パス        | 画面                                                                                               | 文書                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `/kiosk`    | 待ち受けと本人確認。一覧のメンバーを押すと、顔認識を通さずに状態を変えられる(メンバーの操作の画面) | [../ui/screens.md](../ui/screens.md)、[../face-auth/face-recognition.md](../face-auth/face-recognition.md) |
| `/register` | 顔の登録                                                                                           | [../face-auth/face-registration.md](../face-auth/face-registration.md)                                     |
| `/settings` | 設定                                                                                               | [../settings/settings.md](../settings/settings.md)                                                         |

画面の外側にはプロバイダーを次の順に重ねている。内側のものは外側のものに依存する。

1. `ServerEventsProvider` — WebSocket(`/api/events`)につなぎ、切れたらつなぎ直す
2. `SettingsProvider` — 設定を読み込み、`settings.changed` で差し替える
3. `MembersProvider` — メンバー一覧と照合用の顔ベクトルの一覧を持つ
4. `VisionProvider` — 推論 Worker を作り、モデルを読み込ませ、解析を頼む窓口になる
5. `CameraProvider` — カメラの映像を 1 つだけ開いて、画面どうしで使い回す

その内側に、テーマの色(`ThemeVars`)、青焼きのフィルター(`CyanoFilter`)、効果音の仕組み(`SoundBridge`)を置く。

## 顔認識から状態の記録までの流れ

```mermaid
sequenceDiagram
  participant C as カメラ
  participant K as キオスク(画面)
  participant W as 推論 Worker
  participant S as app
  participant V as VOICEVOX

  loop 照合の間隔ごと
    K->>W: 映像の 1 枚(ImageBitmap)
    W->>W: 顔の検出 → 106 点 → 顔ベクトル(確認画面中は手も)
    W-->>K: 顔(と手)の結果
    K->>K: 登録された顔ベクトルと照合
  end
  K->>K: 同じ人と続けて一致 → 本人確認の画面
  K->>S: POST /api/attendance/:memberId(ボタンか手の形)
  S->>S: 状態を保存し、履歴を残す
  S-->>K: members.changed(WebSocket)
  K->>S: POST /api/tts/speak(読み上げる文)
  S->>V: audio_query → synthesis
  S-->>K: WAV
  K->>K: 効果音と読み上げを鳴らす
```

各段階の詳細:

- カメラの取得と表示 → [../camera/camera-capture.md](../camera/camera-capture.md)
- Worker と onnxruntime-web、モデルの取得と配信 → [../vision/inference.md](../vision/inference.md)
- 照合・本人確認・呼ばない時間 → [../face-auth/face-recognition.md](../face-auth/face-recognition.md)
- 手の形 → [../gesture/gesture-control.md](../gesture/gesture-control.md)
- 効果音と読み上げ → [../audio/sound-and-speech.md](../audio/sound-and-speech.md)
- 待ち受けに重ねるキャラクタ(状態を選んだときのしぐさ、モデルごとの声) → [../character/character.md](../character/character.md)

## 設定

すべての設定項目は `packages/contracts/src/settings/sections.ts` に zod スキーマとして定義し、設定画面はそこから自動で組み立てる。DB には初期値から変えた項目だけを保存し、保存するとすぐにキオスクとサーバーの各モジュールに反映される。→ [../settings/settings.md](../settings/settings.md)

## 開発環境

VS Code の Dev Containers で `.devcontainer/` を開くと、Bun の作業用コンテナと PostgreSQL・Redis・VOICEVOX・llm(llama-server)が立ち上がる。`bun run dev` でサーバー(:3000)とキオスク(:5173)が起動し、キオスクの `/api` はサーバーへ中継される。→ [../system/development.md](../system/development.md)
