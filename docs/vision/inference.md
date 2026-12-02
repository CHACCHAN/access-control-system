# ブラウザ内推論

## 概要

顔と手の推論は、すべてキオスクのブラウザ(Chromium)の中で行う。Web Worker で onnxruntime-web を WASM で動かし、CPU だけで推論する。GPU は画面の表示(青焼き・粒子)専用で、推論には使わない。サーバーはモデルのファイルを用意して配信するだけで、画像も推論も扱わない。顔ベクトルもブラウザで作ってからサーバーへ送る。

本番機の iMac 2012(Core i7-3770)は AVX2 を持たないが、WASM の SIMD128 は使えるので、SIMD とマルチスレッドに対応した WASM で動かす。

この文書は推論の基盤(Worker の構成、onnxruntime-web の使い方、モデルの取得と配信、前処理と後処理)を扱う。結果の使い方はそれぞれ次の文書にある。

- 顔の照合と本人確認の流れ → [顔認識と本人確認](../face-auth/face-recognition.md)
- 顔の登録 → [顔の登録](../face-auth/face-registration.md)
- 手の形の判定と操作 → [ジェスチャー](../gesture/gesture-control.md)
- カメラの取得と、解析に渡すフレームの流れ → [カメラの取得と表示](../camera/camera-capture.md)

```mermaid
flowchart LR
  subgraph Origin["取得元(設定で変えられる)"]
    IF["InsightFace<br>buffalo_l.zip"]
    OZ["OpenCV Zoo<br>手の ONNX × 2"]
  end
  subgraph Server["サーバー(apps/server の vision モジュール)"]
    FaceSvc["顔のモデル<br>service.ts"]
    HandSvc["手のモデル<br>hands.ts"]
    Dir[("MODELS_DIR")]
    Route["GET /api/vision/models/:name<br>(ETag)"]
  end
  subgraph Kiosk["キオスク(Chromium)"]
    VP["VisionProvider"]
    Worker["face.worker.ts"]
    Cache[("Cache Storage<br>acs-face-models")]
    ORT["onnxruntime-web<br>(WASM)"]
  end

  IF --> FaceSvc
  OZ --> HandSvc
  FaceSvc -- "3 つだけ展開" --> Dir
  HandSvc --> Dir
  Dir --> Route
  FaceSvc -. "vision.models" .-> VP
  HandSvc -. "vision.handModels" .-> VP
  VP -- "init / analyze" --> Worker
  Worker -- "If-None-Match" --> Route
  Worker <--> Cache
  Worker --> ORT
```

## 関係するファイル

| ファイル                                            | 役割                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `packages/contracts/src/vision.ts`                  | モデルのファイル名(`FACE_MODELS` / `HAND_MODELS`)と、モデルの状態の型(`VisionModelsStatus`) |
| `apps/server/src/modules/vision/service.ts`         | 顔のモデルの取得(zip を取って 3 つだけ展開)                                                 |
| `apps/server/src/modules/vision/hands.ts`           | 手のモデルの取得(2 つのファイルを個別に取る)                                                |
| `apps/server/src/modules/vision/routes.ts`          | モデルの状態とファイルの配信                                                                |
| `apps/server/src/lib/zip.ts`                        | 必要なファイルだけを流しながら取り出す zip の展開                                           |
| `apps/server/src/lib/env.ts`                        | `MODELS_DIR`                                                                                |
| `apps/kiosk/src/features/vision/VisionProvider.tsx` | Worker を 1 つ動かし、モデルの状態を追い、`analyze` を提供する                              |
| `apps/kiosk/src/features/vision/face.worker.ts`     | 推論を受け持つ Worker。モデルの読み込みとキャッシュ                                         |
| `apps/kiosk/src/features/vision/protocol.ts`        | 画面と Worker の間のメッセージの型                                                          |
| `apps/kiosk/src/features/vision/useFaceLoop.ts`     | 一定の間隔で解析を繰り返すフック                                                            |
| `packages/vision/src/engine.ts`                     | onnxruntime-web を使う部分(`FaceEngine` / `HandEngine`)                                     |
| `packages/vision/src/*.ts`(engine 以外)             | 前処理と後処理、照合の純粋な関数                                                            |
| `apps/kiosk/vite.config.ts`                         | 開発時の COOP/COEP ヘッダー、onnxruntime-web の配信方法                                     |

## モデル

旧実装と同じモデルを使う。ファイル名は `packages/contracts/src/vision.ts` に固定で書いてあり、前処理と後処理はこれらに合わせて書いているので、**ファイル名だけを差し替えることはできない**。変えられるのは取得元の URL だけである。

| 用途                 | ファイル                                     | 大きさ      | 入力                                 | 主な出力                                                       |
| -------------------- | -------------------------------------------- | ----------- | ------------------------------------ | -------------------------------------------------------------- |
| 顔の検出(SCRFD)      | `det_10g.onnx`                               | 約 16.9 MB  | `[1, 3, S, S]`(S は 320 / 480 / 640) | 確からしさ・枠・5 点(stride 8 / 16 / 32 の 3 段 × 3 種 = 9 本) |
| 106 点のランドマーク | `2d106det.onnx`                              | 約 5.0 MB   | `[1, 3, 192, 192]`                   | 106 点(−1〜1 の座標)                                           |
| 顔ベクトル(ArcFace)  | `w600k_r50.onnx`                             | 約 174.4 MB | `[1, 3, 112, 112]`                   | 512 次元                                                       |
| 手のひらの検出       | `palm_detection_mediapipe_2023feb.onnx`      | 約 3.9 MB   | `[1, 192, 192, 3]`                   | 枠と 7 点のずれ(2016 × 18)、確からしさ(2016)                   |
| 指の 21 点           | `handpose_estimation_mediapipe_2023feb.onnx` | 約 4.1 MB   | `[1, 224, 224, 3]`                   | 21 点(63)、確からしさ(1)、左右(1)、実空間の 21 点(63)          |

