# ACS2.0 設計書(ドラフト)

> Access Control System 2.0 — 顔認証・ジェスチャーによる研究室の在室管理キオスク
> 状態: 計画中(2026-11-26 時点)。旧実装(Tauri + Rust)は `legacy` ブランチに保存。

## 1. 背景と目的

旧実装(v0.7.x)は Tauri v2 + Rust + ONNX Runtime によるデスクトップアプリだった。Rust・Tauri・WebKitGTK 固有の回避策が積み重なり、引き継げる人がいない・更新が難しい状態になっている。

ACS2.0 は同じコンセプト(顔で本人を特定し、ジェスチャーかタップで在室状態を更新する)を、**TypeScript だけで読める Web システム**として作り直す。

## 2. 決定事項

| 項目                   | 決定                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------- |
| 言語                   | TypeScript のみ                                                                    |
| バックエンド           | Bun + Hono + Prisma(モジュラモノリス)                                              |
| フロントエンド         | React(Vite)                                                                        |
| データ                 | PostgreSQL(設定・mirror・履歴・送信キュー)、Redis(一時状態・pub/sub・キャッシュ)   |
| TTS                    | VOICEVOX Engine 公式コンテナ(CPU 版)                                               |
| 推論                   | ブラウザ内で WASM による CPU 推論(onnxruntime-web、Web Worker)。GPU は画面表示専用 |
| 実行基盤               | Docker Compose(サーバー側のみ)。Chromium はホストで動かす                          |
| ホスト                 | Debian 13 最小構成(デスクトップ環境なし)+ Sway(キオスク)+ Chromium キオスクモード  |
| 上流 API               | 引き続き正本として使う。ローカル Postgres にミラーし、書き込みは送信キュー経由     |
| 上流が停止しているとき | 書き込みはキューに溜め、復旧後に再送する                                           |
| 設定                   | **ハードコードしない。基本すべて設定画面から変更できる**                           |
| 設定画面へのアクセス   | キオスク本体からのみ。パスワードなし(研究室メンバーのみが使う前提)                 |
| 台数                   | キオスクは 1 台のみ(今後も増やさない)                                              |
| 廃止する機能           | 外部サイト表示                                                                     |
| レジストリ             | GHCR。GitHub のリリースで自動ビルド                                                |

## 3. 全体構成

```mermaid
flowchart LR
  subgraph Host["ホスト: Debian 13 (iMac 2012)"]
    Cam[(USB / 内蔵カメラ)]
    subgraph Sway["Sway (Wayland コンポジタ)"]
      Chromium["Chromium キオスク<br/>React SPA + 推論 Worker (WASM)"]
    end
    SwaySock[/Sway IPC ソケット/]
    DBus[/システム D-Bus<br/>logind/]
    subgraph Compose["Docker Compose"]
      App["app<br/>Bun + Hono"]
      PG[(PostgreSQL)]
      Redis[(Redis)]
      VV["voicevox<br/>(CPU)"]
    end
  end
  Upstream["上流 API<br/>HTTP + Socket.IO"]

  Cam --> Chromium
  Chromium <-- "HTTP (Hono RPC) / WebSocket<br/>127.0.0.1" --> App
  App --> PG
  App --> Redis
  App --> VV
  App -- "画面の点灯・消灯" --> SwaySock
  App -- "再起動・電源断" --> DBus
  App <-- "同期 / 送信キュー / 受信" --> Upstream
```

ポイント:

- **カメラ・推論・画面描画はブラウザ側**、**データ・上流との通信・ホスト操作はサーバー側**に分ける。
- app はポートを `127.0.0.1` にだけ公開する。設定画面は認証なしなので、LAN から触れないようにする。Postgres・Redis・VOICEVOX はホストに公開しない。

## 4. ホスト構成

### 4.1 OS の導入

- Debian 13 netinst のソフトウェア選択は「SSH server」と「標準システムユーティリティ」だけにする。
- 追加で入れるパッケージ:
  - `sway`、`chromium`、`fonts-noto-cjk`
  - `pipewire`、`wireplumber`(音声)
  - `docker-ce`(Docker 公式リポジトリから)
  - `firmware-misc-nonfree`(nouveau 用のファームウェア)
- GPU は nouveau で動かす。Kepler 世代なので、画面表示に使えれば十分とする。

### 4.2 起動の流れ

1. systemd で Docker が起動し、compose のサービスが `restart: unless-stopped` で立ち上がる。
2. tty1 にキオスク用ユーザーで自動ログインする(getty の override、または greetd)。
3. Sway を起動する。Sway の設定でバーや操作用のキーバインドを最小限にし、Chromium を全画面で起動する。
4. Chromium はキオスクモードで `http://127.0.0.1:<port>/kiosk` を開く。app のヘルスチェックが通るまで待ってから開く。

