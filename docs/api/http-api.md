# HTTP API と WebSocket

## 概要

サーバー(`apps/server`)が公開する HTTP API と、サーバーからキオスクへ変更を知らせる WebSocket の仕様。呼び出し元はキオスクの画面(`apps/kiosk`)だけで、同じオリジンから呼ぶことを前提にしている。

- すべてのエンドポイントは `/api` の下にある。Hono のアプリを `apps/server/src/app.ts` の `createApp` で組み立て、各モジュールの `routes.ts` を `.route()` でつなぐ。
- 入力の検証は `@hono/zod-validator` の `zValidator` で行う。スキーマはサーバーとキオスクで共有する `packages/contracts` に置く。
- キオスクは Hono RPC(`hono/client` の `hc`)で呼ぶ。サーバーのルート定義から型を作るので、パスや入出力の型がずれるとキオスクの型チェックで分かる。
- 変更の通知は WebSocket(`/api/events`)で送る。キオスクからサーバーへ送るメッセージはない。
- **認証はない。** 設定画面も含めて誰でも呼べるので、app は `127.0.0.1` にだけ公開する。サーバーは既定で `127.0.0.1` で待ち受け(env の `HOST`)、本番の compose では app をホストのネットワークで動かし、`127.0.0.1` でだけ待ち受ける(→ [本番機の導入と運用](../system/production.md))。CORS のヘッダーも付けない。
- 秘密の値の設定(今は `upstream.apiToken`)は、キオスクへ送る値では伏せる(→ [設定](#設定apisettings))。
- サーバーは画像を受け取らない。顔はブラウザで 512 次元のベクトルにしてから送る(→ [顔の登録](../face-auth/face-registration.md))。

この文書はキオスクとサーバーの間の API だけを扱う。上流 API(メンバーと在室状態の正本を持つ外部サーバー)とはサーバーだけがやり取りし、その仕様は [上流 API との連携](../server/upstream.md) にある。

## 通信経路

```mermaid
flowchart LR
  subgraph dev["開発時"]
    B1["ブラウザ<br/>http://localhost:5173"] --> V["Vite 開発サーバー<br/>:5173"]
    V -- "/api と /api/events を中継" --> S1["app (Bun + Hono)<br/>:3000"]
  end
  subgraph prod["本番(KIOSK_DIST_DIR を指定したとき)"]
    B2["Chromium キオスク<br/>http://127.0.0.1:ポート/kiosk"] --> S2["app (Bun + Hono)<br/>SPA と /api を配信"]
  end
```

### 開発時

- キオスクは Vite の開発サーバー(`apps/kiosk` の `bun run dev` = `vite --host`、ポート 5173)から配信する。
- `apps/kiosk/vite.config.ts` の `server.proxy` で、`/api` で始まるリクエストをサーバーへ中継する。中継先は環境変数 `API_PROXY_TARGET`、なければ `http://localhost:3000`。`ws: true` なので WebSocket(`/api/events`)も同じ経路で中継する。
- Vite は `Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: credentialless` を付けて配信する。WASM のマルチスレッド推論で SharedArrayBuffer を使うためである(→ [ブラウザ内推論](../vision/inference.md))。`require-corp` にしないのは、別のオリジンの画像(上流 API のメンバーの写真 `iconUrl` など)を読めるようにするため。
- サーバー(:3000)は `127.0.0.1` で待ち受けるので、コンテナの中からだけ届く。Vite の中継(`localhost:3000`)と VS Code のポートの転送は、どちらもコンテナの中から接続するので、そのまま使える。
- キオスクから見るとページと API が同じオリジンになるので、CORS は要らない。
- サーバーを直接開く(`http://localhost:3000/api/...`)と、GET の応答をそのまま確かめられる。

### 本番

- env の `KIOSK_DIST_DIR` にビルドした画面(`apps/kiosk` の `bun run build` の出力 `apps/kiosk/dist`)の場所を入れると、app が API と一緒に画面も配信する。Chromium は `http://127.0.0.1:<port>/kiosk` を開く。
  - `/kiosk`・`/register`・`/settings` と `/` は `index.html` を返す(直接開いたり再読み込みしたりしても画面が出る。どの画面かは React Router が決める)。`index.html` には `Cache-Control: no-cache` を付け、更新したときに古い画面を使い続けないようにする。
  - それ以外は dist の中のファイル(`/assets/...`、`/photos/...` など)をそのまま返す。見つからなければ 404。`/api` のルートが先に答えるので、画面のファイルが API を隠すことはない。
  - 指定した場所に `index.html` がなければ、起動の時点で例外を投げて止まる。
  - 実装は `apps/server/src/lib/kiosk-static.ts`(`hono/bun` の `serveStatic`)。Bun に依存するので、`app.ts` ではなく `index.ts` でつなぐ。
- **COOP/COEP**: app はすべての応答(画面・API・モデルのファイル)に `Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: credentialless` を付ける(`apps/server/src/lib/cross-origin-isolation.ts` のミドルウェア。Vite と同じ値)。これで本番でも `crossOriginIsolated` が `true` になり、推論がマルチスレッドで動く。WebSocket へ切り替える要求には付けない。
- **待ち受けるアドレス**: サーバーは `apps/server/src/index.ts` で `{ hostname, port, fetch, websocket, idleTimeout: 0 }` を `export default` し、Bun がそれで待ち受ける。`hostname` は env の `HOST`(既定 `127.0.0.1`)。本番の compose(`prod/compose.yaml`)は app を `network_mode: host` で動かし、`HOST` は既定の `127.0.0.1` のままにする(LAN からは届かない)。ブリッジのネットワークで動かすときは、コンテナの中では `HOST=0.0.0.0` で待ち受け、`ports` を `127.0.0.1:<port>:<port>` にしてホストの `127.0.0.1` にだけ公開する(→ [本番機の導入と運用](../system/production.md))。
- `idleTimeout: 0` は、大きいモデル(`w600k_r50.onnx` は約 170 MB)を送り終わる前に接続が切られないようにするための指定である。

## 共通の約束

| 項目           | 内容                                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| ベースパス     | `/api`(`createApp` の `basePath("/api")`)                                                                                                 |
| 形式           | 入出力とも JSON。例外は、モデルのファイル(`application/octet-stream`)と読み上げの音声(`audio/wav`)                                        |
| `Content-Type` | JSON の body を送るときは `application/json` を付ける。付けないと body は空のオブジェクト `{}` として検証される(Hono の validator の仕様) |
| ID             | メンバーの ID は UUID。パスの `:id` / `:memberId` は `z.uuid()` で検証する                                                                |
| 時刻           | ISO 8601 の文字列(例: `2026-11-27T05:37:47.584Z`)                                                                                         |
| 在室状態       | 内部 ID の `present`(在室)/ `away`(外出)/ `left`(帰宅)。表示名は設定 `status.labels`(表示名)で変える                                      |
| 認証           | なし                                                                                                                                      |

### エラーの形

| 状態コード | いつ                                                                                          | 本文                                                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 400        | パス・クエリ・body が zod スキーマに合わない                                                  | `{"success": false, "error": {"name": "ZodError", "message": "<issues の JSON 文字列>"}}`(`zValidator` の既定の応答) |
| 400        | `Content-Type: application/json` なのに body が JSON として読めない                           | テキスト `Malformed JSON in request body`                                                                            |
| 404        | 対象が見つからない(メンバー・モデル)                                                          | `{"error": "<日本語のメッセージ>"}`                                                                                  |
| 404        | 定義していないパス                                                                            | テキスト `404 Not Found`                                                                                             |
| 422        | 設定の値が不正(`PATCH /api/settings` だけ)                                                    | `{"errors": {"<キー>": "<メッセージ>"}}`                                                                             |
| 503        | 依存先がまだ使えない(VOICEVOX に届かない、監視の値がまだない)                                 | `{"error": "<日本語のメッセージ>"}`                                                                                  |
| 500        | 想定していない例外(DB に届かないなど)。`onError` を定義していないので Hono の既定の応答になる | テキスト `Internal Server Error`                                                                                     |

zod のメッセージは日本語にしてある(`packages/contracts/src/index.ts` の `z.config(z.locales.ja())`)。例: `小さすぎる値: numberは1以上である必要があります`。

## エンドポイント一覧

| メソッド | パス                        | 入力                                              | 成功時                     | 失敗時                        | ルートの定義                   |
| -------- | --------------------------- | ------------------------------------------------- | -------------------------- | ----------------------------- | ------------------------------ |
| GET      | `/api/health`               | なし                                              | 200 `HealthResponse`       | —                             | `apps/server/src/app.ts`       |
| GET      | `/api/about`                | なし                                              | 200 `AboutResponse`        | —                             | 同上                           |
| GET      | `/api/settings`             | なし                                              | 200 `SettingsSnapshot`     | —                             | `modules/settings/routes.ts`   |
| PATCH    | `/api/settings`             | JSON `settingsPatchSchema`                        | 200 `SettingsSnapshot`     | 400, 422                      | 同上                           |
| GET      | `/api/settings/revisions`   | クエリ `limit`(1〜500、既定 100)                  | 200 `SettingRevisionDto[]` | 400                           | 同上                           |
| GET      | `/api/monitor`              | なし                                              | 200 `MonitorSample`        | 503                           | `modules/monitor/routes.ts`    |
| GET      | `/api/members`              | なし                                              | 200 `MemberView[]`         | —                             | `modules/members/routes.ts`    |
| POST     | `/api/members`              | JSON `memberCreateSchema`                         | 201 `MemberView`           | 400                           | 同上                           |
| PATCH    | `/api/members/:id`          | パス `id`(UUID)、JSON `memberUpdateSchema`        | 200 `MemberView`           | 400, 404, 409                 | 同上                           |
| DELETE   | `/api/members/:id`          | パス `id`(UUID)                                   | 204(本文なし)              | 400, 404, 409                 | 同上                           |
| POST     | `/api/members/:id/merge`    | パス `id`(UUID)、JSON `memberMergeSchema`         | 200 `MemberView`           | 400, 404, 409                 | 同上                           |
| GET      | `/api/faces`                | なし                                              | 200 `FaceGallery`          | —                             | `modules/face/routes.ts`       |
| PUT      | `/api/faces/:memberId`      | パス `memberId`(UUID)、JSON `faceRegisterSchema`  | 200 `{ count }`            | 400, 404                      | 同上                           |
| DELETE   | `/api/faces/:memberId`      | パス `memberId`(UUID)                             | 200 `{ count }`            | 400, 404                      | 同上                           |
| POST     | `/api/attendance/:memberId` | パス `memberId`(UUID)、JSON `statusChangeSchema`  | 200 `{ status, since }`    | 400, 404                      | `modules/attendance/routes.ts` |
| GET      | `/api/upstream`             | なし                                              | 200 `UpstreamStatus`       | —                             | `modules/upstream/routes.ts`   |
| POST     | `/api/upstream/sync`        | なし                                              | 200 `UpstreamStatus`       | —                             | 同上                           |
| POST     | `/api/upstream/retry`       | なし                                              | 200 `UpstreamStatus`       | —                             | 同上                           |
| GET      | `/api/host`                 | なし                                              | 200 `HostStatus`           | —                             | `modules/host/routes.ts`       |
| POST     | `/api/host/check`           | なし                                              | 200 `HostStatus`           | —                             | 同上                           |
| POST     | `/api/host/update`          | なし                                              | 200 `HostStatus`           | 409, 500, 503, 504            | 同上                           |
| POST     | `/api/host/reboot`          | なし                                              | 200 `HostStatus`           | 409, 500, 503, 504            | 同上                           |
| POST     | `/api/host/poweroff`        | なし                                              | 200 `HostStatus`           | 409, 500, 503, 504            | 同上                           |
| GET      | `/api/host/logs/:source`    | パス `source`(`HOST_LOG_SOURCES`)                 | 200 `HostLogsResponse`     | 400, 404, 500, 503, 504       | 同上                           |
| GET      | `/api/vision/models`        | なし                                              | 200 `VisionModelsStatus`   | —                             | `modules/vision/routes.ts`     |
| GET      | `/api/vision/hand-models`   | なし                                              | 200 `VisionModelsStatus`   | —                             | 同上                           |
| GET      | `/api/vision/models/:name`  | パス `name`(ファイル名)、ヘッダー `If-None-Match` | 200 バイナリ / 304         | 404                           | 同上                           |
| GET      | `/api/tts/speakers`         | なし                                              | 200 `TtsSpeaker[]`         | 503                           | `modules/tts/routes.ts`        |
| POST     | `/api/tts/speak`            | JSON `ttsSpeakSchema`                             | 200 `audio/wav`            | 400, 503                      | 同上                           |
| GET      | `/api/lines`                | なし                                              | 200 `LinesStatus`          | —                             | `modules/lines/routes.ts`      |
| POST     | `/api/lines/speak`          | JSON `lineSpeakSchema`                            | 200 `audio/wav` / 204      | 400, 404, 503                 | 同上                           |
| POST     | `/api/lines/click`          | JSON `lineClickSchema`                            | 200 `audio/wav` / 204      | 400, 503                      | 同上                           |
| POST     | `/api/lines/activity`       | なし                                              | 204                        | —                             | 同上                           |
| POST     | `/api/lines/try`            | JSON `lineTrySchema`                              | 200 `LineTryResponse`      | 400, 409, 503                 | 同上                           |
| GET      | `/api/lines/topics`         | なし                                              | 200 `TopicsStatus`         | —                             | 同上                           |
| POST     | `/api/lines/topics/refresh` | なし                                              | 200 `TopicsStatus`         | —                             | 同上                           |
| GET      | `/api/events`               | WebSocket へのアップグレード                      | 101                        | 404(アップグレードでないとき) | `modules/realtime/routes.ts`   |

`modules/...` は `apps/server/src/modules/...` の略。表に名前を書いた型とスキーマは、すべて `@acs/contracts`(`packages/contracts/src/`)から export している(`{ count }` などはルートの中で作る形で、名前の付いた型はない)。「—」の行も、DB に届かないときなどは 500 になる。

## 各エンドポイント

### ヘルスチェック

`GET /api/health` は `{"status": "ok", "version": "<APP_VERSION>"}` を返す(型 `HealthResponse`、スキーマ `healthResponseSchema`)。`version` は env の `APP_VERSION`。既定の `dev` のままなら、ルートの `package.json` の `version`。DB などの依存先は確かめない。本番機の `acs-kiosk` は、これが応答してから Chromium を開く。acs-host は更新のあと、`version` が新しいバージョンになるのを待つ。キオスクは WebSocket がつながり直すたびに呼び、`version` が変わっていたら画面を読み込み直す(`apps/kiosk/src/shared/VersionWatcher.tsx`)。

### このソフトウェアについて(`/api/about`)

`GET /api/about` は、設定の「更新」のページに出す情報を返す(型 `AboutResponse`)。サーバーの起動時に 1 度だけ作る(`apps/server/src/index.ts`)。

| 項目          | 中身                                                                                |
| ------------- | ----------------------------------------------------------------------------------- |
| `name`        | ルートの `package.json` の `name`(`access-control-system`)                          |
| `description` | 同じく `description`                                                                |
| `version`     | env の `APP_VERSION`。既定の `dev` のままなら、ルートの `package.json` の `version` |
| `author`      | ルートの `package.json` の `author`                                                 |
| `license`     | 同じく `license`                                                                    |
| `repository`  | 同じく `repository.url`。なければ `null`                                            |
| `runtime`     | サーバーを動かしている Bun のバージョン(`Bun 1.x.y`)                                |
| `startedAt`   | サーバーが起動した時刻(ISO 8601)                                                    |

`GET /api/health` の `version` も同じ値を返す。

### 設定(`/api/settings`)

設定の仕組み全体は [設定](../settings/settings.md)、保存の方法は [データベース](../server/database.md) にある。

**`GET /api/settings`** は今有効な設定を返す。

```ts
interface SettingsSnapshot {
  values: Settings; // 初期値と上書き値を合わせた、全項目の値(秘密の値は伏せる)
  overridden: SettingKey[]; // 初期値から変更されているキー(例: "recognition.matchThreshold")
}
```

**秘密の値**: スキーマの `.meta()` に `secret: true` を付けた項目(今は `upstream.apiToken`「API トークン」)は、`values` に本当の値を入れない。値が入っていれば `SECRET_MASK`(`"********"`、`@acs/contracts`)、入っていなければ空の文字列 `""` を返す。WebSocket の `settings.changed` の `snapshot`、`PATCH` の応答も同じ形である。本当の値を使うのはサーバーの中(monitor の上流 API の確認など、`settings.current()`)だけで、DB には平文で入っている。

**`PATCH /api/settings`** は設定を変える。body は `settingsPatchSchema`。

```json
{
  "set": { "recognition.matchThreshold": 0.55, "tts.speaker": 8 },
  "reset": ["sound.volume"]
}
```

- `set` は「キー → 新しい値」、`reset` は初期値に戻すキーの配列。どちらも省略できる(既定は `{}` と `[]`)。
- `set` の値は、キーごとに `packages/contracts/src/settings/sections.ts` のその項目のスキーマで検証する。値がオブジェクトの項目(`tts.phrases`、`gesture.statusMap` など)はオブジェクト全体で 1 項目である。一部のキーだけを送ると、省略したキーは**今の値ではなく初期値**になる。
- 初期値と同じ値を `set` すると、その項目の上書きを消す(`reset` と同じ結果)。
- 秘密の値の項目に `SECRET_MASK` をそのまま `set` すると、何も変えない(保存してある値を残す)。キオスクは伏せた値しか知らないためである。新しい値を入れるときは新しい文字列を、消すときは `""`(初期値)を送る。
- 不正なキー・値が 1 つでもあれば何も保存せず、422 で項目ごとのメッセージを返す。

```json
{
  "errors": {
    "recognition.matchThreshold": "大きすぎる値: numberは0.95以下である必要があります",
    "no.such": "存在しない設定項目です"
  }
}
```

| メッセージ                                     | 原因                                          |
| ---------------------------------------------- | --------------------------------------------- |
| `存在しない設定項目です`                       | `set` か `reset` に、スキーマにないキーがある |
| `同じ項目を変更と初期化の両方に指定しています` | 同じキーが `set` と `reset` の両方にある      |
| zod のメッセージ(複数は `/` でつなぐ)          | 値が項目のスキーマに合わない                  |

- 成功すると 200 で保存後の `SettingsSnapshot` を返す。実際に変わった項目があれば、イベントバスに `settings.changed` を流し、WebSocket で全キオスクに `settings.changed` を配る。何も変わらなかったときは保存もイベントも行わず、今の `SettingsSnapshot` を返す。
- body の形そのもの(`set` がオブジェクトでないなど)が違うときは、`zValidator` が 400 を返す。

**`GET /api/settings/revisions?limit=100`** は設定の変更履歴を新しい順に返す。`limit` は 1〜500 の整数(既定 100)。

```ts
interface SettingRevisionDto {
  id: number;
  key: string;
  before: unknown; // null は「初期値」
  after: unknown; // null は「初期値」
  changedAt: string;
}
```

秘密の値の項目(`secret: true`)は、`before` / `after` を `********` に伏せて返す(`null` はそのまま)。キオスクからはまだ呼んでいない(履歴を見る画面はない)。

### システムの状態(`/api/monitor`)

`GET /api/monitor` は、monitor モジュールが最後に取ったキオスク本体の状態(`MonitorSample`、`packages/contracts/src/monitor.ts`)を返す。サーバーの起動直後で 1 回も取れていないときは 503 `{"error": "まだ状態を取得していません"}`。

```ts
interface MonitorSample {
  at: string; // 取得した時刻
  hostname: string;
  uptimeSeconds: number;
  cpu: {
    usage: number | null;
    cores: number;
    model: string;
    loadAverage: [number, number, number];
    temperatureC: number | null;
  };
  memory: { totalBytes: number; availableBytes: number; usage: number };
  network: {
    interfaces: NetworkInterfaceStatus[]; // 名前、up/down、MAC、IPv4/IPv6、速度、送受信量(毎秒)
    gateway: string | null;
    upstream: UpstreamReachability; // 上流 API に届くか
  };
}
```

`cpu.usage` と送受信量は前回の取得との差から出すので、最初の 1 回は `null` になる。同じ値は WebSocket の `monitor.sample` でも届く。値の読み方は [サーバーのモジュール](../server/modules.md) の monitor の節にある。

### メンバー(`/api/members`)

```ts
interface MemberView {
  id: string; // UUID
  name: string;
  status: "present" | "away" | "left";
  since: string; // 今の状態になった時刻
  iconUrl: string | null; // 写真の URL(上流から取り込んだ人で、上流が持っていれば)
  upstreamId: string | null; // 上流 API での ID。この端末だけのメンバーは null
  faceCount: number; // 登録済みの顔ベクトルの数
}
```

- **`GET /api/members`**: 全員を、追加した順(`createdAt` の昇順、同時なら `id` の昇順)で返す。
- **`POST /api/members`**: 人を追加する。body は `memberCreateSchema`(`{ "name": "千葉 太郎" }`)。名前は前後の空白を除いて 1〜64 文字。最初の状態は設定 `registration.initialStatus`(追加した人の最初の状態、既定 `left`)。201 で作った `MemberView` を返す。
- **`PATCH /api/members/:id`**: 名前を変える。body は `memberUpdateSchema`(`{ "name": "..." }`、条件は追加と同じ)。いなければ 404 `{"error": "その人は見つかりません"}`。
- **`DELETE /api/members/:id`**: 人を消す。登録した顔ベクトルと在室状態の履歴も一緒に消える(DB の `ON DELETE CASCADE`)。204 で本文なし。いなければ 404。
- 名前の変更と削除は、この端末だけのメンバー(`upstreamId` が `null`。`isLocalMember`)にしか許さない。上流 API のメンバーなら 409 `{"error": "上流 API のメンバーは、上流で変えてください"}` を返す。上流が正本なので、キオスクで変えても次の同期で戻ってしまうため(`UpstreamMemberError`、`apps/server/src/modules/members/types.ts`)。
- **`POST /api/members/:id/merge`**: この端末だけのメンバー `:id` を、上流 API のメンバーにまとめる。body は `memberMergeSchema`(`{ "into": "<まとめる先の id>" }`)。顔ベクトルと在室状態の履歴をまとめる先に移し、`:id` を消す。200 でまとめる先の `MemberView` を返す。どちらかがいなければ 404。同じ人どうし、`:id` が上流のメンバー、まとめる先がこの端末だけのメンバー、のときは 409 `{"error": "..."}`(`MergeError`)。

追加・名前の変更・削除・まとめのあとは、WebSocket の `members.changed` で一覧全体を配る。顔のあった人を消したとき・まとめたときは `faces.changed` も配る。上流からの取り込みと通知で変わったときも同じイベントを配る。

### 顔ベクトル(`/api/faces`)

- **`GET /api/faces`**: 照合に使う顔ベクトルの一覧(`FaceGallery`)。顔が 1 つ以上ある人だけが入る。キオスクはこれを手元に持ち、ブラウザの中で照合する(→ [顔認識と本人確認](../face-auth/face-recognition.md))。

```ts
interface FaceGallery {
  faces: { memberId: string; vectors: number[][] }[]; // vectors は 512 次元、長さ 1 にそろえたもの
}
```

- **`PUT /api/faces/:memberId`**: 顔ベクトルを登録する。body は `faceRegisterSchema`。

```
{ "vectors": [[0.012, -0.034, …(全部で 512 個)], …(1〜20 個)], "replace": true }
```

| 項目      | 内容                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vectors` | 1〜20 個のベクトル。各ベクトルは有限の数値がちょうど 512 個(`faceVectorSchema`、`FACE_VECTOR_LENGTH`)で、長さ(ノルム)が `MIN_FACE_VECTOR_NORM`(1e-6)より大きいもの |
| `replace` | `true`(既定)ならその人のキオスクで登録した顔をすべて入れ替える(上流から届いた顔は残す)。`false` なら追加する                                                       |

- サーバーは各ベクトルを長さ 1 にそろえてから保存する(`apps/server/src/modules/face/service.ts` の `normalize`)。成功すると 200 で `{ "count": <その人の顔の数> }` を返し、`faces.changed` と `members.changed`(`faceCount` が変わるため)を配る。
- その人がいなければ 404 `{"error": "その人は見つかりません"}`。
- 上流とひも付いた人なら、上流へ顔を送るジョブを送信キューに積む(設定 `upstream.sendFaces` がオンで `upstream.faceEndpoint` が空でないとき。→ [上流 API との連携](../server/upstream.md))。応答は上流に送れたかどうかを待たない。
- **`DELETE /api/faces/:memberId`**: その人の、キオスクで登録した顔ベクトル(`source` が `local`)を消す。上流から届いた顔は残す。200 で `{ "count": <消した数> }` を返す。1 つでも消したら `faces.changed` と `members.changed` を配る。その人がいなければ 404。
- すべて 0(長さが 0)のベクトルは向きが決まらず長さ 1 にそろえられないので、スキーマの段階で 400 にする(メッセージ `すべて 0 の顔ベクトルは登録できません`)。1 つでもあれば何も保存しない。

### 在室状態(`/api/attendance`)

**`POST /api/attendance/:memberId`** は在室状態を変える。body は `statusChangeSchema`。

```json
{ "status": "present", "trigger": "tap" }
```

| 項目      | 内容                                                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`  | `present` / `away` / `left`                                                                                                                       |
| `trigger` | 何で変えたか。`tap`(本人確認の画面のボタン)/ `gesture`(手の形)/ `board`(待ち受けの一覧でメンバーを押して変えた。顔認識を通っていない)。履歴に残す |

- 状態が変わったときは、メンバーの状態と `statusSince` を更新し、`AttendanceEvent` に履歴を 1 行残し(同じトランザクション)、`members.changed` を配る。
- 今と同じ状態を送ったときは何もしない(履歴もイベントもなし)。どちらの場合も 200 で `{ "status": "...", "since": "<今の状態になった時刻>" }` を返す。
- その人がいなければ 404 `{"error": "その人は見つかりません"}`。
- 上流とひも付いた人の状態が変わったら、上流へ送るジョブを同じトランザクションで送信キューに積む(設定 `upstream.attendanceEndpoint` が空でないとき)。応答は上流に送れたかどうかを待たない(→ [上流 API との連携](../server/upstream.md))。

### 上流 API とのつながり(`/api/upstream`)

上流 API との取り込み・通知・送信キューの様子と、手で行う操作。仕組みは [上流 API との連携](../server/upstream.md) にある。

- **`GET /api/upstream`**: 今の様子(`UpstreamStatus`)。
- **`POST /api/upstream/sync`**: メンバーを今すぐ取り込む。取り込みが終わってから、そのあとの様子を返す(取り込み中に呼ぶと、今の回が終わったあとにもう 1 回取り込む)。つなぐ設定がオフか一覧の URL が空なら、何もせずに今の様子を返す。
- **`POST /api/upstream/retry`**: 上流に断られて止めている送信(`state = "failed"`)を、すべて送るのを待つ状態に戻して送り直す。送ったあとの様子を返す。

```ts
interface UpstreamStatus {
  active: boolean; // つなぐ設定がオンで、メンバー一覧の URL が入っている
  sync: {
    state: "off" | "idle" | "syncing" | "error";
    lastSuccessAt: string | null; // 最後に取り込めた時刻
    lastAttemptAt: string | null;
    error: string | null; // 最後の取り込みが失敗した理由
    result: UpstreamSyncResult | null; // 最後に取り込めたときの人数(received・created・updated・linked・merged・removed・skipped)と notes
  };
  socket: {
    state: "off" | "connecting" | "connected" | "disconnected";
    error: string | null;
    lastEventAt: string | null; // 最後に通知を受け取った時刻
  };
  queue: {
    pending: number; // 送るのを待っている件数
    failed: number; // 上流に断られて止めている件数
    lastError: string | null;
    lastSentAt: string | null;
  };
}
```

### キオスク本体の操作(`/api/host`)

キオスク本体の更新・再起動・電源オフ・ログと、その状態。サーバーは本体を直接は操作せず、本番機の acs-host に頼む(→ [本体の操作(acs-host)](../system/host-agent.md))。env の `HOST_AGENT_DIR` がない環境(開発環境)では、状態は読めるが、操作は 503 で断る。

- **`GET /api/host`**: 今わかっている状態(`HostStatus`)をすぐ返す。acs-host とのつながりと音量の確認は後ろで行い、結果は WebSocket の `host.status` で届く。
- **`POST /api/host/check`**: GitHub のリリースを今すぐ確かめ、そのあとの状態を返す。確かめられなくても 200 で、理由は `release.error` に入る。
- **`POST /api/host/update`**: いちばん新しいリリースへの更新を始める(リリースのファイルの取り出しから、本体のファイルの入れ替えまで。→ [本体の操作(acs-host)](../system/host-agent.md) の「更新」)。`canUpdate` でなければ 409(更新している・電源を頼んだあと・新しいバージョンがない)。始めたら `update.state` が `running` の状態を返し、進み具合は `host.status` で届く。
- **`POST /api/host/reboot`**・**`POST /api/host/poweroff`**: 3 秒ほどあとに再起動・電源オフする。更新している間は 409。頼めたら `power` が `reboot` / `poweroff` の状態を返す。
- **`GET /api/host/logs/:source`**: ログの新しいほうの行(設定 `system.logLines`)。`source` は `app`・`postgres`・`voicevox`・`redis`・`llm`・`kiosk`・`chromium`・`sway`・`system`・`update`。`update` は最後の更新の記録で、1 度も更新していなければ 404。

| 状態コード | 意味                                                                 |
| ---------- | -------------------------------------------------------------------- |
| 409        | 今はできない(更新している、電源を頼んだあと、新しいバージョンがない) |
| 500        | acs-host が断った・失敗した(`busy` 以外の `code`)                    |
| 503        | `HOST_AGENT_DIR` がなく、本体を操作できない                          |
| 504        | acs-host から返事がない(設定 `system.hostTimeoutSeconds` を過ぎた)   |

失敗したときの本文は `{ error: string }`(画面にそのまま出せる文)。

```ts
interface HostStatus {
  version: string; // 今のバージョン(/api/health と同じ)
  // acs-host とのつながり
  agent:
    | { state: "unconfigured" } // HOST_AGENT_DIR がない
    | { state: "checking" }
    | { state: "ready"; checkedAt: string }
    | { state: "unreachable"; error: string; checkedAt: string };
  // リポジトリ(設定 update.repository)のリリース
  release:
    | { state: "never" }
    | { state: "checking" }
    | {
        state: "ok";
        latest: HostRelease | null;
        newer: boolean;
        checkedAt: string;
      }
    | { state: "error"; error: string; checkedAt: string };
  update: HostUpdateRun | null; // 最後の(今の)更新
  canUpdate: boolean; // つながっていて、新しいリリースがあり、更新中でも電源を頼んだあとでもない
  volume: {
    percent: number | null;
    readAt: string | null;
    error: string | null;
  };
  nextRebootAt: string | null; // 次の定時再起動。オフなら null
  power: "reboot" | "poweroff" | null; // 頼んだ(まもなく止まる)
}

interface HostRelease {
  version: string; // 先頭の v を外したもの(2.1.0)
  tag: string; // v2.1.0
  name: string;
  url: string;
  publishedAt: string | null;
  notes: string; // リリースノート(Markdown のまま)
  prerelease: boolean;
}

interface HostUpdateRun {
  state: "running" | "succeeded" | "failed" | "rolledBack";
  // fetch → prepare → backup → host → up → verify →(rollback)→ done。pull・restart・health は 2.0 の acs-host のもの
  step: HostUpdateStep;
  from: string;
  to: string;
  startedAt: string;
  finishedAt: string | null;
  // fetch-failed・prepare-failed・backup-failed・host-failed・up-failed・verify-failed・rollback-failed
  // (2.0 の acs-host は pull-failed・restart-failed・health-timeout)
  reason: string | null;
  backup: string | null; // 更新の前に取った DB の退避(本番機の /srv/acs/shared からの相対パス)
  rebootRequired: boolean; // 画面まわり(Sway・Chromium・自動ログイン・パッケージ)が変わり、再起動で反映する
}
```

### 顔と手のモデル(`/api/vision`)

モデルの取得と配信の仕組みは [サーバーのモジュール](../server/modules.md) の vision の節と [ブラウザ内推論](../vision/inference.md) にある。

- **`GET /api/vision/models`**: 顔のモデル(3 ファイル)の状態。
- **`GET /api/vision/hand-models`**: 手のモデル(2 ファイル)の状態。

```ts
type VisionModelsStatus =
  | { state: "checking" }
  | { state: "ready"; files: { name: string; bytes: number }[] }
  | { state: "downloading"; receivedBytes: number; totalBytes: number | null }
  | { state: "extracting" }
  | { state: "error"; message: string; retryAt: string | null };
```

- **`GET /api/vision/models/:name`**: モデルのファイルそのものを返す。顔と手のどちらのファイルもこのパスで取る。`name` に使えるのは次の 5 つだけで、それ以外の名前や、まだ `ready` でないときは 404 `{"error": "モデルがまだ用意できていません"}`。

| `name`                                       | 用途                 |
| -------------------------------------------- | -------------------- |
| `det_10g.onnx`                               | 顔の検出(SCRFD)      |
| `2d106det.onnx`                              | 106 点のランドマーク |
| `w600k_r50.onnx`                             | 顔ベクトル(ArcFace)  |
| `palm_detection_mediapipe_2023feb.onnx`      | 手のひらの検出       |
| `handpose_estimation_mediapipe_2023feb.onnx` | 指の 21 点           |

- 応答ヘッダーは `Content-Type: application/octet-stream`、`Content-Length`、`ETag`、`Cache-Control: no-cache`。`ETag` はファイルの大きさと更新時刻から作る(`"<大きさの16進>-<更新時刻ミリ秒の16進>"`)。
- リクエストの `If-None-Match` が `ETag` と完全に一致すれば 304(本文なし)を返す。キオスクの Worker は取得したモデルを Cache Storage(`acs-face-models`)に置き、2 回目からは `If-None-Match` を付けて取る(`apps/kiosk/src/features/vision/face.worker.ts` の `loadModel`)。

### 読み上げ(`/api/tts`)

VOICEVOX Engine への中継。仕組みは [効果音と読み上げ](../audio/sound-and-speech.md) にある。

- **`GET /api/tts/speakers`**: 読み上げに使える声の一覧(`TtsSpeaker[]`)。VOICEVOX の話者ごとのスタイルを 1 件ずつに平らにし、歌声のスタイルは除く。

```json
[
  { "id": 3, "name": "ずんだもん", "style": "ノーマル" },
  { "id": 1, "name": "ずんだもん", "style": "あまあま" }
]
```

- **`POST /api/tts/speak`**: 文を読んだ音声を返す。body は `ttsSpeakSchema`。

```json
{
  "text": "千葉 太郎さん、こんにちは",
  "voice": { "speaker": 3, "speedScale": 1.1 }
}
```

| 項目    | 内容                                                                                                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`  | 読む文。前後の空白を除いて 1〜200 文字(`TTS_TEXT_MAX_LENGTH`。設定の `tts.phrases`・`tts.previewText` の上限と同じ定数)                                                                               |
| `voice` | 省略可。`speaker` / `speedScale` / `volumeScale` / `pitchScale` / `intonationScale` のうち指定したものだけ、設定 `tts.*` の代わりに使う(`ttsVoiceSchema`。範囲は設定と同じ)。設定画面の試し聞きで使う |

- 成功すると 200 で WAV(`Content-Type: audio/wav`、`Cache-Control: no-store`)を返す。
- VOICEVOX に届かない、時間切れ、VOICEVOX がエラーを返したときは、どちらのエンドポイントも 503 `{"error": "VOICEVOX に接続できません: ..."}` などを返す。待つ時間(設定 `tts.timeoutSeconds`)は 1 回の要求全体に掛かる。`/speak` では VOICEVOX の `audio_query` と `synthesis` を合わせてこの時間を超えたら、503 `{"error": "VOICEVOX が <秒> 秒以内に音声を返しませんでした"}` になる。
- 入力が合わないときの 400 は、`error` が文字列ではなく zod のエラーのオブジェクトになる(共通の約束の「エラーの形」)。キオスクの `speech.ts` は、どちらの形でも読めるメッセージにしてから例外を投げる。
- サーバーは設定 `tts.enabled`(読み上げを使う)を見ない。切っているときに呼ばないのはキオスク側の役目である。

### セリフの作り置き(`/api/lines`)

`apps/server/src/modules/lines/routes.ts`。仕組みは [セリフの作り置き](../audio/lines.md) にある。

- **`GET /api/lines`**: 作り置きの様子(`LinesStatus`)。`llm` は LLM とモデルの様子、`activity` はいま何をしているか、`total`・`ready`・`fresh` は全部の数・使える数・まだ使っていない数。`click` は押したときのひとことの同じ 3 つの数(作らない設定なら `total` は 0)。
- **`POST /api/lines/speak`**: body `{ memberId, status }`(`lineSpeakSchema`)。その人・その状態で読み上げる音声(WAV、`Cache-Control: no-store`)を返す。応答のヘッダー `X-Line-Source` は、作り置きのセリフを使ったら `generated`、「読み上げ」の文を使ったら `template`。
  - その人がいなければ 404 `{"error": "その人はいません"}`。
  - その状態の「読み上げ」の文(`tts.phrases`)が空なら 204(読み上げない)。
  - VOICEVOX に届かなければ 503。
  - 作り置きを使ったら、そのセリフを「使った」にする(次に人がいない間に作り直す)。
- **`POST /api/lines/click`**: body `{ model? }`(`lineClickSchema`、`model` はいま出ているキャラクタのモデルの ID、64 文字まで)。キャラクタを押したときのひとことを、そのモデルの声で読んだ音声(WAV、`Cache-Control: no-store`)を返す。`X-Line-Source` は、作り置きを使ったら `generated`、`character.clickPhrases` の文を使ったら `template`。
  - 読み上げがオフか、作り置きも `character.clickPhrases` もなければ 204(鳴らさない)。
  - VOICEVOX に届かなければ 503。
  - 作り置きを使ったら、そのひとことを「使った」にする(次に人がいない間に作り直す)。
- **`POST /api/lines/activity`**: キオスクに人がいる(顔が映った・画面に触れた)。サーバーは作りかけのセリフを止め、設定 `lines.idleAfterSeconds` の間は作らない。204。
- **`POST /api/lines/try`**: body `{ status, name }`(`lineTrySchema`、`name` は 1〜40 文字)か、押したときのひとことなら `{ kind: "click" }`(名前は入れない)。保存してある設定で 1 つ作り、`LineTryResponse`(`text`: 名前を入れたセリフか `null`、`raw`: LLM が返したもの、`problem`: 使えない理由、`elapsedMs`、渡した `weather`・`news`)を返す。作ったものは置いておかない。
  - 「セリフを作る」か読み上げがオフなら 409、ほかで試している途中も 409。
  - LLM の用意ができていない(取得中・届かない)、時間切れ、LLM がエラーを返したときは 503。
- **`GET /api/lines/topics`**: いま LLM に渡せる天気の文とニュースの見出し(`TopicsStatus`)。
- **`POST /api/lines/topics/refresh`**: 天気とニュースを今すぐ取り直し、`TopicsStatus` を返す。外へ取りに行くので、届かないときは `state: "error"` になる(HTTP は 200)。

## WebSocket(`/api/events`)

サーバーで起きた変更をキオスクへ知らせる、サーバーからの一方向の通知。

- 接続先は `ws://<ページのホスト>/api/events`(https のページなら `wss://`)。開発時は Vite が中継する。
- サーバーは接続しているすべてのクライアントに、同じイベントを JSON の文字列(テキストフレーム)で送る。1 メッセージが 1 イベントで、型は `packages/contracts/src/events.ts` の `ServerEvent`。
- 接続した直後に送るメッセージはない。今の値は、接続のたびにキオスクが HTTP で取り直す(後述)。
- クライアントからのメッセージは読まない(`onMessage` を定義していない)。
- 送信に失敗したクライアントは一覧から外す(`apps/server/src/modules/realtime/hub.ts`)。
- アップグレードのない普通の GET は 404 になる。

### イベントの一覧

| `type`              | 中身                                                                                               | 送るとき                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `settings.changed`  | `keys: SettingKey[]`(変わったキー)、`snapshot: SettingsSnapshot`(変更後の全設定。秘密の値は伏せる) | `PATCH /api/settings` で 1 つ以上の項目が変わったとき                                                              |
| `monitor.sample`    | `sample: MonitorSample`                                                                            | monitor が状態を取るたび(設定 `monitor.intervalSeconds`「取得の間隔」、既定 3 秒ごと)                              |
| `members.changed`   | `members: MemberView[]`(一覧全体)                                                                  | 人の追加・名前の変更・削除・まとめ、顔の登録、在室状態の変更、上流からの取り込みと通知                             |
| `faces.changed`     | なし                                                                                               | 顔の登録、顔のあった人の削除・まとめ、上流の顔の変更。キオスクは `GET /api/faces` で取り直す                       |
| `upstream.status`   | `status: UpstreamStatus`                                                                           | 上流 API との取り込み・接続・送信キューの様子が変わるたび                                                          |
| `vision.models`     | `status: VisionModelsStatus`                                                                       | 顔のモデルの状態が変わるたび(取得中は約 0.5 秒ごとに進み具合)                                                      |
| `vision.handModels` | `status: VisionModelsStatus`                                                                       | 手のモデルの状態が変わるたび                                                                                       |
| `host.status`       | `status: HostStatus`                                                                               | acs-host とのつながり・リリースの確認・更新の進み具合(更新中は 1 秒ごとに読み直す)・音量・再起動の予定が変わるたび |
| `lines.status`      | `status: LinesStatus`                                                                              | LLM の様子(取得中は 3 秒ごとに進み具合)・作り置きの数・いまの様子が変わるたび                                      |

```ts
type ServerEvent =
  | { type: "settings.changed"; keys: SettingKey[]; snapshot: SettingsSnapshot }
  | { type: "monitor.sample"; sample: MonitorSample }
  | { type: "members.changed"; members: MemberView[] }
  | { type: "faces.changed" }
  | { type: "vision.models" | "vision.handModels"; status: VisionModelsStatus }
  | { type: "upstream.status"; status: UpstreamStatus }
  | { type: "host.status"; status: HostStatus }
  | { type: "lines.status"; status: LinesStatus };
```

サーバーの中では、各モジュールがプロセス内のイベントバスに出したイベントを realtime モジュールが受け、`ServerEvent` に直して配る(→ [サーバーのモジュール](../server/modules.md))。イベントバスの `monitor.sampled` は WebSocket では `monitor.sample` という名前になる。

### 状態を変えたときの流れ

```mermaid
sequenceDiagram
  participant K as キオスク(状態を変えた画面)
  participant O as ほかのキオスク画面
  participant R as attendance の routes / service
  participant D as PostgreSQL
  participant B as イベントバス
  participant H as realtime

  K->>R: POST /api/attendance/:memberId
  R->>D: 状態の更新と履歴の追加(1 トランザクション)
  R->>B: members.changed
  B->>H: ハンドラーを呼ぶ
  H->>D: メンバー一覧を読む
  H-->>K: members.changed(一覧全体)
  H-->>O: 同じイベント
  R-->>K: 200 {status, since}
```

イベントバスはハンドラーを順に `await` するので、HTTP の応答は WebSocket への送信が終わってから返る。

## キオスクからの呼び方

### Hono RPC(`hc`)

`apps/kiosk/src/api.ts` で型付きのクライアントを 1 つ作り、画面のどこからでも使う。

```ts
import type { AppType } from "@acs/server";
import { hc } from "hono/client";

export const api = hc<AppType>(location.origin).api;
```

- `AppType` は `apps/server/src/app.ts` の `createApp` の戻り値の型である。`apps/server/package.json` の `exports` が `src/app.ts` を指しているので、キオスクは `@acs/server`(devDependencies)から型だけを import できる。そのため **`app.ts` からは Prisma や Bun に依存するコードを import しない**(型の import だけにする)。モジュールの実装は `index.ts` で組み立てて `createApp` に渡す。
- ベース URL は `location.origin`。開発時は Vite(5173)が中継し、本番では app 自身になるので、同じコードで動く。
- 呼び方の例:

```ts
const res = await api.attendance[":memberId"].$post({
  param: { memberId: member.id },
  json: { status: "present", trigger: "tap" },
});
if (res.ok) {
  const { status, since } = await res.json();
}
```

- ルートで `c.json(body, 200)` のように状態コードを書いているので、`res.status` で応答の型を絞り込める(例: `apps/kiosk/src/features/settings/SettingsProvider.tsx` の `res.status === 422`)。
- モデルのファイル(Worker が `fetch` で取る)と WebSocket は `hc` を使わず、URL を組み立てて直接つなぐ。

### 呼び出し箇所

| エンドポイント                                            | 呼ぶ場所                                                    | いつ                                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `GET /api/settings`                                       | `apps/kiosk/src/features/settings/SettingsProvider.tsx`     | WebSocket がつながるたび                                                                        |
| `PATCH /api/settings`                                     | 同上(`save`)                                                | 設定画面で「保存」したとき                                                                      |
| `GET /api/monitor`                                        | `apps/kiosk/src/features/monitor/useMonitor.ts`             | 画面を開いたときと、WebSocket がつながるたび                                                    |
| `GET /api/members`                                        | `apps/kiosk/src/features/members/MembersProvider.tsx`       | WebSocket がつながるたび                                                                        |
| `GET /api/faces`                                          | 同上                                                        | WebSocket がつながるたびと、`faces.changed` を受けたとき                                        |
| `POST /api/members`                                       | `apps/kiosk/src/pages/RegisterPage.tsx`                     | 顔の登録で、一覧にない名前の人を保存するとき                                                    |
| `PUT /api/faces/:memberId`                                | 同上                                                        | 顔の登録で保存するとき(`replace: true`)                                                         |
| `DELETE /api/members/:id`                                 | 同上、`apps/kiosk/src/features/members/MemberSheet.tsx`     | 顔の登録の画面、またはメンバーの操作の画面で人を消したとき                                      |
| `PATCH /api/members/:id`                                  | `apps/kiosk/src/features/members/MemberSheet.tsx`           | メンバーの操作の画面で名前を変えたとき                                                          |
| `DELETE /api/faces/:memberId`                             | 同上                                                        | メンバーの操作の画面で顔のデータを消したとき                                                    |
| `POST /api/members/:id/merge`                             | 同上                                                        | メンバーの操作の画面で上流のメンバーにまとめたとき                                              |
| `POST /api/attendance/:memberId`                          | `apps/kiosk/src/pages/KioskPage.tsx`                        | 本人確認の画面かメンバーの操作の画面で状態を選んだとき(ボタンまたは手の形)                      |
| `GET /api/about`                                          | `apps/kiosk/src/features/settings/AboutPanel.tsx`           | 設定の「更新」を開いたとき                                                                      |
| `GET /api/health`                                         | `apps/kiosk/src/shared/VersionWatcher.tsx`                  | WebSocket がつながるたび(バージョンが変わっていたら読み込み直す)                                |
| `GET /api/host`                                           | `apps/kiosk/src/features/host/useHostStatus.ts`             | 設定の「キオスク本体」「更新」を開いたときと、WebSocket がつながるたび                          |
| `POST /api/host/check`、`POST /api/host/update`           | `apps/kiosk/src/features/host/UpdatePanel.tsx`              | 設定の「更新」で「今すぐ確かめる」「X に更新する」を押したとき                                  |
| `POST /api/host/reboot`、`POST /api/host/poweroff`        | `apps/kiosk/src/features/host/PowerPanel.tsx`               | 設定の「キオスク本体」で「再起動する」「電源を切る」を押して確かめたとき                        |
| `GET /api/host/logs/:source`                              | `apps/kiosk/src/features/host/LogsPanel.tsx`                | 設定の「キオスク本体」のログで出どころを押したとき                                              |
| `GET /api/upstream`                                       | `apps/kiosk/src/features/upstream/useUpstreamStatus.ts`     | 待ち受けと設定の「上流 API」を開いたときと、WebSocket がつながるたび                            |
| `POST /api/upstream/sync`、`POST /api/upstream/retry`     | `apps/kiosk/src/features/upstream/UpstreamPanel.tsx`        | 設定の「上流 API」で「今すぐ取り込む」「止めた送信を送り直す」を押したとき                      |
| `GET /api/vision/models`、`GET /api/vision/hand-models`   | `apps/kiosk/src/features/vision/VisionProvider.tsx`         | WebSocket がつながるたび                                                                        |
| `GET /api/vision/models/:name`                            | `apps/kiosk/src/features/vision/face.worker.ts`             | 推論の Worker を起動するとき                                                                    |
| `GET /api/tts/speakers`                                   | `apps/kiosk/src/features/settings/fields/SpeakerSelect.tsx` | 設定画面に「声」の欄を出したとき                                                                |
| `POST /api/tts/speak`                                     | `apps/kiosk/src/features/sound/speech.ts`                   | 状態を変えたとき(セリフの生成がオフか、`/api/lines/speak` が失敗したとき)と、設定画面の試し聞き |
| `POST /api/lines/speak`                                   | `apps/kiosk/src/features/lines/speakLine.ts`                | 状態を変えたとき(セリフの生成がオンのとき)                                                      |
| `POST /api/lines/click`                                   | `apps/kiosk/src/features/lines/speakLine.ts`                | キャラクタの体を押したとき(読み上げがオンで、ほかの声が鳴っていないとき)                        |
| `POST /api/lines/activity`                                | `apps/kiosk/src/features/lines/presence.ts`                 | 顔が映った・画面に触れたとき、本人確認・メンバーの操作・登録の画面の間(10 秒に 1 回まで)        |
| `GET /api/lines`、`POST /api/lines/try`                   | `apps/kiosk/src/features/lines/LinesPanel.tsx`              | 設定の「セリフの生成」を開いたとき、「作って聞く」を押したとき                                  |
| `GET /api/lines/topics`、`POST /api/lines/topics/refresh` | `apps/kiosk/src/features/lines/TopicsPanel.tsx`             | 設定の「話題」を開いたとき、「今すぐ取り直す」を押したとき                                      |

`GET /api/settings/revisions` は、今のキオスクからは呼んでいない。

### イベントの受け取りと再接続

```mermaid
stateDiagram-v2
  [*] --> connecting: /api/events に接続
  connecting --> open: onopen(再接続の回数を 0 に戻し、購読者の onOpen を呼ぶ)
  connecting --> closed: onclose
  open --> closed: onclose
  closed --> connecting: 待ってから接続し直す(1, 2, 5, 10, 10, ... 秒)
```

- `apps/kiosk/src/shared/useServerEvents.ts` が WebSocket を張る。切れたら `RECONNECT_DELAYS = [1000, 2000, 5000, 10000]` ミリ秒の順に待って接続し直し、4 回目以降は 10 秒ごとに試す。つながったら待ち時間を最初に戻す。待ち時間は接続の仕組みそのものなので設定項目にはしていない。
- 受け取ったメッセージは `JSON.parse` して `ServerEvent` として渡す。読めなかったものは `console.warn` に出して捨てる。
- `apps/kiosk/src/shared/serverEvents.tsx` の `ServerEventsProvider` がアプリ全体で WebSocket を 1 本だけ張り、購読者に配る。各機能は `useServerEvent({ onEvent, onOpen })` で受け取る。
- **`onOpen` は接続のたび(再接続を含む)に呼ばれる。** 切れている間に起きた変更はイベントでは届かないので、各機能は `onOpen` で HTTP から今の値を取り直す(上の表の「WebSocket がつながるたび」)。
- 接続の状態(`connecting` / `open` / `closed`)は `useConnection()` で取れ、画面下のステータスの表示に使う。

## 関連文書

- [サーバーのモジュール](../server/modules.md): 各ルートの裏側の処理とイベントバス
- [データベース](../server/database.md): 保存の仕方とテーブル
- [上流 API との連携](../server/upstream.md): 上流とのやり取り(サーバーだけが行う)
- [設定](../settings/settings.md): 設定の仕組みと全項目の一覧
- [効果音と読み上げ](../audio/sound-and-speech.md): `/api/tts` の使われ方
- [ブラウザ内推論](../vision/inference.md): モデルの取得と Worker
- [設計方針](../overview/design-plan.md): 本番構成・上流 API との連携などの未実装の計画