大きさは開発環境で取得した実ファイルのもの。顔の 3 つは InsightFace の `buffalo_l` に入っているもの、手の 2 つは OpenCV Zoo が MediaPipe のモデルを ONNX に変換したものである。

**ArcFace(`w600k_r50`)は変えられない。** 上流にある顔ベクトルもこのモデルで作られているので、別のモデルにすると全員の顔を登録し直すことになる。

### ライセンスとイメージに含めない理由

- InsightFace の学習済みモデル(`buffalo_l`)は非商用のライセンスである。リポジトリ(MIT)にも、GHCR で公開する app のコンテナイメージ(`prod/Dockerfile`)にも含めない。含めると再配布になるため、サーバーが起動時に設定の取得元から取ってきて `MODELS_DIR` に置く。設定の説明文にも「非商用ライセンスなので配布はしない」とある。
- 手の 2 つは Apache 2.0 である。こちらも顔のモデルとは別の仕組み(`hands.ts`)で、同じように起動時に取得元から取る。手のモデルが取れなくても顔認識は動く。
- `.gitignore` で `*.onnx` と `models/` を除外している。

## サーバー側: モデルの取得と配信

### 置き場所(`MODELS_DIR`)

モデルの置き場所は環境変数 `MODELS_DIR`(`apps/server/src/lib/env.ts`、既定値 `data/models`。サーバーの作業ディレクトリからの相対パス)で決める。顔の 3 つと手の 2 つは同じディレクトリに置く。

- 開発環境では `.devcontainer/compose.yaml` が `/access-control-system/.devcontainer/data/models` を指定している。プロジェクト内への bind mount で git の対象外。ディレクトリは `.devcontainer/postCreateCommand.sh` が作る。
- 本番では `prod/compose.yaml` がホストの `/srv/acs/shared/data/models` をコンテナの `/data/models` に bind する(イメージの `MODELS_DIR` の既定)。app は uid 1000 で動くので、そのディレクトリは uid 1000 が書けるようにしておく。書けないと app は起動の時点で理由を出して止まる(`prod/entrypoint.sh`。→ [本番機の導入と運用](../system/production.md))。コンテナを作り直しても(更新しても)モデルは取り直さない。
- 作業中のファイルとして、顔は `.download.zip`(取得したアーカイブ)、顔と手の両方で `<ファイル名>.part`(書きかけ)を同じディレクトリに作る。どちらも終われば消える。

### 顔のモデル(`service.ts`)

```mermaid
flowchart TD
  start["start()(サーバーの起動時)"] --> check["checking<br>3 つともあり、大きさが 0 でないか"]
  check -- "そろっている" --> ready["ready"]
  check -- "足りない" --> url{"vision.modelArchiveUrl<br>が空?"}
  url -- "空" --> err["error<br>理由と再試行の時刻"]
  url -- "あり" --> dl["downloading<br>.download.zip に保存<br>500 ms ごとに進み具合"]
  dl --> ex["extracting<br>3 つだけを .part に展開<br>大きさを確かめて名前を変える"]
  ex --> check2["もう一度確かめる"]
  check2 --> ready
  dl -- "失敗" --> err
  ex -- "失敗" --> err
  err -- "vision.downloadRetrySeconds 後" --> check
  err -- "取得元の URL を直した" --> check
```

- **確かめる内容** — 3 つのファイルがあり、大きさが 0 でないことだけを見る。中身(ハッシュ)は確かめない。
- **取得** — 設定 `vision.modelArchiveUrl` の URL を、リダイレクトをたどって取る。応答の本文を流しながら `MODELS_DIR/.download.zip` に書き、受け取った量を 500 ms ごとに `downloading` の状態で知らせる。`Content-Length` があるのに受け取った量と合わなければ「取得が途中で切れました」で失敗にする。
- **展開** — `readZipEntries` で zip の中身の一覧を読み、3 つのモデルをファイル名(`baseName`。zip の中のディレクトリは無視する)で探す。`genderage.onnx` などほかのファイルは展開しない。1 つでも見つからなければ「取得した zip に ○○ が入っていません」で失敗にする。それぞれ `<ファイル名>.part` に書き出し、大きさが zip に書かれた大きさと合ったら本来の名前に変える。
- **後始末** — 成功しても失敗しても `.download.zip` は消す。
- **同時に 1 回だけ** — `ensure()` は、取得が走っている最中に呼ばれたら同じ Promise を返す。二重に取得することはない。

### zip の展開(`apps/server/src/lib/zip.ts`)

追加のパッケージを使わずに、zip から必要なファイルだけを取り出す。数百 MB のアーカイブをメモリに載せないよう、ディスクから必要な部分だけを読む。