### 4.3 Chromium の設定

| 目的                             | 方法                                                                       |
| -------------------------------- | -------------------------------------------------------------------------- |
| カメラ許可のダイアログを出さない | 管理ポリシー `VideoCaptureAllowedUrls` に `http://127.0.0.1:<port>` を登録 |
| 音声の自動再生                   | `--autoplay-policy=no-user-gesture-required`                               |
| Wayland で直接動かす             | `--ozone-platform=wayland`                                                 |
| 余計なダイアログを出さない       | `--kiosk --noerrdialogs --disable-session-crashed-bubble` など             |

### 4.4 コンテナからホストを操作する

| 操作             | 手段                                                                  | コンテナへのマウント                                                                                                 |
| ---------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 画面の点灯・消灯 | Sway IPC(`output * power off/on`)                                     | `$XDG_RUNTIME_DIR` のディレクトリごと(ソケット名 `sway-ipc.<uid>.<pid>.sock` は起動のたびに変わるため、app 側で探す) |
| 再起動・電源断   | logind の D-Bus(`org.freedesktop.login1.Manager.Reboot` / `PowerOff`) | `/run/dbus/system_bus_socket`                                                                                        |

- Sway のソケットはユーザー権限で守られているので、app コンテナの uid/gid をキオスク用ユーザーと揃える。
- logind の操作は polkit のルールで、キオスク用ユーザーにだけ許可する。
- これらの設定ファイル一式は `prod/host/` に置き、導入スクリプトで再現できるようにする。

## 5. リポジトリ構成

Bun workspaces によるモノレポ。

```
.devcontainer/      devcontainer.json, Dockerfile, compose.yaml
.github/workflows/  ci.yaml, release.yaml
apps/
  server/           Bun + Hono + Prisma。ビルド済みの SPA もここから配信する
    prisma/         schema.prisma, migrations/
    src/modules/    モジュールごとのディレクトリ(6 章)
  kiosk/            React SPA(キオスク画面と設定画面)
packages/
  contracts/        zod スキーマ(設定・API・イベント)。サーバーとフロントで共有
  vision/           ブラウザ用の推論パイプライン(Web Worker)
prod/
  compose.yaml
  Dockerfile        app イメージ(マルチステージ)
  .env.example
  host/             sway の設定, systemd unit, polkit ルール, Chromium のポリシー, 導入スクリプト
docs/
```

## 6. サーバーのモジュール

各モジュールは `routes`(Hono)/ `service` / `repository`(Prisma)の 3 層で作る。**モジュール同士は直接 import せず、プロセス内のイベントバスでやり取りする。** 外部に見せるのは各モジュールの公開インターフェースだけにする。

| モジュール   | 役割                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| `settings`   | 設定スキーマの登録・検証、Postgres への保存、変更履歴、変更の配信                                        |
| `upstream`   | 上流 API とのつなぎ口。項目名の対応表、全件同期、Socket.IO の受信、送信キュー(outbox)の処理              |
| `members`    | mirror からの読み出し。顔ベクトル一覧の配布                                                              |
| `attendance` | 状態変更の受け付け、ローカルへの反映、送信キューへの登録、履歴の保存                                     |
| `face`       | 顔の登録(ベクトルの保存と送信キューへの登録)                                                             |
| `tts`        | VOICEVOX への中継、読み上げる文の雛形、生成した音声のキャッシュ                                          |
| `host`       | 画面の点灯・消灯、再起動・電源断、定時再起動。**実行先を `sway` / `mock` で切り替え可能**(開発中は mock) |
| `monitor`    | CPU・メモリ・温度・ネットワーク(IP と通信量)・上流 API への到達性を定期的に測り、イベントバスに流す      |
| `realtime`   | キオスクへの WebSocket 配信(会員の更新、設定の変更、キューの状態)                                        |
| `logs`       | イベントログを Postgres に保存し、設定画面から見られるようにする                                         |

### 6.1 上流のミラーと送信キュー

```mermaid
sequenceDiagram
  participant K as キオスク
  participant A as attendance
  participant O as outbox (Postgres)
  participant U as upstream
  participant UP as 上流 API

  K->>A: 状態変更(在室 → 外出)
  A->>A: mirror を更新し、履歴を保存
  A->>O: 送信ジョブを登録(同じトランザクション)
  A-->>K: 即座に完了と返す
  U->>O: 送信待ちのジョブを取り出す
  U->>UP: POST
  alt 成功
    U->>O: done にする
  else 失敗・タイムアウト
    U->>O: 待ち時間を延ばして再試行を予約する
  end
```

