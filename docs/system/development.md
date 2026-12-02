# 開発環境とコマンド

## 概要

開発は VS Code の Dev Containers で行う。`.devcontainer/` の compose が、作業用のコンテナ(`workspace`)と PostgreSQL・Redis・VOICEVOX・llm を立ち上げ、VS Code は `workspace` に接続する。ブラウザはホストのものを使い、VS Code が転送した `localhost:5173` を開く。

リポジトリは Bun workspaces のモノレポで、`apps/server`(Bun + Hono + Prisma)、`apps/kiosk`(React + Vite)、`packages/contracts`(zod スキーマ)、`packages/vision`(推論)からなる。全体の構成は [全体構成](../overview/architecture.md) を参照。

> **開発用のサーバーは研究室で実際に使われている。** DB には登録者の顔ベクトルと設定が入っている。DB のデータを消したり、テストで既存のメンバーや設定を書き換えたりしないこと(→ [E2E で確かめるときの注意](#e2e-で確かめるときの注意))。

## 開発コンテナ

### 構成

```mermaid
flowchart LR
  subgraph Host["ホスト(開発機)"]
    Browser["ブラウザ<br/>localhost:5173"]
    Code["VS Code<br/>ポートの転送"]
  end
  subgraph Compose["compose(acs-dev)"]
    subgraph WS["workspace"]
      Vite["Vite :5173"]
      Hono["Hono :3000<br/>bun --watch"]
      Models[("MODELS_DIR<br/>.devcontainer/data/models")]
    end
    PG[("postgres:18.7")]
    Redis[("redis:8.12.0<br/>作り置きのセリフ")]
    LLM["llm<br/>llama-server"]
    VV["voicevox<br/>cpu-0.26.2"]
  end
  Net["GitHub<br/>InsightFace・OpenCV Zoo"]
  Browser --> Code --> Vite
  Vite -->|"/api(HTTP と WebSocket)"| Hono
  Hono --> PG
  Hono --> VV
  Hono --> Redis
  Hono --> LLM
  Hono --> Models
  Hono -.->|"モデルがないときだけ取得"| Net
```

### `devcontainer.json`

| 項目             | 値                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| compose          | `compose.yaml`。接続先は `workspace`、立ち上げるのは `workspace`・`postgres`・`redis`・`voicevox`・`llm`                                                     |
| 作業ディレクトリ | `/access-control-system`(`/workspaces/...` ではなく、ルート直下に置く)                                                                                       |
| ユーザー         | `vscode`。ホストの uid に合わせる(`updateRemoteUserUID`)                                                                                                     |
| 閉じたとき       | compose ごと止める(`shutdownAction: stopCompose`)                                                                                                            |
| feature          | `ghcr.io/chacchan/devcontainer-features/my-assets`。SSH と git の設定、日本語のロケールとタイムゾーン、docker-outside-of-docker などをまとめた共通の feature |
| 転送するポート   | 5173(kiosk、Vite)、3000(server、Hono)                                                                                                                        |
| 作成後に走るもの | `bash .devcontainer/postCreateCommand.sh`                                                                                                                    |
| 拡張機能         | Bun、Biome、Prisma、Tailwind CSS、GitLens、Error Lens、EditorConfig、Markdown All in One、Markdown の mermaid の表示、Claude Code                            |
| エディターの設定 | 既定の整形を Biome にし、保存時に import を並べ替える(`source.organizeImports.biome`)。`.prisma` は Prisma の拡張機能で整形する                              |

### compose のサービス

`.devcontainer/compose.yaml`(プロジェクト名 `acs-dev`)。どのサービスもポートをホストに公開しない。ホストから触れるのは VS Code が転送する 5173 と 3000 だけである。

| サービス    | イメージ                                   | 内容                                                                                                                                                                                                |
| ----------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace` | `.devcontainer/Dockerfile` でビルド        | 作業用。`sleep infinity` で待ち、VS Code が接続する。env で `DATABASE_URL`・`REDIS_URL`・`VOICEVOX_URL`・`LLM_URL`・`MODELS_DIR` を渡す。`postgres` と `redis` のヘルスチェックが通ってから起動する |
| `postgres`  | `postgres:18.7`                            | ユーザー・パスワード・DB 名はすべて `acs`。`pg_isready` で 5 秒ごとにヘルスチェックする                                                                                                             |
| `redis`     | `redis:8.12.0`                             | 作り置きのセリフと音声を置く(→ [セリフの作り置き](../audio/lines.md))。`redis-cli ping` で 5 秒ごとにヘルスチェックする                                                                             |
| `llm`       | `ghcr.io/ggml-org/llama.cpp:server-v1.1.0` | セリフを作る llama-server(CPU)。モデルを決めずに起動し、設定の「セリフを作る」をオンにしたときだけ app がモデルを取得させる(`.devcontainer/data/llm` に置く)。`http://llm:8080`                     |
| `voicevox`  | `voicevox/voicevox_engine:cpu-0.26.2`      | 読み上げ用の VOICEVOX Engine(CPU 版)。compose のネットワークの中で `http://voicevox:50021` として使う                                                                                               |

compose の冒頭に「イメージのバージョンは `prod/compose.yaml` とそろえること」とある。postgres・redis・voicevox・llm のタグを変えるときは、本番の compose も同じ変更で直す(→ [本番機の導入と運用](production.md))。

### bind mount

名前付きボリュームは使わず、すべてリポジトリの中のディレクトリを bind する。`.devcontainer/data/` は git の管理外で(`.gitignore`)、Biome の対象からも外している。

| ホスト側(リポジトリからのパス) | コンテナ側                              | 中身                                                                                                                             |
| ------------------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| リポジトリのルート             | `workspace` の `/access-control-system` | ソース一式。`node_modules` もここに入る                                                                                          |
| `.devcontainer/data/postgres`  | `postgres` の `/var/lib/postgresql`     | DB のファイル。PostgreSQL 18 以降のイメージは `18/docker` の下に置く。コンテナの root などが持ち主で、作業ユーザーからは読めない |
| `.devcontainer/data/redis`     | `redis` の `/data`                      | Redis の永続化ファイル                                                                                                           |
| `.devcontainer/data/llm`       | `llm` の `/models`                      | llama-server が取得したモデル(GGUF、1 GB ほど)                                                                                   |
| `.devcontainer/data/models`    | (`workspace` から見えるディレクトリ)    | 顔と手のモデル(ONNX)。`MODELS_DIR` がここを指す                                                                                  |

`.devcontainer/data/postgres` を消すと DB が空になり、登録した顔もすべて消える。消さないこと。

### `Dockerfile`

`.devcontainer/Dockerfile`。本番のホストと同じ Debian 13(trixie)の devcontainer のイメージ(`mcr.microsoft.com/devcontainers/base:2-trixie`)をもとにする。

- Bun は公式イメージ(`oven/bun:<BUN_VERSION>-debian`)からバイナリだけを持ってくる。バージョンは `ARG BUN_VERSION=1.4.5` で固定し、`bunx` はそのシンボリックリンクにする。Bun を上げるときは、`prod/Dockerfile` の `BUN_VERSION` と `.github/workflows/ci.yaml` の `bun-version` も同じ変更でそろえる。
- DB と Redis を手で確かめるためのクライアント(`postgresql-client`、`redis-tools`)を入れる。

### `postCreateCommand.sh`

コンテナを作ったあとに 1 回だけ走る。

1. `.devcontainer/data/models` を作業ユーザーの持ち物として作る(`sudo install -d`)。`.devcontainer/data` は postgres などのために root で作られるので、先に用意しておかないとサーバーがモデルを保存できない。
2. `bun install` を走らせる。`apps/server` の `postinstall` で `prisma generate` も走り、Prisma のクライアントが `apps/server/src/generated/prisma/` にできる(git の管理外)。

## 初めて動かす

1. Docker と、VS Code の Dev Containers 拡張機能を用意する。リポジトリを VS Code で開き、「Reopen in Container」を選ぶ。初回はイメージのビルドと `postCreateCommand.sh` が走る。
2. DB が空なら、`bun run db:migrate` でテーブルを作る(既存のマイグレーションを当てる)。
3. `bun run dev` でサーバーとキオスクを同時に起動する。サーバーは `[server] listening on 127.0.0.1:3000` と出す。
4. ホストのブラウザ(Chrome または Chromium)で `http://localhost:5173/kiosk` を開く。初回はカメラの使用を許可する。
5. 初回の起動では、サーバーが顔のモデル(約 289 MB の zip から 3 つを取り出す)と手のモデル 2 つを取得する。その間、カメラの左下に「顔認識の準備をしています」と出る。
6. 右上の「顔を登録」から自分を追加し、顔を登録する。

開発サーバーはすでに動いていることがある(研究室で使われているため)。動いているなら 2 つ目を起動しない。サーバーは 3000 番を取れずに止まり、Vite は 5174 番などに番号をずらして起動してしまう。

## コマンド

ルートの `package.json` のスクリプト。どれもリポジトリのルートで実行する。

| コマンド                | 中身                                             | 内容                                                                                                    |
| ----------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `bun run dev`           | `bun run --parallel --filter './apps/*' dev`     | サーバー(`bun --watch src/index.ts`。ファイルを変えると起動し直す)とキオスク(`vite --host`)を同時に起動 |
| `bun run typecheck`     | `bun run --filter '*' typecheck`                 | 全パッケージで `tsc -p .` を走らせる                                                                    |
| `bun run lint`          | `biome check .`                                  | lint と書式の確認(Markdown の文書も含む)                                                                |
| `bun run format`        | `biome check --write .`                          | lint と書式を自動で直す                                                                                 |
| `bun run test`          | `bun test`                                       | すべての `*.test.ts` を走らせる                                                                         |
| `bun run db:migrate`    | `apps/server` で `prisma migrate dev`            | スキーマの変更からマイグレーションを作り、DB に当てる                                                   |
| `bun run db:deploy`     | `apps/server` で `prisma migrate deploy`         | 作ってあるマイグレーションを当てるだけ(本番用)                                                          |
| `bun run db:generate`   | `apps/server` で `prisma generate`               | Prisma のクライアントを作り直す                                                                         |
| `bun run docs:settings` | `bun packages/contracts/scripts/settings-doc.ts` | [設定仕様](../settings/settings.md) の「設定項目の一覧」をスキーマから作り直す                          |

パッケージごとのスクリプト:

| パッケージ           | スクリプト                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server`        | `dev`(`bun --watch src/index.ts`)、`start`(`bun src/index.ts`)、`typecheck`、`db:generate`・`db:migrate`・`db:deploy`、`postinstall`(`prisma generate`) |
| `apps/kiosk`         | `dev`(`vite --host`)、`build`(`vite build`。出力は `apps/kiosk/dist`、git の管理外)、`preview`(`vite preview`)、`typecheck`                             |
| `packages/contracts` | `typecheck`                                                                                                                                             |
| `packages/vision`    | `typecheck`                                                                                                                                             |

本番と同じく app からビルドした画面を配信して確かめるときは、`apps/kiosk` で `bun run build` をしてから、env の `KIOSK_DIST_DIR` に `apps/kiosk/dist` の場所を入れてサーバーを起動する(→ [HTTP API と WebSocket](../api/http-api.md) の「本番」)。動いている開発サーバー(3000 番)と重ならないよう、`PORT` を変えて別に起動する。例: `cd apps/server && KIOSK_DIST_DIR=../kiosk/dist PORT=3100 bun src/index.ts` で `http://localhost:3100/kiosk` を開く。DB は開発用と同じものを使うので、画面で状態を変えたり顔を登録したりしない。

## 環境変数

サーバーが起動時に読む env は `apps/server/src/lib/env.ts` の zod スキーマで決まっている。起動に必要なものだけを env に置き、アプリの動作に関わる値はすべて設定(DB)に置く方針。不正な値があると「環境変数が不正です」と項目ごとの理由を出して起動しない。

| 名前             | 既定値                   | 開発コンテナでの値                                 | 内容                                                                                                                |
| ---------------- | ------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `HOST`           | `127.0.0.1`              | (既定値)                                           | サーバーが待ち受けるアドレス。既定ではコンテナの中からしか届かない(→ [ポートと Vite の中継](#ポートと-vite-の中継)) |
| `PORT`           | `3000`                   | (既定値)                                           | サーバーが待ち受けるポート(1〜65535)                                                                                |
| `DATABASE_URL`   | なし(必須)               | `postgresql://acs:acs@postgres:5432/acs`           | PostgreSQL の接続先。Prisma のマイグレーション(`apps/server/prisma.config.ts`)も同じ値を読む                        |
| `APP_VERSION`    | `dev`                    | (既定値)                                           | `GET /api/health` と `/api/about` が返すバージョン。`dev` ならルートの `package.json` の `version`                  |
| `MODELS_DIR`     | `data/models`            | `/access-control-system/.devcontainer/data/models` | モデルを置くディレクトリ。相対パスはサーバーの作業ディレクトリ(`bun run dev` なら `apps/server`)から数える          |
| `VOICEVOX_URL`   | `http://localhost:50021` | `http://voicevox:50021`                            | VOICEVOX Engine の URL                                                                                              |
| `LLM_URL`        | `http://localhost:8080`  | `http://llm:8080`                                  | セリフを作る llama-server の URL                                                                                    |
| `REDIS_URL`      | なし                     | `redis://redis:6379`                               | 作り置きのセリフと音声を置く Redis。なければ app のメモリに置く                                                     |
| `KIOSK_DIST_DIR` | なし                     | (指定しない)                                       | ビルドしたキオスクの画面の場所。指定すると app が画面も配信する(本番用)                                             |

サーバー以外が読む env:

| 名前               | 既定値                  | 読む所                      | 内容                        |
| ------------------ | ----------------------- | --------------------------- | --------------------------- |
| `API_PROXY_TARGET` | `http://localhost:3000` | `apps/kiosk/vite.config.ts` | Vite が `/api` を中継する先 |

`.env` ファイルは使っていない(`.gitignore` で除外し、`.env.example` だけを許している)。

## ポートと Vite の中継

| ポート | サービス               | ホストから                        | 中から           |
| ------ | ---------------------- | --------------------------------- | ---------------- |
| 5173   | Vite(キオスクの画面)   | VS Code の転送で `localhost:5173` | `localhost:5173` |
| 3000   | Hono(API と WebSocket) | VS Code の転送で `localhost:3000` | `localhost:3000` |
| 5432   | PostgreSQL             | 届かない                          | `postgres:5432`  |
| 6379   | Redis                  | 届かない                          | `redis:6379`     |
| 8080   | llm(llama-server)      | 届かない                          | `llm:8080`       |
| 50021  | VOICEVOX Engine        | 届かない                          | `voicevox:50021` |

- ブラウザは 5173 だけを開く。Vite が `/api` で始まるリクエストを `API_PROXY_TARGET`(既定は `http://localhost:3000`)へ中継する。`ws: true` なので、WebSocket(`/api/events`)も同じ経路で中継される。`localhost:3000` を直接開いても API しかない。
- サーバーは env の `HOST`(既定 `127.0.0.1`)で待ち受けるので、3000 番には `workspace` コンテナの中からしか届かない。Vite の中継も VS Code のポートの転送もコンテナの中から `localhost:3000` につなぐので、このままで使える。Vite は `--host` ですべてのアドレスで待ち受ける。
- Vite は開発時(`dev`)と `preview` で、`Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: credentialless` を付けて配信する。こうすると `crossOriginIsolated` が `true` になり、`SharedArrayBuffer` を使った WASM のマルチスレッド推論ができる。`crossOriginIsolated` でないときは、推論は 1 スレッドで動く(`apps/kiosk/src/features/vision/face.worker.ts`)。ブラウザの開発者ツールのコンソールで `crossOriginIsolated` と打てば確かめられる。COEP を `require-corp` にしないのは、別のオリジンの画像(上流 API のメンバーの写真など)を読めるようにするため。
- サーバー(Hono)も、すべての応答に同じ 2 つのヘッダーを付ける(`apps/server/src/lib/cross-origin-isolation.ts`)。本番で app が画面を配信するとき(`KIOSK_DIST_DIR`)に効く。値を変えるときは `vite.config.ts` とそろえる(→ [HTTP API と WebSocket](../api/http-api.md))。
- `onnxruntime-web` は自分の場所から `.wasm` とスレッド用の Worker を読むので、Vite の事前バンドルから外している(`optimizeDeps.exclude`)。Worker は ES モジュールとして出す(`worker.format: "es"`)。本番ビルドでは onnxruntime-web が推論の Worker に取り込まれるので、`.wasm` と `.mjs` の URL を `@acs/vision/ort-files` から渡している。渡さないとマルチスレッドの読み込みが終わらなくなる(→ [ブラウザ内推論](../vision/inference.md) の「onnxruntime-web の使い方」)。
- マルチスレッドの推論は、開発時(`dev`)だけでなくビルドしたもの(`bun run build` のあと `bun run preview`、または本番のイメージ)でも確かめる。開発時は onnxruntime-web を別のファイルのまま配信するので、ビルドでだけ起きる不具合に気づけない。
- `localhost` は安全なコンテキストとして扱われるので、`http` でもカメラ(`getUserMedia`)が使える。

## モデルの置き場所

顔と手のモデル(ONNX)は git にも Docker のイメージにも入れず、サーバーが起動時に `MODELS_DIR` にそろっているか確かめ、なければ取得する。開発コンテナでは `.devcontainer/data/models` に置かれる。

| ファイル                                     | 大きさ(目安) | 取得元(設定)                                                          |
| -------------------------------------------- | ------------ | --------------------------------------------------------------------- |
| `det_10g.onnx`                               | 17 MB        | `vision.modelArchiveUrl`(InsightFace の `buffalo_l.zip` から取り出す) |
| `2d106det.onnx`                              | 5 MB         | 同上                                                                  |
| `w600k_r50.onnx`                             | 174 MB       | 同上                                                                  |
| `palm_detection_mediapipe_2023feb.onnx`      | 3.9 MB       | `vision.palmModelUrl`(OpenCV Zoo)                                     |
| `handpose_estimation_mediapipe_2023feb.onnx` | 4.1 MB       | `vision.handposeModelUrl`(OpenCV Zoo)                                 |

- InsightFace の `buffalo_l` は非商用のライセンスなので、リポジトリにもイメージにも含めない。`.gitignore` で `models/` と `*.onnx` を除外している。
- 取り直したいときは、ファイルを消してサーバーを起動し直す。
- 取得・展開・配信の流れは [ブラウザ内推論](../vision/inference.md) を参照。

## データベースとマイグレーション

Prisma 7 を使う。スキーマは `apps/server/prisma/schema.prisma`、マイグレーションは `apps/server/prisma/migrations/`、Prisma の設定は `apps/server/prisma.config.ts`(接続先は env の `DATABASE_URL`)。テーブルの中身は [データベース](../server/database.md) を参照。

| マイグレーション                          | 内容                                            |
| ----------------------------------------- | ----------------------------------------------- |
| `20261126153900_init_settings`            | 設定(`settings`)と変更履歴(`setting_revisions`) |
| `20261127042020_members_faces_attendance` | メンバー・顔ベクトル・在室状態の履歴            |

スキーマを変える手順:

1. `apps/server/prisma/schema.prisma` を直す。モデル名は PascalCase、テーブル名は `@@map` で snake_case の複数形にする。
2. `bun run db:migrate` を走らせる。変更からマイグレーションの SQL を作って DB に当て、クライアントも作り直す。名前を付けて作るときは `apps/server` で `bunx prisma migrate dev --name <名前>` とする(既存のものは `members_faces_attendance` のような英語の snake_case)。
3. できた `migrations/<日時>_<名前>/migration.sql` もコミットする。

- **DB を初期化しないこと**: `prisma migrate dev` は、DB とマイグレーションの履歴が食い違っていると、DB を作り直す(全データを消す)かどうかを聞いてくる。開発用の DB には実際のデータが入っているので、作り直しには応じない。`prisma migrate reset` も使わない。
- サーバーは起動時にマイグレーションを当てない。本番で起動時に `prisma migrate deploy` を流すのは計画の段階である(→ [設計方針と今後の計画](../overview/design-plan.md))。
- 中身を見るときは、`workspace` から `psql postgresql://acs:acs@postgres:5432/acs` でつなぐ。見るだけにして、行を書き換えない。

## テスト・lint・型チェック

### テスト(`bun test`)

- ルートで `bun run test`(`bun test`)を走らせると、リポジトリの中の `*.test.ts` をすべて走らせる。テストは調べたいコードの隣に置く(`apps/server/src/modules/monitor/monitor.test.ts` など)。
- 今あるテストは、DB の代わりにメモリで持つリポジトリを、`fetch` の代わりに偽の関数を渡して書いている。DB にもネットワークにも触れないので、開発サーバーが動いていても安全に走らせられる。新しいテストもこの形にする。
- テストしやすいように、入出力を持たない計算は別のファイルに分ける(`apps/server/src/modules/monitor/compute.ts`、`packages/vision/src/` の前処理と後処理など)。
- `packages/contracts/src/settings/settings.test.ts` は、すべての設定項目に初期値と表示名があるかを確かめる。`packages/contracts/scripts/settings-doc.test.ts` は、[設定仕様](../settings/settings.md) の一覧がスキーマと合っているかを確かめる。

### lint と書式(Biome)

`biome.json` の主な設定:

| 項目              | 値                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| 対象              | すべて。ただし `.gitignore` に書いたもの、`.devcontainer/data`、`devcontainer-lock.json` を除く |
| 字下げ            | 空白 2 つ                                                                                       |
| 1 行の長さ        | 100 文字                                                                                        |
| 文字列の引用符    | ダブルクォート                                                                                  |
| lint の規則       | `recommended`                                                                                   |
| import の並べ替え | 有効                                                                                            |
| CSS               | Tailwind の指示(`@theme` など)を読めるようにする                                                |

- Markdown の文書も書式の確認の対象である。表の列は Biome が空白で幅をそろえるので、文書を書いたら `bun run format` をかける。
- 規則を外すときは、その行に `// biome-ignore <規則>: <理由>` を付け、理由を日本語で書く(例: `apps/kiosk/src/pages/KioskPage.tsx` の時計の桁のキー)。

### 型チェック

- `bun run typecheck` は、各パッケージで TypeScript 7 の `tsc -p .` を走らせる。`apps/kiosk` は `vite.config.ts` も別の設定(`tsconfig.node.json`)で確かめる。
- 共通の設定は `tsconfig.base.json`。`strict` に加え、`noUncheckedIndexedAccess`(配列や Record から取り出した値は `undefined` かもしれないものとして扱う)、`verbatimModuleSyntax`(型だけの import は `import type` と書く)、`noImplicitOverride`、`noFallthroughCasesInSwitch` を有効にしている。出力はしない(`noEmit`。Bun と Vite が TypeScript をそのまま動かす)。

### CI(GitHub Actions)

| ワークフロー                     | いつ                            | すること                                                                                                                                     |
| -------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yaml`      | `main` への push と PR          | `bun install --frozen-lockfile` → `bun run typecheck` → `bun run lint` → `bun test`                                                          |
| `.github/workflows/release.yaml` | GitHub のリリースを公開したとき | `prod/Dockerfile` で app のイメージを作り、`ghcr.io/chacchan/access-control-system:<版>` に push する(→ [本番機の導入と運用](production.md)) |

- `@acs/server` の `postinstall`(`prisma generate`)は `DATABASE_URL` を読むので、CI では仮の値を env に入れている。DB にはつながない。
- 依存関係を足したり上げたりしたら、`bun.lock` も同じコミットに入れる(`--frozen-lockfile` で失敗するため)。

## コードの書き方の約束

### コメントと文言

- コメントは日本語で書く。何をするかより、なぜそうするかを書く。
- ログには `[members]` のようにモジュール名を前に付け、日本語で書く(例: `[monitor] 状態を取れませんでした`)。
- 画面に出す文はコードに書かず、設定の文言の節に置く(→ [画面仕様](../ui/screens.md) の「文言の設定」)。
- 識別子(変数名・関数名)は英語にする。

### ハードコードしない(設定を足す手順)

運用で変えうる値(時間、閾値、文言、色、URL など)はコードに直接書かず、すべて設定項目にする。設定は `packages/contracts/src/settings/sections.ts` の zod スキーマが正で、**ここに項目を 1 つ足し、設定画面での置き場所を `layout.ts` に 1 行足せば、設定画面・保存・検証・変更の通知に反映される**。

1. `sections.ts` の適切な節(`defineSection`)に項目を足す。必ず `.default()` で初期値を付け、`.meta()` に設定画面の名前(`title`)を書く。必要なら説明(`description`)、単位(`unit`)、刻み(`step`)、入力部品(`ui`)、選択肢の表示名(`enumLabels`)も書く。範囲は `min()`・`max()` などで付ける。

   ```ts
   // packages/contracts/src/settings/sections.ts(例)
   display: defineSection(
     { title: "画面", description: "人がいないときの減光と消灯" },
     {
       // …既存の項目…
       wakeFaceRatio: z.number().min(0.05).max(1).default(0.15).meta({
         title: "画面を点ける顔の大きさ",
         description: "画面の横幅に対する顔の幅の割合。これより大きく映ったら点ける",
         ui: "slider",
         step: 0.01,
       }),
     },
   ),
   ```

   - 画面に出す文は `text(title, description, 初期値)`(200 文字まで。複数行にするなら 4 つめに `"textarea"`)、色は `colorField()`、状態ごとの値は `statusText()` を使う。
   - 入れ子の object には `.prefault({})` を付ける(保存値の足りない部分を初期値で補うため)。
   - 設定画面のどのページのどの小見出しの下に出すかは、次の手順の `layout.ts` で決める(節の書き順とは関係ない)。

2. `apps/kiosk/src/features/settings/layout.ts` で、項目を置くページのまとまり(`LayoutGroup`)の `keys` に足す。めったに変えない細かい項目(しきい値やミリ秒の間隔など)なら `advanced` に足すと「詳しい設定」にたたまれる。新しい節を足したときは、ページ(`LayoutPage`。節の名前と説明をそのまま使うなら `fromSection`)も足す。置き忘れると `layout.test.ts` が落ちる(→ [画面仕様](../ui/screens.md) の「ページの並べ方」)。
3. 設定画面の入力部品のコードは書かなくてよい。型から入力部品が選ばれる(→ [画面仕様](../ui/screens.md) の「スキーマから入力部品を選ぶ仕組み」)。サーバーの検証・保存・変更履歴・`settings.changed` の配信も同じスキーマで動く。`SettingKey` 型(`"display.wakeFaceRatio"` など)にも自動で加わる。
4. 値を読む。
   - キオスク: `useSettings()`(読み込み前は `null`)で `settings.display.wakeFaceRatio` のように読む。保存されると `settings.changed` で新しい値に替わり、再描画される。
   - サーバー: 使うたびに `settings.current().display.wakeFaceRatio` を読む(覚えておかないので、保存した値が次から効く)。変わった瞬間に何かをしたいときは、`bus.on("settings.changed", ({ keys }) => …)` で受ける(例: `monitor` は `upstream.*` が変わったら上流 API をすぐ確かめ直す)。
5. `bun run docs:settings` で [設定仕様](../settings/settings.md) の一覧を作り直し、`bun run test` を走らせる。
6. コードの中に初期値を二重に持たない(`?? 0.15` のような書き方をしない)。設定を読み込む前に値が要るときは、`@acs/contracts` の `DEFAULT_SETTINGS` を使う。

- 新しい種類の入力部品が要るときは、`packages/contracts/src/settings/meta.ts` の `ui` の型に名前を足し、`apps/kiosk/src/features/settings/fields/FieldInput.tsx` で出し分ける。
- 項目の名前を変えたり消したりすると、DB に残った古いキーの値は起動時に捨てられ(ログに `[settings] 今のスキーマに合わない保存値を無視しました`)、初期値に戻る。値を引き継ぎたいときは、DB の行をマイグレーションで移す。
- env に置くのは、設定を読む前に要るもの(DB の接続先、ポート、VOICEVOX の URL、モデルの置き場所)だけにする。
- 運用で変える意味のない仕組みの値(WebSocket の再接続の間隔など)はコードの定数でよい。その場合は、設定にしない理由をコメントに書く(例: `apps/kiosk/src/shared/useServerEvents.ts`)。

### サーバーのモジュール

- `apps/server/src/modules/<名前>/` に、`routes.ts`(Hono)・`service.ts`・`repository.ts`(Prisma)・`types.ts`・`index.ts`(モジュールを作る関数)を置く。
- モジュールどうしは実装を import しない。必要な相手(`settings` など)は `apps/server/src/index.ts` で組み立てるときに引数で渡し、型だけを import する。出来事は `apps/server/src/lib/event-bus.ts` のイベントバスで伝える(イベントの種類は `DomainEvents` に足す)。
- ルートは `apps/server/src/app.ts` で `/api` の下に束ねる。キオスクがここから `AppType` を型として読むので、`app.ts` からは Prisma や Bun に依存するコードを import しない。
- 詳しくは [サーバーのモジュール](../server/modules.md) を参照。

### キオスク

- `apps/kiosk/src/features/<機能>/` に機能ごとの部品とフックを、`apps/kiosk/src/pages/` に画面を、`apps/kiosk/src/shared/` に共通の部品を置く。
- サーバーの API は `apps/kiosk/src/api.ts` の `api`(Hono RPC の型付きクライアント)で呼ぶ。サーバーからのイベントは `useServerEvent` で受ける。
- 見た目は `field`・`deep`・`paper` の色と `.btn`・`.rule` を使い、動きには `motion-safe:` を付ける(→ [デザイン](../ui/design.md))。
- ボタンの効果音は `data-sound` 属性で決める(→ [効果音と読み上げ](../audio/sound-and-speech.md))。

## 画面の確かめ方

- ホストの Chrome か Chromium で `http://localhost:5173/kiosk` を開く。本番は Chromium なので、Chromium 系のブラウザで確かめる(見出しの折り返しに使う `word-break: auto-phrase` は Chromium 系にしか効かず、スクロールバーも `::-webkit-scrollbar` の指定だけで書いている)。画面は横長の大きな表示を前提にしているので、全画面(F11)で見る。
- 顔の登録は `/register`、設定は `/settings`。
- 背景の写真を決めて見たいときは `/kiosk?photo=1` のように番号を付ける(0 から数える)。
- 動きを止めた状態を見るときは、設定の「見た目 → アニメーションを使う」を切るより、開発者ツールの「Rendering → Emulate CSS media feature prefers-reduced-motion」を使う(設定は全画面に効くため)。
- `crossOriginIsolated` がコンソールで `true` になることを確かめる。`false` だと推論が 1 スレッドで遅くなる。
- カメラがないか許可しなかったときは、カメラの枠に「カメラが見つかりません。接続を確かめてください」と出る。
- 設定画面で保存すると、その変更はすぐに研究室で使っているキオスクの画面にも反映される。確かめるために変えた設定は、終わったら元に戻す(「初期値に戻す」は、もともと初期値だった項目にだけ使う)。

## E2E で確かめるときの注意

開発サーバーは実際に使われていて、DB には登録者の顔が入っている。E2E のテストや、画面を撮って確かめるときは、次を守る。

- **既存のメンバー・顔・設定を消したり変えたりしない。**
- 表示を変えたいときは、Playwright の `page.route` で `/api/members`・`/api/faces`・`/api/settings` の応答を、そのブラウザの中だけで差し替える。サーバーには書き込まない。
- WebSocket(`/api/events`)はそのままだと実際のサーバーにつながり、`members.changed`(一覧ごと)や `settings.changed`(設定ごと)が届いて、差し替えた値を上書きしてしまう。`page.routeWebSocket`(Playwright 1.48 以降)でサーバーにつながないようにする。
- 念のため、GET 以外の `/api` へのリクエストはすべて止める。画面の操作で状態の記録(`POST /api/attendance/...`)や顔の保存(`PUT /api/faces/...`)が走っても、サーバーに届かない。
- どうしても書き込むときは、自分で作ったものだけを消す。メンバーは自分で追加した人だけを `DELETE /api/members/:id` で消す(その人の顔と履歴も消える)。既存の人の顔を撮り直さない(`PUT /api/faces/:memberId` は既定でその人の顔をすべて置き換える)。変えた設定は、変える前の値を控えておき、終わったら元の値に戻す。設定の変更履歴(`setting_revisions`)には記録が残る。

Playwright はまだリポジトリの依存に入っていない(E2E のテストの置き場所や設定も未決)。差し替えの例:

```ts
import { expect, test } from "@playwright/test";

test("待ち受けの一覧(応答を差し替えて確かめる)", async ({ page }) => {
  // 実際のサーバーからのイベントで、差し替えた値が上書きされないようにする
  await page.routeWebSocket("**/api/events", () => {});

  await page.route("**/api/members", (route) =>
    route.fulfill({
      json: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          name: "試験 一郎",
          status: "present",
          since: new Date().toISOString(),
          iconUrl: null,
          upstreamId: null,
          faceCount: 0,
        },
      ],
    }),
  );
  await page.route("**/api/faces", (route) => route.fulfill({ json: { faces: [] } }));
  await page.route("**/api/settings", async (route) => {
    // 実際の設定を読み、このブラウザの中だけで変える
    const response = await route.fetch();
    const snapshot = await response.json();
    snapshot.values.appearance.motion = false;
    await route.fulfill({ response, json: snapshot });
  });

  // 後から登録したものが先に呼ばれる。GET 以外はここで止め、GET は上の差し替えへ回す
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );

  await page.goto("http://localhost:5173/kiosk");
  await expect(page.getByText("試験 一郎")).toBeVisible();
});
```

- 画面を撮るときは、粒子や写真の動きで毎回違う絵にならないよう、設定の `appearance.motion` を差し替えで切るか、`page.emulateMedia({ reducedMotion: "reduce" })` を使う。
- ヘッドレスのブラウザにはカメラがない。映像が要るときは Chromium の起動オプション `--use-fake-device-for-media-stream` と `--use-fake-ui-for-media-stream` で試験用の映像を出す(顔は映らないので、本人確認の画面までは進まない)。
- 本人確認の画面を確かめたいときは、すでに登録されている自分の顔を使う。新しく登録するなら、自分で追加した人だけを使い、終わったらその人を消す。