1. ファイルの末尾(最大 22 + 65535 バイト)から終端レコード(EOCD)を探す。
2. 終端レコードが示す中央ディレクトリだけを読み、ファイル名・圧縮方式・大きさ・ローカルヘッダーの位置の一覧を作る。
3. 取り出すファイルは、ローカルヘッダーを読んでデータの範囲を求め、`Blob.slice` で流す。無圧縮(方式 0)ならそのまま、deflate(方式 8)なら標準の `DecompressionStream("deflate-raw")` に通す。

ZIP64(エントリ数が 0xffff、または中央ディレクトリの位置が 0xffffffff のもの)と暗号化された zip には対応しない。モデルの配布物はどちらも使っていない。

### 手のモデル(`hands.ts`)

- 2 つのファイルを、それぞれの設定の URL(`vision.palmModelUrl` / `vision.handposeModelUrl`)から順に取る。すでにある(大きさが 0 でない)ファイルは取らない。
- `<ファイル名>.part` に書き、0 バイトか `Content-Length` と合わなければ「途中で切れました」で失敗にし、合えば本来の名前に変える。
- 進み具合は、それぞれのファイルの取得を始めたときに `receivedBytes: 0` を 1 回知らせるだけで、途中経過は出さない。
- 状態は顔と別に持ち、`vision.handModels` で知らせる。失敗したときのやり直しと、URL を直したときの動きは顔と同じ。

### 失敗したときと、設定を直したとき

- 失敗したら `error` にし、理由(`message`)と次に試す時刻(`retryAt`)を知らせ、設定 `vision.downloadRetrySeconds`(既定 300 秒)後に最初からやり直す。
- 取得元の URL の設定(顔は `vision.modelArchiveUrl`、手は `vision.palmModelUrl` / `vision.handposeModelUrl`)を保存したとき、その時点の状態が `error` なら、再試行の時刻を待たずにすぐやり直す。
- `ready` のときや取得中に URL を直しても何もしない。すでにあるモデルは取り直さない。別のファイルに入れ替えたいときは、`MODELS_DIR` の該当するファイルを消してからサーバーを起動し直す。
- サーバーが動いている間にファイルを消しても状態は `ready` のままで、そのファイルの配信だけが 404 になる。

### 状態(`VisionModelsStatus`)

| `state`       | 中身                                                              | 意味                           |
| ------------- | ----------------------------------------------------------------- | ------------------------------ |
| `checking`    | —                                                                 | ファイルを確かめている         |
| `downloading` | `receivedBytes`、`totalBytes`(`Content-Length` がなければ `null`) | 取得元から取っている           |
| `extracting`  | —                                                                 | zip を展開している(顔だけ)     |
| `ready`       | `files`(ファイル名と大きさの一覧)                                 | 使える                         |
| `error`       | `message`、`retryAt`(ISO 8601 の時刻)                             | 失敗した。`retryAt` にやり直す |

状態が変わるたびに、サーバー内のイベントバスに `vision.models`(顔)/ `vision.handModels`(手)を流し、`realtime` モジュールが WebSocket で `{ type: "vision.models" | "vision.handModels", status }` の形でキオスクへ配る。今の状態は `GET /api/vision/models`(顔)と `GET /api/vision/hand-models`(手)でも取れる。

### 配信(`GET /api/vision/models/:name`)

- 顔のモデル、手のモデルの順に `:name` を探す。5 つのどれでもない、その側の状態が `ready` でない、ファイルがない、のどれかなら 404(`{ "error": "モデルがまだ用意できていません" }`)を返す。
- ETag は `"<大きさの 16 進>-<更新時刻(ミリ秒)の 16 進>"`。ファイルを取り直すと更新時刻が変わるので ETag も変わる。
- `If-None-Match` が ETag と一致すれば 304(本文なし)を返す。
- それ以外は 200 で、`Content-Type: application/octet-stream`、`Content-Length`、`ETag`、`Cache-Control: no-cache` を付け、ファイルを流しながら送る。
- サーバーは `idleTimeout: 0` で起動する(`apps/server/src/index.ts`)。大きいモデル(`w600k_r50` は約 170 MB)を送り終わる前に接続を切らないため。

API の全体は [HTTP API と WebSocket](../api/http-api.md)、サーバーのモジュール構成は [サーバーのモジュール](../server/modules.md) にある。

## キオスク側: Worker の構成

`VisionProvider`(`apps/kiosk/src/features/vision/VisionProvider.tsx`)は `apps/kiosk/src/app/App.tsx` でルーティング全体を包み、推論の Worker を 1 つだけ動かす。待ち受け画面と顔の登録画面はこの 1 つを共有する。Worker は `new Worker(new URL("./face.worker.ts", import.meta.url), { type: "module" })` で作る。

### 準備の段階(`VisionState`)

| `phase`   | 中身                                                   | 意味                                                                                    |
| --------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `models`  | サーバーの顔のモデルの状態                             | 顔のモデルがまだ `ready` でない(取得中・失敗を含む)                                     |
| `loading` | —                                                      | Worker がモデルを読み込んでいる                                                         |
| `ready`   | `threads`(実際のスレッド数)、`hands`(手も判定できるか) | 解析できる                                                                              |
| `error`   | `message`                                              | Worker の初期化に失敗した、または Worker が落ちた。`vision.restartSeconds` 後に作り直す |