- **生データも保存する**: 上流から受け取った JSON は、そのまま `raw`(jsonb)として保存する。項目名の対応表から計算した列も一緒に保存する。対応表を直したときは、上流に問い合わせ直さず `raw` から計算し直せる。
- **対応表は設定で編集する**: 旧実装のテンプレート(`{{key}}` を使った置き換え)の考え方を引き継ぐ。読む方向(上流のデータ → mirror)にも、書く方向(送信の body)にも使う。
- **送信キューの順序**: 同じメンバーのジョブは登録順に送る。
- **衝突の扱い**: 送信待ちのジョブが残っているメンバーについては、全件同期で上流の値が届いても、**ローカルの値を優先する**。送信が終わったあとの同期で揃える。
- **ジョブの起こし方**: ジョブを登録したら、Redis の pub/sub で送信処理を起こす。Redis が使えないときのために、一定間隔で取り出しにも行く。
- **見える化**: 送信待ちの件数、最後に同期できた時刻、上流への接続状態を、キオスクの画面と設定画面に表示する。

### 6.2 監視(`monitor`)

Bun から `node:os` と `/proc`・`/sys` を直接読む。追加のパッケージや外部コマンドは使わない。

| 値                     | 読む先                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| CPU 使用率             | `/proc/stat` の前回との差(idle + iowait を空きとして数える)                                 |
| メモリ                 | `/proc/meminfo` の `MemTotal` と `MemAvailable`                                             |
| 温度                   | `/sys/class/hwmon` の `coretemp` など。なければ `/sys/class/thermal` の最高値               |
| IP・MAC                | `os.networkInterfaces()`                                                                    |
| リンクの状態・速度     | `/sys/class/net/<名前>/operstate`, `speed`                                                  |
| 通信量                 | `/proc/net/dev` の前回との差                                                                |
| デフォルトゲートウェイ | `/proc/net/route`                                                                           |
| 上流 API               | `upstream.membersEndpoint` に HEAD を送り、応答までの時間を測る(応答があれば届いたとみなす) |

- 測る間隔、上流を確かめる間隔、画面に出さないインターフェース名(前方一致)は設定の「システムの状態」で変える。
- 測った値は `monitor.sampled` としてイベントバスに流し、`realtime` が `monitor.sample` としてキオスクへ配る。最新の値は `GET /api/monitor` でも取れる。
- **コンテナの中で動かす場合の注意**: `/proc/stat` と `/proc/meminfo` はホスト全体の値になるが、ネットワークはコンテナ自身のもの(ブリッジの IP)が見える。本番でホストの IP と通信量を出すには、app コンテナを `network_mode: host` で動かす(`prod/` を作るときに決める)。

## 7. データモデル(案)

Prisma スキーマの叩き台。名前や型は実装時に詰める。

| モデル              | 主な項目                                                                    | 用途                                     |
| ------------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| `Setting`           | `key`, `value`(jsonb), `updatedAt`                                          | 設定値。設定画面で保存した項目だけを持つ |
| `SettingRevision`   | `key`, `before`, `after`, `changedAt`                                       | 設定の変更履歴                           |
| `Member`            | `upstreamId`, `name`, `status`, `iconUrl`, `raw`(jsonb), `syncedAt`         | 上流メンバーの mirror                    |
| `FaceDescriptor`    | `memberId`, `vector`(512 次元), `source`(upstream / local), `createdAt`     | 照合用の顔ベクトル                       |
| `AttendanceEvent`   | `memberId`, `from`, `to`, `trigger`(gesture / tap / upstream), `at`         | 在室状態の履歴(新機能)                   |
| `OutboxJob`         | `kind`, `payload`(jsonb), `state`, `attempts`, `nextAttemptAt`, `lastError` | 上流への送信キュー                       |
| `UpstreamSyncState` | `lastFullSyncAt`, `lastEventAt`, `lastError`                                | 同期の状態                               |
| `EventLog`          | `level`, `source`, `message`, `context`(jsonb), `at`                        | アプリのログ                             |

状態は旧実装と同じく `在室` / `外出` / `帰宅` の 3 つから始める。ただし、表示名・色・読み上げ文・ジェスチャーとの対応は設定で変えられるようにする。

## 8. 設定の方針

- **スキーマが正**: すべての設定項目は `packages/contracts` に zod スキーマとして定義する。型・初期値・範囲・説明文・設定画面での分類もここに書く。
- **初期値だけはコードに持つ**: DB には、設定画面で変更した項目だけを保存する。画面で「初期値に戻す」ができる。
- **設定画面はスキーマから自動で組み立てる**: 項目を追加するときは、スキーマに 1 行足せば画面に出るようにする。数値はスライダー、列挙値は選択肢、という形で型に応じた部品を自動で選ぶ。
- **変更はすぐ反映する**: 保存したら `realtime` 経由でキオスクとサーバーの各モジュールに通知する。再起動が必要な項目はスキーマに印を付け、画面に表示する。
- **env に置くのは起動に必要なものだけ**: DB・Redis の接続先、上流 API のトークンなどの秘密情報。設定画面を開く前に必要になるものに限る。