```mermaid
stateDiagram-v2
    [*] --> models
    models --> loading : 顔のモデルが ready になり、設定を読めた
    loading --> ready : Worker が ready を返した
    loading --> error : Worker が error を返した・落ちた
    ready --> error : Worker が落ちた
    ready --> loading : 手のモデルの状態・スレッド数が変わった(Worker を作り直す)
    error --> loading : 手のモデルの状態・スレッド数が変わった(Worker を作り直す)
    error --> loading : vision.restartSeconds たった(Worker を作り直す)
    ready --> models : 顔のモデルが ready でなくなった
```

- モデルの状態は、WebSocket がつながるたび(再接続を含む)に `GET /api/vision/models` と `GET /api/vision/hand-models` で取り直し、その後は `vision.models` / `vision.handModels` のイベントで追う。
- Worker は「顔のモデルが `ready`」かつ「設定を読めた」ときに作る。「顔のモデルが `ready` か」「手のモデルが `ready` か」「`vision.threads`」のどれかが変わると、Worker を止めて(`terminate`)作り直す。手のモデルがあとから届いた場合も、作り直して手の判定を使えるようにする。
- Worker を止めるとき、返事を待っている要求には「顔認識を止めました」のエラーを返す。
- Worker が落ちた(`error` イベント)ときは、`console.warn("[vision] 顔認識の Worker でエラーが起きました", …)` を出し、返事を待っている要求にそのエラーを返してから `error` にする。返事を待ったまま解析のループが止まらないようにするため。
- **`error` から立ち直る** — `error` になったら、設定 `vision.restartSeconds`(既定 30 秒)だけ待って Worker を止め、作り直す(モデルの読み込みからやり直す。`console.info("[vision] 顔認識を準備し直します(N 回目)")`)。また失敗したら同じ間隔でやり直し続ける。待っている間に上の 3 つのどれかが変わったときは、待たずにすぐ作り直す。
- 作り直しても、モデルが変わっていなければサーバーへの問い合わせは 304 で済む(次節)。ただし onnxruntime のセッションは毎回作るので CPU を使う。`vision.restartSeconds` を短くしすぎないこと。
- 画面では、待ち受けと顔の登録のカメラ枠の左下に、準備中は `kioskText.modelsPreparing`、顔のモデルの取得に失敗しているか `error` のときは `kioskText.modelsFailed` の文を出す。取得の進み具合(`receivedBytes`)と手のモデルの状態は、今は画面に出していない。

### 通信の形(`protocol.ts`)

```mermaid
sequenceDiagram
    participant VP as VisionProvider
    participant W as face.worker.ts
    participant S as サーバー

    VP->>W: init { id, models, threads }
    W->>S: GET /api/vision/models/:name(If-None-Match)
    S-->>W: 200(本文)/ 304
    W->>W: FaceEngine.create / HandEngine.create
    W-->>VP: ready { id, threads, hands }
    loop 解析のたび(1 つずつ)
        VP->>W: analyze { id, frame, options }(frame を転送)
        W-->>VP: result { id, result }(顔ベクトルを転送)
    end
    Note over VP,W: 失敗したときは error { id, message }
```

| 向き          | `type`    | 中身                                                                                      |
| ------------- | --------- | ----------------------------------------------------------------------------------------- |
| 画面 → Worker | `init`    | `models`(5 つのモデルの URL。手の 2 つは手のモデルが `ready` のときだけ付ける)、`threads` |
| 画面 → Worker | `analyze` | `frame`(`ImageBitmap`)、`options`(`AnalyzeOptions`)                                       |
| Worker → 画面 | `ready`   | `threads`(実際に使うスレッド数)、`hands`(手のモデルを読み込めたか)                        |
| Worker → 画面 | `result`  | `result`(`AnalyzeResult`)                                                                 |
| Worker → 画面 | `error`   | `message`                                                                                 |

- すべてのメッセージに `id` を付け、`VisionProvider` は `id` ごとに返事を待つ(`pending` の Map)。
- モデルの URL は `${location.origin}/api/vision/models/<ファイル名>`。開発時は Vite が `/api` をサーバー(`localhost:3000`)へ中継する。
- `ImageBitmap` と顔ベクトルの `ArrayBuffer` は転送リストに入れて送るので、コピーしない。

### モデルの読み込みとキャッシュ

Worker は `init` を受けると、モデルを次の手順で読む(`loadModel`)。

1. Cache Storage の `acs-face-models` を開き、URL をキーに保存済みの応答を探す。
2. 保存済みの応答に ETag があれば `If-None-Match` を付け、`cache: "no-store"`(ブラウザの HTTP キャッシュは使わない)でサーバーに問い合わせる。
3. 304 なら保存済みの中身を使う。200 なら中身を Cache Storage に保存し直して使う。それ以外は「モデルを取得できません」で失敗する。

- Worker を作るたびにサーバーへ問い合わせるが、モデルが変わっていなければ 304 で済み、本文(合わせて約 200 MB)は送られない。
- `caches.open` が失敗したときはキャッシュなしで毎回取る。保存に失敗したとき(容量の不足など)は警告を出して、そのまま使う。
- 顔の 3 つは並行して取り、そろったら `FaceEngine.create` する。手の 2 つはそのあとに取って `HandEngine.create` する。手の読み込みに失敗しても警告を出すだけで、顔の推論は使えるようにする(`ready` の `hands` が `false` になる)。
- Cache Storage も、後述の SharedArrayBuffer も、安全なコンテキスト(`https`、または `localhost` / `127.0.0.1`)でしか使えない。安全でないコンテキストでは `caches` そのものがないので、`loadModel` が例外で失敗し、準備の段階が `error` になる。

## onnxruntime-web の使い方

- パッケージは `onnxruntime-web` 1.31.1(`packages/vision/package.json`)。`onnxruntime-web/wasm`(WASM の実行プロバイダーだけを含む版)を import し、WebGPU や WebGL の実行プロバイダーは使わない。
- 読み込む WASM は `ort-wasm-simd-threaded.wasm` の 1 種類で、SIMD とスレッドに対応している。開発時に onnxruntime-web が自分の場所(`import.meta.url`)から読むものを崩さないよう、`apps/kiosk/vite.config.ts` で `optimizeDeps.exclude: ["onnxruntime-web"]` にして事前バンドルせずにそのまま配信する。Worker は `worker.format: "es"` でビルドする。
- Worker は `.wasm` と、それを動かす JS(`ort-wasm-simd-threaded.mjs`。Emscripten の出力)の URL を `EngineOptions.wasmPaths` で渡す(`ort.env.wasm.wasmPaths = { mjs, wasm }`)。URL は `@acs/vision/ort-files` が Vite の `?url` で取り出す(`packages/vision/src/ort-files.ts`。Vite でビルドするキオスクだけが import する)。
  - **これを渡さないと、本番ビルドでマルチスレッドの読み込みが終わらない。** `onnxruntime-web/wasm` は bundle 版で、スレッド用の Worker を自分のファイル(`import.meta.url`)から作る。本番ビルドでは Vite がそれを推論の Worker(`face.worker-*.js`)に取り込むので、スレッド用の Worker も `face.worker-*.js` を読み、その `self.onmessage` が onnxruntime の受け口を上書きする。スレッドから準備できたという返事が来ないまま、`InferenceSession.create` が待ち続ける。1 本のときはスレッド用の Worker を作らないので起きない。開発時は onnxruntime-web を別のファイルのまま配信するので起きない。
  - `mjs` を渡すと、onnxruntime-web は埋め込みの JS ではなくそのファイルを読み、スレッド用の Worker もそのファイル(ビルドでは `assets/ort-wasm-simd-threaded-*.mjs`)だけを読む。サーバーは `.mjs` を `text/javascript` で返す(`kiosk-static.test.ts` で確かめている)。
- `FaceEngine.create` が ort の全体の設定をする。`ort.env.logLevel = "error"`、`ort.env.wasm.numThreads` にスレッド数、`ort.env.wasm.proxy = false`(すでに Worker の中なので、さらに別の Worker へは逃がさない)。`HandEngine.create` はこの設定を前提にするので、必ず `FaceEngine.create` のあとに呼ぶ。
- セッションの設定は共通で、`executionProviders: ["wasm"]`、`graphOptimizationLevel: "all"`、`logSeverityLevel: 3`(エラーだけ)。`det_10g` は 640 px の入力を前提に出力の形が書かれていて、ほかの大きさで動かすと毎回警告が出る(結果は正しい)ため、警告を抑えている。
- セッションはメモリの山を小さくするため、1 つずつ順に作る。
- 入力の形は、顔のモデルが NCHW(`[1, 3, 高さ, 幅]`)、手のモデルが NHWC(`[1, 高さ, 幅, 3]`)。入力の名前は `session.inputNames[0]` を使い、出力は `session.outputNames` の順に `Float32Array` で受け取る。
- **同時に 1 つの推論しか走らせない。** `VisionProvider.analyze` が呼び出しを順番待ちにして保証している。

### スレッドと COOP/COEP

WASM のマルチスレッドには SharedArrayBuffer が必要で、SharedArrayBuffer はページが cross-origin isolated のときだけ使える。そのためには、ページを次のヘッダー付きで配信しなければならない。

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

- 設定 `vision.threads`(既定 4)を `ort.env.wasm.numThreads` に渡す。
- Worker は `self.crossOriginIsolated` が `false` なら、設定にかかわらず 1 本で動かす。実際に使う本数を `ready` の `threads` で返す(今は画面には出していない)。
- `vision.threads` を変えると、`VisionProvider` が Worker を作り直して新しい本数で読み込み直す(画面を読み込み直さなくても反映される)。
- **開発時**は `apps/kiosk/vite.config.ts` の `server.headers` / `preview.headers` が付ける(`localhost:5173` の応答に付いている)。
- **本番**では、サーバー(Hono)がビルド済みのキオスクを配信し(env の `KIOSK_DIST_DIR`)、すべての応答に同じヘッダーを付ける(`apps/server/src/lib/cross-origin-isolation.ts`。→ [HTTP API と WebSocket](../api/http-api.md) の「本番」)。ヘッダーがないまま配信すると、推論は 1 本で動く(止まりはしないが遅くなる)。
- COEP は `require-corp` ではなく `credentialless` にしている。`require-corp` だと、ほかのオリジンの画像は相手が `Cross-Origin-Resource-Policy` を返さない限り読めない(上流 API のメンバーの写真 `iconUrl`、写真の設定 `appearance.photos` の外部の URL など)。`credentialless` なら、Cookie などを付けずに取りに行くことで、そのまま読める。Chromium は 96 から対応している。