旧実装の設定項目(閾値、タイミング、ジェスチャーの対応、カードの表示、テーマ、検出領域など)は基本的にすべて引き継ぐ。

## 9. フロントエンド(`apps/kiosk`)

- 画面は `/kiosk`(キオスク)と `/settings`(設定)。設定画面への入り方(画面の隅を長押しするなど)は UI の検討で決める。
- サーバーとの通信は Hono RPC(`hc`)で型を共有する。プッシュは WebSocket で受ける。
- 画面の作りは「飲食店のキオスク」を目標に、別途相談しながら詰める。

### 9.1 推論(`packages/vision`)

- **カメラ**: `getUserMedia` で取得し、ImageBitmap として Web Worker に渡す。
- **推論**: Worker 内で onnxruntime-web(WASM、SIMD とマルチスレッドを使う)を動かす。
  - マルチスレッドには SharedArrayBuffer が必要なので、app は COOP/COEP ヘッダーを付けて配信する。
  - i7-3770 には AVX2 がないが、WASM の SIMD128 は SSE4.1 相当なので問題ない。
- **モデルは旧実装と同じものを使う**:
  - 顔: SCRFD(`det_10g`)→ 106 点ランドマーク → ArcFace(`w600k_r50`)
  - 手: MediaPipe の palm detection と handpose(OpenCV Zoo の ONNX 版)
  - **ArcFace は変えられない。** 上流にある顔ベクトルは `w600k_r50` で作られているので、別のモデルにすると全員の再登録が必要になる。
- **照合はブラウザ側で行う**: 顔ベクトル一覧(512 次元 × 人数分)を手元に持ち、コサイン類似度で計算する。閾値、2 位との差、顔の最小サイズ、検出領域などはすべて設定項目にする。
- **ジェスチャー判定**: 旧実装のルール(指が伸びているかの判定)と、状態遷移(連続検出 → カウントダウン → 確定)の考え方を引き継ぐ。
- **モデルの置き場所**: イメージには含めず、初回起動時に volume へダウンロードして app から配信する。InsightFace の buffalo_l は非商用ライセンスなので、公開イメージで再配布しないため。

### 9.2 画面の電源と人の検出

- 人がいるかどうかの判定はブラウザが行う。暗くする・消す・点けるの指示は `host` モジュールに出す。
- 画面が消えている間もカメラと顔検出は低い頻度で動かし続け、顔が映ったら画面を点ける。
- 暗くするまでの時間、消すまでの時間、検出の頻度などはすべて設定項目にする。

### 9.3 音声

- 効果音と TTS は、どちらもブラウザの Web Audio で鳴らす。旧実装で WebKitGTK に出ていた問題は Chromium では起きない想定。
- 読み上げる文(例: 「{name}さん、おかえりなさい」)は状態ごとに設定で編集できる。話者・話速も設定項目にする。

## 10. 開発環境(`.devcontainer/`)

- compose で `workspace`(Bun)、`postgres`、`redis`、`voicevox` を立ち上げる。
- ブラウザはホストのものを使う。転送された `localhost` を開けばカメラも使える。
- `host` モジュールは `mock` で動かす。
- 本番と同じ Postgres・Redis・VOICEVOX のイメージとバージョンを使う。

## 11. CI/CD

| ワークフロー   | タイミング                      | 内容                                                                                                  |
| -------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ci.yaml`      | PR と push                      | `bun install` → 型チェック → lint → テスト                                                            |
| `release.yaml` | GitHub のリリースを公開したとき | buildx で app イメージを作り、`ghcr.io/chacchan/access-control-system:<version>` と `:latest` に push |

- 対象は linux/amd64 のみ。
- 本番での更新は `docker compose pull && docker compose up -d`。マイグレーションは app の起動時に `prisma migrate deploy` で流す。

## 12. 未決事項

- [ ] UI/UX の設計(飲食店キオスク風)。設定画面への入り方
- [ ] 本番の app コンテナを `network_mode: host` にするか(6.2 節。しないとステータスバーの IP がコンテナのものになる)
- [ ] 送信キューで、同じメンバーの連続した状態変更を最後の 1 件にまとめて送るか、全件送るか(上流が履歴を持っているかによる)
- [ ] 実機での確認: Sway + nouveau での表示、WASM 推論の速度(特に `w600k_r50`)
- [ ] 起動時の自己診断(旧実装の BootCheck に当たるもの)を残すか、どこまでやるか
- [ ] lint/format のツール(Biome を想定)、テスト方針(`bun test` と、必要なら Playwright)