## 解析(`analyze`)

### 解析のオプション(`AnalyzeOptions`)

`VisionProvider.analyze` は設定から既定のオプションを作り、呼び出し側が渡したもので上書きする。

| オプション          | 内容                                                                 | 既定で入る値                                                           | 呼び出し側の上書き                                                       |
| ------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `inputSize`         | 顔の検出の入力の大きさ(px)                                           | `vision.detectionSize`(320)                                            | —                                                                        |
| `scoreThreshold`    | 顔とみなす確からしさ                                                 | `vision.detectionScore`(0.5)                                           | —                                                                        |
| `minFaceWidthRatio` | 映像の横幅に対してこれ以上の顔だけ、ランドマークと顔ベクトルを求める | `recognition.minFaceWidthRatio`(0.22)                                  | —                                                                        |
| `embed`             | 顔ベクトルを求めるか                                                 | `true`                                                                 | 待ち受け: 登録された顔が 1 つもなければ `false`。登録: 撮影中だけ `true` |
| `maxFaces`          | 顔ベクトルを求める顔の数(大きい順)                                   | `recognition.maxFaces`(3)                                              | 登録: 1                                                                  |
| `hands`             | 手の形も判定するか                                                   | `false`                                                                | 待ち受け: 本人確認の最中で、手を判定できるときだけ `true`                |
| `hand`              | 手の判定のしきい値                                                   | `gesture.palmScore` / `handConfidence` / `fingerRatio` / `thumbMargin` | —                                                                        |

### Worker の中の処理

```mermaid
flowchart TD
  frame["ImageBitmap"] --> px["OffscreenCanvas に描いて RGBA を取り出す<br>frame.close()"]
  px --> det["顔の検出(SCRFD)<br>inputSize・scoreThreshold"]
  det --> sort["面積の大きい順に並べる"]
  sort --> each{"i 番目の顔"}
  each -- "もう顔がない" --> hand{"hands かつ<br>手のモデルあり?"}
  each -- "i = 0(いちばん大きい顔)" --> near{"幅 ≥ minFaceWidthRatio?"}
  each -- "i ≥ 1" --> more{"近い かつ embed<br>かつ i < maxFaces?"}
  more -- "いいえ" --> hand
  more -- "はい" --> lm
  near -- "いいえ" --> push["結果に加える<br>(ランドマーク・顔ベクトルなし)"]
  near -- "はい" --> lm["106 点 → 位置合わせの 5 点<br>(だめなら SCRFD の 5 点)"]
  lm --> emb{"embed?"}
  emb -- "はい" --> arc["ArcFace で 512 次元<br>長さ 1 にそろえる"]
  emb -- "いいえ" --> push
  arc --> push
  push --> each
  hand{"hands かつ<br>手のモデルあり?"} -- "はい" --> hd["手の判定(HandEngine.detect)"]
  hand -- "いいえ" --> out["AnalyzeResult"]
  hd --> out
```

- いちばん大きい顔(カメラにいちばん近い人)は、小さくても必ず `primary` に入る。小さければランドマークと顔ベクトルを求めない(使われない結果に重い推論をかけない)。
- 2 番目以降の顔は、顔ベクトルまで求めるものだけを `others` に入れる。小さい顔、`embed` が `false` のとき、`maxFaces` に達したときはそこで打ち切る。
- 手の判定は顔の処理のあとに、同じフレームの全体に対して行う。`hands` が `true` でも、手のモデルを読み込めていなければ判定しない。
- 推論にかかった時間(フレームの取り出しから手の判定まで)を `ms` に入れる(今は画面には出していない)。
- 顔の処理の途中で失敗したら、その解析全体が `error` になる。手の判定の失敗だけは別にして(`detectHand`)、`hand` を `null` にして顔の結果は返す。手の失敗は最初の 1 回だけ `console.warn` に出す。手のモデルが壊れていても、顔認識は止まらない。

### 結果(`AnalyzeResult`)

```ts
{
  width: number;              // 映像の大きさ
  height: number;
  faces: AnalyzedFace[];      // 見つけた顔すべて(確からしさの順)。{ bbox, score, kps }
  primary: PrimaryFace | null; // いちばん大きい顔
  others: PrimaryFace[];      // primary の次に大きい顔のうち、顔ベクトルまで求めたもの(大きい順)
  hand: HandResult | null;    // いちばん確からしい手。判定しなかった・見つからなかったときは null
  ms: number;                 // 推論にかかった時間(ミリ秒)
}

// PrimaryFace = AnalyzedFace に次を足したもの
{
  widthRatio: number;            // 映像の横幅に対する顔の幅
  turn: number;                  // 正面からのずれ(0 が正面)
  landmarks: Point[] | null;     // 106 点。顔が小さければ null
  embedding: Float32Array | null; // 長さ 1 の顔ベクトル。求めなかったときは null
}

// HandResult
{
  gesture: "rock" | "scissors" | "paper" | "thumbsUp" | "thumbsDown" | "unknown";
  confidence: number;  // 21 点の確からしさ
  bbox: Box;           // 手のひらの枠
  points: Point[];     // 21 点
}
```

座標はすべて映像(左右反転する前)の左上を 0,0 としたピクセル座標である。`Box` は `[x1, y1, x2, y2]`、`Point` は `[x, y]`。`kps` は 5 点(左目・右目・鼻・口の左端・口の右端。画像の上での左右)で、`faces` では SCRFD の 5 点、`primary` / `others` では顔ベクトルの位置合わせに使った 5 点(106 点から作れたときはそちら)である。

### 前処理と後処理

画像の切り出しはすべて `warpToTensor` / `warpToNhwc`(`packages/vision/src/image.ts`)で行う。出力の各画素からアフィン変換の逆で元画像の位置を求め、バイリニア補間で値を引く。元画像の外は 0 とし、いったん 0〜255 の整数に切り捨ててから正規化する。旧実装(Rust)や、上流にある顔ベクトルを作ったときと同じ前処理にするためである。

| モデル     | 前処理                                                                                         | 後処理                                                                                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SCRFD      | 縦横比を保って縮め、左上に寄せる。`(x − 127.5) / 128`、RGB                                     | stride 8 / 16 / 32、1 セルにアンカー 2 つ。確からしさが `scoreThreshold` 以上のものを元画像の座標に戻し、IoU 0.4 で重なりを間引く                                                                                        |
| 2d106det   | 顔の枠の中心を入力の中心に置き、枠の長い辺の 1.5 倍を 192 px に縮める(回転なし)。0〜255 のまま | −1〜1 の座標を元画像に戻す。目の中心 2 つ(33〜42 番、87〜96 番の平均)・鼻先(86 番)・口の両端(52 番、61 番)から位置合わせの 5 点を作る。どれかが顔の枠を長い辺の半分だけ広げた範囲の外にあれば使わず、SCRFD の 5 点にする |
| ArcFace    | 5 点を基準の位置(`ARCFACE_DST`)に合わせる相似変換で 112 px に切り出す。`(x − 127.5) / 127.5`   | 512 次元でなければエラー。長さ 1 にそろえる(L2 正規化)                                                                                                                                                                   |
| 手のひら   | 縦横比を保って 192 px に縮め、余白を上下(左右)均等に黒で埋める。0〜1                           | アンカー 2016 個。シグモイドの確からしさが `palmScore` 以上のものを元画像に戻し、IoU 0.3 で間引いて最上位の 1 つ                                                                                                         |
| 指の 21 点 | 手首と中指の付け根で向きをそろえた 1 つのアフィン変換で 224 px に切り出す。0〜1                | 確からしさが `handConfidence` 未満なら手なし。21 点を逆変換で元画像に戻し、形を分類する                                                                                                                                  |

手の切り出しと形の分類の詳細は [ジェスチャー](../gesture/gesture-control.md) にある。SCRFD・2d106det・ArcFace は insightface(`scrfd.py` / `landmark.py` / `face_align.py` / `arcface_onnx.py`)に、手は OpenCV Zoo(`mp_palmdet.py` / `mp_handpose.py`)に合わせている。

## `packages/vision` の作り

推論の前処理と後処理を、onnxruntime-web に依存しない純粋な関数として置き、`bun test` で確かめられるようにしている。onnxruntime-web を使う部分だけを別の入口に分ける。

| 入口                    | ファイル                           | 中身                                                                                 |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------------------------ |
| `@acs/vision`           | `packages/vision/src/index.ts`     | 純粋な関数と型。onnxruntime-web を読み込まない                                       |
| `@acs/vision/engine`    | `packages/vision/src/engine.ts`    | `FaceEngine` / `HandEngine`(onnxruntime-web を読み込む)                              |
| `@acs/vision/ort-files` | `packages/vision/src/ort-files.ts` | onnxruntime-web の `.wasm` と `.mjs` の URL(Vite の `?url`。Vite でビルドする側だけ) |

照合などの軽い関数は画面側でも使う(`useRecognition` の `pickMatch`、顔の登録の `matchFace` / `l2normalize` など)。`@acs/vision` から取り出す限り WASM は読み込まれないので、画面のバンドルが重くならない。engine と ort-files は Worker からだけ import する。

| ファイル       | 中身                                                                                   |
| -------------- | -------------------------------------------------------------------------------------- |
| `geometry.ts`  | 点・枠・アフィン変換の型、変換の適用と逆変換、5 点からの相似変換の推定、IoU、NMS       |
| `image.ts`     | `RgbaImage`、`warpToTensor`(NCHW)、`warpToNhwc`(NHWC)                                  |
| `scrfd.ts`     | 顔の検出の前処理とデコード                                                             |
| `landmarks.ts` | 106 点の切り出し・デコード・位置合わせの 5 点                                          |
| `arcface.ts`   | 顔ベクトルの切り出し、L2 正規化                                                        |
| `hand.ts`      | 手のひらのアンカー・デコード、手の切り出し、21 点のデコード、形の分類                  |
| `match.ts`     | 顔の照合(→ [顔認識と本人確認](../face-auth/face-recognition.md))と顔の向き(`faceTurn`) |
| `engine.ts`    | onnxruntime-web のセッションを持ち、上の関数をつないで推論する                         |

### テスト

ルートで `bun test` を実行すると、次のテストが走る。

| ファイル                                         | 確かめていること                                                                                                                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/vision/src/vision.test.ts`             | 相似変換の復元、NMS、切り出し(範囲外は 0、整数に切り捨ててから正規化)、SCRFD の入力とデコード、106 点のデコードと 5 点、ArcFace の切り出し、L2 正規化、照合、顔の向き |
| `packages/vision/src/hand.test.ts`               | アンカーの並び(`mp_palmdet.py` と同じ 2016 個)、形の分類、手のひらの出力の座標の戻し方、横に倒れた手の切り出し                                                        |
| `apps/server/src/lib/zip.test.ts`                | 無圧縮と deflate の取り出し、zip でないときのエラー、`baseName`                                                                                                       |
| `apps/server/src/modules/vision/service.test.ts` | 顔のモデルの取得と 3 つだけの展開、そろっていれば取らない、失敗の理由と再試行の時刻、zip にモデルがないとき、取得元が空のとき                                         |

テストの zip は `apps/server/src/testing/build-zip.ts` でその場で作り、取得は偽の `fetch` に差し替える。`FaceEngine` / `HandEngine`(実際のモデルを使う推論)と、手のモデルの取得(`hands.ts`)のテストはない。

## 設定

推論の基盤に関わる設定。全項目の一覧は [設定](../settings/settings.md) にある。手の判定のしきい値(`gesture.*`)は [ジェスチャー](../gesture/gesture-control.md)、照合の基準は [顔認識と本人確認](../face-auth/face-recognition.md) にある。

| キー                            | 設定画面での名前                                            | 既定値                                                                                                                          | 内容                                                 |
| ------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `vision.modelArchiveUrl`        | 顔と手のモデル › モデルの取得元                             | `https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip`                                               | 顔の 3 つが入った zip                                |
| `vision.palmModelUrl`           | 顔と手のモデル › 手のひら検出のモデルの取得元               | `https://github.com/opencv/opencv_zoo/raw/main/models/palm_detection_mediapipe/palm_detection_mediapipe_2023feb.onnx`           | 手のひらの検出のモデル                               |
| `vision.handposeModelUrl`       | 顔と手のモデル › 指の位置のモデルの取得元                   | `https://github.com/opencv/opencv_zoo/raw/main/models/handpose_estimation_mediapipe/handpose_estimation_mediapipe_2023feb.onnx` | 指の 21 点のモデル                                   |
| `vision.downloadRetrySeconds`   | 顔と手のモデル › 取得に失敗したときの再試行の間隔           | 300 秒                                                                                                                          | 失敗してからやり直すまでの時間                       |
| `vision.threads`                | 顔と手のモデル › 推論に使うスレッド数                       | 4 本(1〜16)                                                                                                                     | cross-origin isolated でなければ 1 本になる          |
| `vision.restartSeconds`         | 顔と手のモデル › 顔認識が止まったときに準備し直すまでの時間 | 30 秒(1〜3600)                                                                                                                  | Worker が失敗したとき、作り直すまで待つ長さ          |
| `vision.detectionSize`          | 顔と手のモデル › 顔検出の解像度                             | 320 px(320 / 480 / 640)                                                                                                         | 大きくすると遠くの顔も見つかるが、重くなる           |
| `vision.detectionScore`         | 顔と手のモデル › 顔とみなす確からしさ                       | 0.5                                                                                                                             | 高くすると顔でないものを顔と間違えにくくなる         |
| `recognition.minFaceWidthRatio` | 顔認識 › 顔の最小サイズ                                     | 0.22                                                                                                                            | これより小さい顔はランドマークと顔ベクトルを求めない |
| `recognition.maxFaces`          | 顔認識 › 一度に照合する顔の数                               | 3 人                                                                                                                            | 顔ベクトルを求める顔の数                             |
| `kioskText.modelsPreparing`     | 文言 › 待ち受け › モデルの準備中                            | 顔認識の準備をしています                                                                                                        | 準備中にカメラ枠の左下に出す                         |
| `kioskText.modelsFailed`        | 文言 › 待ち受け › モデルが使えないとき                      | 顔認識のモデルを用意できません。設定の「顔と手のモデル」を確かめてください                                                      | 顔のモデルの取得の失敗・Worker のエラーのときに出す  |

環境変数は `MODELS_DIR`(既定 `data/models`)だけである。

### 調整の目安

- **遠くの顔が見つからない** — `vision.detectionSize` を 480 / 640 に上げる(設定の説明のとおり重くなる)。
- **2 本以上にすると「顔認識の準備をしています」のまま終わらない** — スレッド用の Worker が `ort-wasm-simd-threaded-*.mjs` を読んでいるかを開発者ツールで確かめる。`face.worker-*.js` を読んでいたら、`wasmPaths` が渡っていない(前述の「onnxruntime-web の使い方」)。
- **推論が重い** — `vision.threads` が CPU のコア数に合っているか、cross-origin isolated で配信されているか(Worker が 1 本に落ちていないか)を確かめる。そのうえで `recognition.maxFaces` を減らす、`vision.detectionSize` を 320 にする、`recognition.intervalMs` を延ばす。顔ベクトルのモデル(`w600k_r50`、いちばん大きい約 170 MB のモデル)は、近くに映っている顔の数(最大 `maxFaces`)だけ毎回走る。
- **顔でないものを顔と取る** — `vision.detectionScore` を上げる。

## 未実装

次のものはまだない。計画は [設計方針と計画](../overview/design-plan.md) にある。

- 画面にモデルの取得の進み具合や手のモデルの状態を出すこと。
- 本番機(iMac 2012)での推論の速度の確認。
