# サーバーのモジュール

## 概要

サーバー(`apps/server`)は Bun + Hono + Prisma で作ったモジュラモノリスである。機能ごとに `apps/server/src/modules/<名前>/` へ分け、モジュール同士は直接呼び合わず、プロセス内のイベントバスで変更を知らせ合う。

- 入口は `apps/server/src/index.ts`。env を読み、DB とイベントバスを作り、各モジュールを組み立てて Bun に渡す(composition root)。
- HTTP のルートは `apps/server/src/app.ts` の `createApp` で束ねる。API の仕様は [HTTP API と WebSocket](../api/http-api.md) にある。
- アプリの動作に関わる値はすべて設定(settings モジュール、DB に保存)から読む。env に置くのは起動に必要な値だけである。
- 今あるモジュールは settings、members、face、attendance、upstream、tts、vision、monitor、host、realtime の 10 個。logs は未実装である。

```
apps/server/
  package.json          scripts(dev / start / typecheck / db:*)
  prisma.config.ts      Prisma CLI の設定(スキーマとマイグレーションの場所、DATABASE_URL)
  prisma/               schema.prisma と migrations/(→ データベース)
  src/
    index.ts            組み立てと起動
    app.ts              ルートを束ねる。キオスクが型(AppType)を import する
    lib/
      env.ts            環境変数の読み込みと検証
      db.ts             Prisma クライアントを作る
      event-bus.ts      プロセス内のイベントバス
      runner.ts         同時に 1 本しか走らない定期の処理(upstream と host が使う)
      member-merge.ts   メンバーのまとめ(members と upstream が使う)
      zip.ts            zip から必要なファイルだけを取り出す(vision が使う)
      cross-origin-isolation.ts  COOP/COEP を付けるミドルウェア
      kiosk-static.ts   ビルドしたキオスクの画面を配信する(KIOSK_DIST_DIR を指定したとき)
    modules/
      settings/  members/  face/  attendance/  upstream/  tts/  vision/  monitor/  host/  realtime/
    testing/
      build-zip.ts      テスト用の zip を組み立てる
    generated/prisma/   prisma generate が作るクライアント(git の対象外)
```

## モジュールの作り

1 つのモジュールは、役割ごとに次のファイルに分ける。必要のないファイルは作らない(例: DB を使わない tts には `repository.ts` がない)。

| ファイル        | 役割                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`      | モジュールを作る関数(`createXxxModule`)と、公開する型の re-export。依存(`db`、`bus`、`settings` など)を受け取り、`repository` を作って `service` に渡す |
| `routes.ts`     | Hono のルート。`zValidator` で入力を検証し、`service` を呼び、状態コードを決める。業務の処理は書かない                                                  |
| `service.ts`    | 業務の処理。イベントバスへの通知もここで行う。DB には `repository` を通してだけ触る                                                                     |
| `repository.ts` | Prisma を使う DB 操作。複数の書き込みはここでトランザクションにまとめる。テストではメモリの実装に差し替える                                             |
| `types.ts`      | 公開インターフェース(`XxxService`)と、外に見せる例外などの型。ほかのモジュールと `routes.ts` はこの型だけを見る                                         |

守っていること:

- **ほかのモジュールの実装を import しない。** 使うのは公開インターフェースの型だけで、実体は `index.ts`(composition root)で渡す。例えば members は `import type { SettingsService } from "../settings"` で型を受け、`createMembersModule({ db, settings, bus })` で実体をもらう。
- 変更をほかのモジュールに知らせるときは、相手を呼ばずにイベントバスに流す。
- 時計(`now`)・`fetch`・ファイルの置き場所(`dir`)・OS の情報(`sources`)など、外の世界に触る部分は引数で差し替えられるようにする(テストのため)。
- `app.ts` はキオスクに型として import されるので、Prisma や Bun に依存するコードを import しない(型の import だけにする)。WebSocket の `upgradeWebSocket` も `index.ts` で `hono/bun` から取り、`AppDeps` として渡している。

## 組み立て(`index.ts` と `app.ts`)

`apps/server/src/index.ts` は上から順に次を行う。

1. `loadEnv()` で環境変数を検証する。不正なら `環境変数が不正です` の例外で止まる。
2. `createDb(env.DATABASE_URL)` で Prisma クライアントを作る。
3. `new EventBus()` を作る。
4. `await createSettingsModule({ db, bus })`。DB から保存済みの設定を読み込むので非同期である。DB に届かない・テーブルがないときは、ここで起動に失敗する。
5. `createMembersModule({ db, settings, bus })`、`createFaceModule({ db, bus })`、`createAttendanceModule({ db, bus })`。
6. `createRealtimeModule({ bus, settings, members })`。イベントバスの購読をここで始めるので、このあとに動き出すモジュールのイベントも取りこぼさない。
7. `createMonitorModule({ settings, bus })` を作って `start()`。
8. `createVisionModule(...)` と `createHandModelsModule(...)` を作って `start()`(`dir` は `env.MODELS_DIR`)。
9. `createTtsModule({ settings, bus, baseUrl: env.VOICEVOX_URL })`。続けて `createLinesModule({ settings, bus, members, tts, llmUrl: env.LLM_URL, redisUrl: env.REDIS_URL })` を作って `start()`。
10. バージョン(`APP_VERSION`。`dev` ならルートの `package.json` の `version`)を決め、`createHostModule({ settings, bus, version, agentDir: env.HOST_AGENT_DIR })` を作って `start()`。
11. `createApp({...})` に全モジュールを渡して `/api` のアプリを作る。
12. 外側に Hono のアプリをもう 1 つ作り、`crossOriginIsolation()`(すべての応答に COOP/COEP を付けるミドルウェア)を掛けて `/api` のアプリをつなぐ。env の `KIOSK_DIST_DIR` があれば、その後ろに `kioskStatic(dir)`(ビルドした画面の配信)をつなぐ。`KIOSK_DIST_DIR` に `index.html` がなければ例外で止まる。
13. `export default { hostname: env.HOST, port, fetch, websocket, idleTimeout: 0 }` で Bun に渡す。

各モジュールの `stop()` は index.ts からは呼んでいない(テストで使う)。終了時の後始末(グレースフルシャットダウン)はない。

`apps/server/src/app.ts` の `createApp(deps: AppDeps)` は、`/api` の下に `/health` と各モジュールのルート(`/settings`、`/monitor`、`/members`、`/faces`、`/attendance`、`/vision`、`/tts`、`/upstream`、`/host`、`/events`)をつなぐ。戻り値の型 `AppType` をキオスクの Hono RPC が使う(→ [HTTP API と WebSocket](../api/http-api.md))。

## イベントバス

`apps/server/src/lib/event-bus.ts` の `EventBus` は、モジュール間で変更を知らせるためのプロセス内のイベントバスである。

- `on(type, handler)` で購読し、戻り値の関数で購読をやめる。
- `emit(type, payload)` は、登録順にハンドラーを 1 つずつ `await` する。1 つが例外を投げても `console.error` に出して残りを呼び、`emit` 自体は失敗しない。
- `emit` を `await` した側は、すべてのハンドラー(WebSocket への送信を含む)が終わるまで待つ。HTTP の応答もそのあとになる。
- イベントの名前と中身は `DomainEvents` で型を付けている。プロセスの外へは出ない(Redis の pub/sub は使っていない。Redis は lines モジュールの作り置きにだけ使う)。

| イベント            | 中身                         | 出すモジュール                                                                                                                  | 受けるモジュール                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings.changed`  | `keys: SettingKey[]`         | settings(`patch` で 1 つ以上の項目が変わったとき)                                                                               | realtime(WebSocket の `settings.changed` に変更後の全設定を付けて配る。秘密の値は伏せる)、monitor(`upstream.*` が変わったら上流の確認をすぐにやり直す)、host(`system.volume` なら本体の音量を変える、`update.*` ならリリースを確かめ直す、`system.reboot*` なら定時再起動の時刻を決め直す)、upstream(`upstream.*` か `status.upstreamValues` が変わったら、取り込み直し・Socket.IO のつなぎ直し・送信キューの流し直し)、vision(取得元の URL が変わり、今が `error` ならすぐ取り直す)、tts(`tts.cacheEntries` が変わったら覚えている音声をすぐ減らす)、lines(`lines.*`・`tts.*` なら作るものを選び直す、`topics.*` なら天気とニュースを取り直す) |
| `monitor.sampled`   | `sample: MonitorSample`      | monitor(状態を取るたび)                                                                                                         | realtime(WebSocket の `monitor.sample`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `members.changed`   | なし                         | members(追加・名前の変更・削除・まとめ)、face(顔の登録)、attendance(状態が変わったとき)、upstream(取り込み・通知で変わったとき) | realtime(メンバー一覧を読み直して WebSocket の `members.changed`)、lines(人数を読み直し、増えた人の分を作り始める)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `faces.changed`     | なし                         | face(顔の登録)、members(顔のあった人の削除・まとめ)、upstream(上流の顔が変わったとき)                                           | realtime(WebSocket の `faces.changed`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `upstream.enqueued` | なし                         | attendance・face(上流への送信ジョブを積んだとき)                                                                                | upstream(送信キューをすぐに流す)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `upstream.status`   | `status: UpstreamStatus`     | upstream(取り込み・接続・送信キューの様子が変わるたび)                                                                          | realtime(WebSocket の `upstream.status`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `vision.models`     | `status: VisionModelsStatus` | vision の顔のモデル(状態が変わるたび)                                                                                           | realtime(WebSocket の `vision.models`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `vision.handModels` | `status: VisionModelsStatus` | vision の手のモデル(状態が変わるたび)                                                                                           | realtime(WebSocket の `vision.handModels`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `host.status`       | `status: HostStatus`         | host(acs-host とのつながり・リリースの確認・更新の進み具合・音量・再起動の予定が変わるたび)                                     | realtime(WebSocket の `host.status`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `lines.status`      | `status: LinesStatus`        | lines(LLM の様子・作り置きの数・いまの様子が変わるたび)                                                                         | realtime(WebSocket の `lines.status`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

```mermaid
flowchart LR
  settings -- "settings.changed" --> bus((イベントバス))
  members -- "members.changed<br/>faces.changed" --> bus
  face -- "faces.changed<br/>members.changed<br/>upstream.enqueued" --> bus
  attendance -- "members.changed<br/>upstream.enqueued" --> bus
  upstream -- "members.changed<br/>faces.changed<br/>upstream.status" --> bus
  bus -- "settings.changed<br/>upstream.enqueued" --> upstream
  monitor -- "monitor.sampled" --> bus
  vision -- "vision.models<br/>vision.handModels" --> bus
  host -- "host.status" --> bus
  lines -- "lines.status" --> bus
  bus -- "すべて" --> realtime
  bus -- "settings.changed" --> monitor
  bus -- "settings.changed" --> vision
  bus -- "settings.changed" --> tts
  bus -- "settings.changed<br/>members.changed" --> lines
  bus -- "settings.changed" --> host
  host -- "依頼のファイル" --> agent["acs-host<br/>(本番機)"]
  realtime -- "WebSocket" --> kiosk["キオスク"]
```

vision と monitor は自分の状態を出すときに `void bus.emit(...)` とし、ハンドラーの終わりを待たない。host は `await` する(HTTP の応答より先に WebSocket で状態が届く)。

## 環境変数

`apps/server/src/lib/env.ts` が zod で検証する。ここにあるのは起動に必要な値だけで、それ以外はすべて設定画面から変える(→ [設定](../settings/settings.md))。

| 名前             | 既定値                   | 内容                                                                                                                                                                                                                                                                                                                |
| ---------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`           | `127.0.0.1`              | 待ち受けるアドレス。既定では同じマシン(コンテナ)の中からしか届かない。本番の compose は app をホストのネットワークで動かすので、既定の `127.0.0.1` のままにする。ブリッジのネットワークで `ports` から公開するときだけ `0.0.0.0` にし、公開先を `127.0.0.1` に絞る(→ [本番機の導入と運用](../system/production.md)) |
| `PORT`           | `3000`                   | 待ち受けるポート(1〜65535 の整数)                                                                                                                                                                                                                                                                                   |
| `DATABASE_URL`   | なし(必須)               | PostgreSQL の接続文字列。Prisma の CLI も `apps/server/prisma.config.ts` からこれを読む                                                                                                                                                                                                                             |
| `APP_VERSION`    | `dev`                    | `GET /api/health` と `GET /api/about` が返すバージョン。`dev` のままならルートの `package.json` の `version`(リリースのイメージで入れる)                                                                                                                                                                            |
| `MODELS_DIR`     | `data/models`            | 顔と手のモデルを置くディレクトリ。相対パスはサーバーを起動したディレクトリから数える(`bun run dev` なら `apps/server/data/models`)。本番では volume を bind する予定                                                                                                                                                |
| `VOICEVOX_URL`   | `http://localhost:50021` | VOICEVOX Engine の URL(URL として検証する)                                                                                                                                                                                                                                                                          |
| `LLM_URL`        | `http://localhost:8080`  | セリフを作る LLM(llama.cpp の llama-server)の URL。本番の compose では `http://127.0.0.1:8080`(→ [セリフの作り置き](../audio/lines.md))                                                                                                                                                                             |
| `REDIS_URL`      | なし                     | 作り置きのセリフと音声を置く Redis(例: `redis://127.0.0.1:6379`)。空の文字列は指定なしと同じ。指定しないと app のメモリに置く(再起動で消えて作り直す)                                                                                                                                                               |
| `KIOSK_DIST_DIR` | なし                     | ビルドしたキオスクの画面(`apps/kiosk/dist`)の場所。指定すると app が画面も配信する(本番用。→ [HTTP API と WebSocket](../api/http-api.md) の「本番」)。空の文字列は指定なしと同じ。開発中は Vite が配信するので指定しない                                                                                            |
| `HOST_AGENT_DIR` | なし                     | 本番機の acs-host とやり取りするフォルダ(`requests/` に依頼を置き、`state/` から返事を読む)。本番の compose では `/host`。空の文字列は指定なしと同じ。指定しないと本体の操作(更新・再起動・電源オフ・音量・ログ)はできず、リリースも定期的には確かめない(→ [本体の操作](../system/host-agent.md))                   |

devcontainer(`.devcontainer/compose.yaml`)では、`DATABASE_URL=postgresql://acs:acs@postgres:5432/acs`、`VOICEVOX_URL=http://voicevox:50021`、`MODELS_DIR=/access-control-system/.devcontainer/data/models` を workspace コンテナに渡している。`REDIS_URL=redis://redis:6379` と `LLM_URL=http://llm:8080` も渡している(→ [データベース](database.md) の Redis の節)。`HOST`・`KIOSK_DIST_DIR`・`HOST_AGENT_DIR` は渡さないので、サーバーは `127.0.0.1:3000` で待ち受け、画面は Vite が配信する。Vite の中継と VS Code のポートの転送は、どちらもコンテナの中から `localhost:3000` につなぐので、これで届く。

## DB への接続(`lib/db.ts`)

`createDb(databaseUrl)` は、Prisma 7 のクライアント(`apps/server/src/generated/prisma/client` から import)を、PostgreSQL のドライバーアダプター `@prisma/adapter-pg`(`PrismaPg`)で作る。型 `Db` は `PrismaClient` そのもので、各モジュールの `repository.ts` だけが使う。クライアントは `prisma generate`(`bun install` の postinstall でも走る)で作る。テーブルとマイグレーションは [データベース](database.md) にある。

`lib/zip.ts` は、zip の中央ディレクトリだけを読み、必要なファイルだけを `DecompressionStream("deflate-raw")` で流しながら展開する小さな実装である。モデルのアーカイブ(約 289 MB)をメモリに載せないために作った。無圧縮と deflate だけに対応し、ZIP64 と暗号化には対応しない。

## 各モジュール

### settings(設定)

| 項目                 | 内容                                                                      |
| -------------------- | ------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/settings/`                                       |
| 依存                 | `db`、`bus`                                                               |
| 公開インターフェース | `SettingsService`(`current()`、`snapshot()`、`patch()`、`revisions()`)    |
| ルート               | `GET /api/settings`、`PATCH /api/settings`、`GET /api/settings/revisions` |

- 設定のスキーマ(`packages/contracts/src/settings/sections.ts`)と DB の上書き値から、今有効な設定を組み立ててメモリに持つ。起動時と、保存のたびに DB から読み直す(`reload`)。
- `current()` はメモリの値をそのまま返す。ほかのモジュールは値が必要になるたびに `settings.current()` を呼ぶので、設定を変えれば再起動せずに次の処理から反映される。
- `patch()` は値を項目ごとに検証し、1 つでも不正なら何も保存しない。初期値と同じ値は保存せず行を消す。変わった項目だけを 1 トランザクションで保存し、履歴を残し、`settings.changed` を出す。
- 保存されていた値が今のスキーマに合わない(項目がなくなった、範囲が変わったなど)ときは、その値を無視して初期値を使い、`console.warn` に出す。起動できなくなるのを防ぐためである。
- `current()` と `snapshot()` は、秘密の値(スキーマの `.meta()` に `secret: true` を付けた項目。今は `upstream.apiToken`)の扱いが違う。`current()` は本当の値を返し、サーバーのモジュール(monitor の上流 API の確認など)はこれを使う。`snapshot()` はキオスクへ送る形で、秘密の値を `SECRET_MASK`(`********`)に伏せる(空ならそのまま空。`@acs/contracts` の `maskSecrets`)。`GET /api/settings`、`PATCH` の応答、realtime が配る `settings.changed` はどれも `snapshot()` を使う。
- `patch()` で秘密の値の項目に `SECRET_MASK` がそのまま届いたら、その項目は変えない(保存してある値を残す)。新しい文字列なら入れ替え、`""` なら消す(初期値なので行を消す)。
- `revisions()` は履歴を新しい順に返す。秘密の値の項目は `********` に伏せる。
- 保存の詳細は [データベース](database.md) の「設定の保存の仕方」、項目の一覧は [設定](../settings/settings.md) にある。

### members(メンバー)

| 項目                 | 内容                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/members/`                                                                                          |
| 依存                 | `db`、`settings`、`bus`                                                                                                     |
| 公開インターフェース | `MembersService`(`list()`、`create(name)`、`rename(id, name)`、`remove(id)`、`merge(id, into)`)                             |
| ルート               | `GET /api/members`、`POST /api/members`、`PATCH /api/members/:id`、`DELETE /api/members/:id`、`POST /api/members/:id/merge` |

- メンバーの一覧(追加した順)・追加・名前の変更・削除。DB の行(`MemberRecord`、顔の数つき)を API の形 `MemberView` に直して返す(`toMemberView`)。
- 追加した人の最初の状態は、設定 `registration.initialStatus`(追加した人の最初の状態、既定 `left`)。名前は前後の空白を除く。
- メンバーは、上流 API から取り込んだ人(`upstreamId` と、あれば `iconUrl` が入る)と、キオスクの顔の登録の画面で追加した人(この端末だけのメンバー。`upstreamId` が `null`)がいる。取り込みは upstream モジュールが行う(→ [上流 API との連携](upstream.md))。
- 変更のたびに `members.changed` を出す。削除した人に顔があれば `faces.changed` も出す。削除すると、顔ベクトルと在室状態の履歴も DB の `ON DELETE CASCADE` で消える。
- 名前の変更と削除は、この端末だけのメンバー(`upstreamId` が `null`。`isLocalMember`)にしか許さない。上流 API のメンバーなら `UpstreamMemberError`(`types.ts`)を投げ、ルートが 409 にする。上流が正本なので、ここで変えても次の同期で戻ってしまうため。
- `merge(id, into)` は、この端末だけのメンバーを上流のメンバーにまとめる。顔と在室状態の履歴を `into` に移し、`id` を消す(`lib/member-merge.ts`。取り込みで名前が一致したときと同じ処理)。同じ人・上流のメンバーをまとめようとした・まとめる先がこの端末だけのメンバー、のときは `MergeError` を投げ、ルートが 409 にする。いなければ 404。

### face(顔ベクトル)

| 項目                 | 内容                                                                             |
| -------------------- | -------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/face/`                                                  |
| 依存                 | `db`、`settings`、`bus`                                                          |
| 公開インターフェース | `FaceService`(`gallery()`、`register(memberId, input)`、`removeLocal(memberId)`) |
| ルート               | `GET /api/faces`、`PUT /api/faces/:memberId`、`DELETE /api/faces/:memberId`      |

- `gallery()` は全員の顔ベクトルを、メンバーごとにまとめて返す。キオスクはこれを手元に持って照合する。
- `register()` は、受け取ったベクトルを長さ 1 にそろえ(`normalize`。照合はコサイン類似度なので、内積だけで済むようにする)、`source: "local"` で保存する。既定(`replace: true`)ではその人のキオスクで登録した顔をすべて入れ替える(上流から届いた顔は残す)。その人がいるかの確認・削除・追加・数え直しは 1 トランザクションで行う。すべて 0(長さ `MIN_FACE_VECTOR_NORM` 以下)のベクトルは `faceVectorSchema` が断るので、ルートが 400 を返し、`normalize` までは来ない。
- 保存したら `faces.changed` と `members.changed`(顔の数が変わるため)を出す。
- `removeLocal()` は、その人の顔のうちキオスクで登録したもの(`source: "local"`)だけを消し、消した数を返す。1 つでも消したら `faces.changed` と `members.changed` を出す。メンバーの操作の画面の「顔のデータを消す」で使う。
- 上流とひも付いた人の顔を保存したら、同じトランザクションで上流への送信ジョブ(`face`)を積み、`upstream.enqueued` を出す。積むのは、設定 `upstream.enabled` と `upstream.sendFaces` がオンで、`upstream.faceEndpoint` が空でないときだけ(→ [上流 API との連携](upstream.md))。

### attendance(在室状態)

| 項目                 | 内容                                            |
| -------------------- | ----------------------------------------------- |
| 場所                 | `apps/server/src/modules/attendance/`           |
| 依存                 | `db`、`settings`、`bus`                         |
| 公開インターフェース | `AttendanceService`(`change(memberId, change)`) |
| ルート               | `POST /api/attendance/:memberId`                |

- 在室状態を変える。今の状態を読み、違っていればメンバーの `status` と `statusSince` を更新し、`AttendanceEvent` に履歴(前の状態・新しい状態・`trigger`・時刻)を残す。ここまでを 1 トランザクションで行う。
- 同じ状態なら何もせず、`changed: false` として今の値を返す。`members.changed` は状態が変わったときだけ出す。
- 上流とひも付いた人の状態が変わったら、同じトランザクションで上流への送信ジョブ(`attendance`)を積み、`upstream.enqueued` を出す。積むのは、設定 `upstream.enabled` がオンで、`upstream.attendanceEndpoint` が空でないときだけ(→ [上流 API との連携](upstream.md))。

### upstream(上流 API)

| 項目                 | 内容                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/upstream/`                                                            |
| 依存                 | `db`、`settings`、`bus`(テストでは HTTP クライアント・Socket.IO・repository・時計を差し替える) |
| 公開インターフェース | `UpstreamService`(`status()`、`syncNow()`、`retryFailed()`、`start()`、`stop()`)               |
| ルート               | `GET /api/upstream`、`POST /api/upstream/sync`、`POST /api/upstream/retry`                     |

- メンバー一覧の全件同期、送信キュー(`upstream_jobs`)の送信、Socket.IO の通知の受け取りを行う。仕様は [上流 API との連携](upstream.md) にまとめている。
- 取り込みと送信キューは、それぞれ `lib/runner.ts` の `createRunner` で動かす。同時に 2 本走らず、走っている途中に頼まれたら終わったあとにもう 1 回だけ走る。
- 様子(`UpstreamStatus`)が変わるたびに `upstream.status` を出す。

### tts(読み上げ)

| 項目                 | 内容                                                                               |
| -------------------- | ---------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/tts/`                                                     |
| 依存                 | `settings`、`bus`、`baseUrl`(env の `VOICEVOX_URL`)、`fetch`(テストで差し替え)     |
| 公開インターフェース | `TtsService`(`speakers()`、`synthesize(text, voice?)`)、例外 `TtsUnavailableError` |
| ルート               | `GET /api/tts/speakers`、`POST /api/tts/speak`                                     |

- VOICEVOX Engine への中継。`speakers()` は `/speakers` から話す声だけを選んで一覧にする。`synthesize()` は `/audio_query` で読み方を作り、設定の速さ・音量・高さ・抑揚を当てはめてから `/synthesis` で WAV にする。
- 作った音声は、声と文の組をキーにしてメモリに覚える(上限は設定 `tts.cacheEntries`「覚えておく音声の数」)。サーバーを再起動すると消える。DB は使わない。上限を下げたら `settings.changed` を受けてその場で古いものから捨てる。0 にしたら、覚えていた音声も使わない。
- 待つ時間(設定 `tts.timeoutSeconds`「音声ができるのを待つ時間」)は 1 回の要求全体の締め切りで、`/audio_query` と `/synthesis` で同じ `AbortSignal` を使う(合わせてこの時間を超えない)。
- VOICEVOX に届かない・時間切れ・エラーの応答は `TtsUnavailableError` にし、ルートが 503 にする。
- `synthesize(text, voice, { cache: false })` は覚えておかない(lines モジュールの作り置きの音声に使う)。
- 詳しくは [効果音と読み上げ](../audio/sound-and-speech.md) にある。

### lines(セリフの作り置き)

| 項目                 | 内容                                                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/lines/`                                                                                                                                                 |
| 依存                 | `settings`、`bus`、`members`、`tts`、`llmUrl`(env の `LLM_URL`)、`redisUrl`(env の `REDIS_URL`)。テストでは `llm`・`store`・`topics`・`now` を差し替える                         |
| 公開インターフェース | `LinesService`(`status()`、`speak()`、`click()`、`activity()`、`try()`、`topics`)、例外 `LinesError`                                                                             |
| ルート               | `GET /api/lines`、`POST /api/lines/speak`、`POST /api/lines/click`、`POST /api/lines/activity`、`POST /api/lines/try`、`GET /api/lines/topics`、`POST /api/lines/topics/refresh` |

- 人がいない間に、全員分 × 状態ごとのセリフと、キャラクタを押したときのひとことを LLM で作り、VOICEVOX の音声と一緒に Redis(なければメモリ)に置く。使ったら作り直す。
- 作るのは `createRunner` で 1 本ずつ。人がいる知らせ(`activity()`)が来たら、作りかけの LLM への要求を `AbortController` で切る。
- 天気とニュース(`topics.ts`)は、セリフを作る設定がオンの間だけ取りに行く。
- 詳しくは [セリフの作り置き](../audio/lines.md) にある。

### vision(顔と手のモデル)

| 項目                 | 内容                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/vision/`(顔: `service.ts`、手: `hands.ts`)                                     |
| 依存                 | `settings`、`bus`、`dir`(env の `MODELS_DIR`)、`fetch` と `now`(テストで差し替え)                       |
| 公開インターフェース | `VisionModelsService`(`status()`、`open(name)`、`ensure()`、`start()`、`stop()`)。顔と手で 1 つずつ作る |
| ルート               | `GET /api/vision/models`、`GET /api/vision/hand-models`、`GET /api/vision/models/:name`                 |

推論はブラウザで行うので、サーバーの役目はモデルのファイルを用意してキオスクに配ることだけである(→ [ブラウザ内推論](../vision/inference.md))。顔のモデル(InsightFace の buffalo_l)は非商用ライセンスなのでイメージに含めず、初回の起動時に取得元から取ってくる。

```mermaid
stateDiagram-v2
  [*] --> checking: start()
  checking --> ready: MODELS_DIR に 3 つともそろっている
  checking --> downloading: そろっていない。取得元から zip を取る
  checking --> error: 取得元が空
  downloading --> extracting: 取り終えた
  downloading --> error: 接続できない / HTTP エラー / 途中で切れた
  extracting --> ready: 3 つを展開できた
  extracting --> error: zip に入っていない / 大きさが合わない
  error --> checking: 再試行の時刻になった / 取得元の URL を直した
```

- **顔のモデル**(`createVisionModelsService`): `det_10g.onnx`、`2d106det.onnx`、`w600k_r50.onnx` の 3 つ(`FACE_MODEL_FILES`)。大きさ 0 より大きいファイルが 3 つともあれば `ready`。なければ設定 `vision.modelArchiveUrl`(モデルの取得元、既定は InsightFace の `buffalo_l.zip`)を `MODELS_DIR/.download.zip` に取り、3 つだけを `<名前>.part` に展開して大きさを確かめてから名前を変える。取得中は約 0.5 秒ごとに受け取った量を `vision.models` で知らせる。zip は成功しても失敗しても消す。
- **手のモデル**(`createHandModelsService`): `palm_detection_mediapipe_2023feb.onnx` と `handpose_estimation_mediapipe_2023feb.onnx`(`HAND_MODEL_FILES`)。zip ではなくファイルごとに、設定 `vision.palmModelUrl`(手のひら検出のモデルの取得元)と `vision.handposeModelUrl`(指の位置のモデルの取得元)から取る。`extracting` はなく、取得中の進み具合は最初の 0 バイトしか知らせない。顔とは別に持つので、手のモデルが取れなくても顔認識は動く。
- **失敗したとき**: 理由と再試行の時刻(`retryAt`)を `error` として知らせ、設定 `vision.downloadRetrySeconds`(取得に失敗したときの再試行の間隔、既定 300 秒)後にやり直す。`error` の間に取得元の URL を設定で直すと、待たずにすぐやり直す。
- **配信**: `open(name)` は、名前が決まった 5 つのどれかで、その種類のモデルが `ready` のときだけファイルを開く(それ以外は `null`。パスを組み立てて任意のファイルを読ませないため)。ルートは顔、次に手の順に `open` を試し、ETag を付けて流す。
- **モデルを入れ替えるとき**: ファイルがそろっていれば取得元は見ないので、URL を変えただけでは取り直さない。`MODELS_DIR` の該当ファイルを消してからサーバーを再起動する。

### monitor(システムの状態)

| 項目                 | 内容                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/monitor/`(`service.ts`、読み取り先 `sources.ts`、計算 `compute.ts`)                                          |
| 依存                 | `settings`、`bus`、`sources`(既定は `linuxSources`)、`fetch` と `now`(テストで差し替え)                                               |
| 公開インターフェース | `MonitorService`(`latest()`、`sampleNow()`、`checkUpstreamNow()`、`start()`、`stop()`)。`types.ts` はなく `service.ts` に定義している |
| ルート               | `GET /api/monitor`                                                                                                                    |

キオスク本体の CPU・メモリ・温度・ネットワークを一定間隔で取り、`monitor.sampled` で流す。追加のパッケージや外部コマンドは使わず、`node:os` と `/proc`・`/sys` を直接読む。

| 値                                   | 読む先                                                                                                                                                |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU 使用率                           | `/proc/stat` の先頭行の前回との差(idle + iowait を空きとして数える)。`/proc` がなければ `os.cpus()`                                                   |
| CPU の型番・コア数・ロードアベレージ | `os.cpus()`、`os.loadavg()`                                                                                                                           |
| 温度                                 | `/sys/class/hwmon` の `coretemp` / `k10temp` / `zenpower` の `temp1_input`。なければ `/sys/class/thermal/thermal_zone*` の最高値。取れなければ `null` |
| メモリ                               | `/proc/meminfo` の `MemTotal` と `MemAvailable`(なければ `MemFree`)。読めなければ `os.totalmem()` / `os.freemem()`                                    |
| IP・MAC                              | `os.networkInterfaces()`                                                                                                                              |
| リンクの状態・速度                   | `/sys/class/net/<名前>/operstate`、`speed`                                                                                                            |
| 送受信量                             | `/proc/net/dev` の前回との差を秒で割る(カウンターが戻ったときは `null`)                                                                               |
| 既定のゲートウェイ                   | `/proc/net/route`                                                                                                                                     |
| 上流 API に届くか                    | 設定 `upstream.membersEndpoint`(メンバー一覧の URL)に `HEAD` を送る                                                                                   |

- 状態を取る間隔は設定 `monitor.intervalSeconds`(取得の間隔、既定 3 秒)。毎回設定から読むので、変えれば次の回から反映される。
- 名前が設定 `monitor.hiddenInterfaces`(表示しないネットワーク、既定 `lo, docker, br-, veth, virbr`)のどれかで始まるインターフェースは出さない。
- 上流 API の確認は別の間隔(設定 `monitor.upstreamCheckSeconds`「上流 API に届くかを確かめる間隔」、既定 30 秒)で行う。URL が空なら `unconfigured`。`Authorization` に設定 `upstream.apiToken`(API トークン)を入れ、設定 `upstream.requestTimeoutMs`(タイムアウト、既定 10000 ミリ秒)で打ち切る。どの HTTP ステータスでも応答があれば `reachable`(応答までの時間と状態コードつき)、例外なら `unreachable`。結果は次に状態を取ったときの `network.upstream` に入る。`upstream.*` の設定を変えると、間隔を待たずにすぐ確かめ直す。
- 2 つの間隔は `createLoop` で回す。終わってから次を予約し、タイマーはいつも 1 つだけにする。確かめている途中で設定を続けて変えても、途中の回は次を予約しない(ループが増えない)。古い接続先の結果があとから届いても、新しい結果を上書きしない。
- コンテナの中で動かすと、`/proc/stat` と `/proc/meminfo` はホスト全体の値になるが、ネットワークはコンテナ自身のもの(ブリッジの IP)が見える。そのため本番では app を `network_mode: host` で動かしている(→ [本番機の導入と運用](../system/production.md))。
- 画面での見せ方は [キオスクの運用](../system/kiosk-operations.md) にある。

### host(キオスク本体の操作)

| 項目                 | 内容                                                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 場所                 | `apps/server/src/modules/host/`(`agent.ts`、`releases.ts`、`schedule.ts`、`service.ts`、`routes.ts`、`types.ts`)                                                     |
| 依存                 | `settings`、`bus`、`version`(今のバージョン)、`agent`(`HOST_AGENT_DIR` があれば `createFileAgent`、なければ `unconfiguredAgent`)、`fetch` と `now`(テストで差し替え) |
| 公開インターフェース | `HostService`(`status()`、`refresh()`、`checkReleases()`、`startUpdate()`、`power(action)`、`logs(source)`、`start()`、`stop()`)                                     |
| ルート               | `GET /api/host`、`POST /api/host/check`・`/update`・`/reboot`・`/poweroff`、`GET /api/host/logs/:source`                                                             |

キオスク本体の更新・再起動・電源オフ・音量・ログを扱う。本体には触らず、本番機の acs-host に、共有のフォルダに名前だけのファイルを置いて頼む。仕組みと依頼の形は [本体の操作(acs-host)](../system/host-agent.md) にある。

- `agent.ts` の `createFileAgent(dir)` は、`requests/<id>.<操作>[.<引数>]` を `wx` で作り、`state/results/<id>.json` を 200 ミリ秒ごとに見て返事を待つ。設定 `system.hostTimeoutSeconds`(初期値 20 秒)を過ぎたら依頼のファイルを消し、`HostAgentError("timeout")` を投げる。引数は送る前にも検査する。
- `refresh()` は acs-host に `ping` を頼み、つながり(`agent`)と音量を読み、`update.json` を読み直す。本体の音量が設定 `system.volume` と違えば合わせる。同時に呼ばれても 1 回にまとめる。`GET /api/host` は今の状態をすぐ返し、`refresh()` は後ろで行う(結果は `host.status` で届く)。
- リリースの確認(`releases.ts`)は `createRunner` で、設定 `update.checkHours` ごとに行う。`HOST_AGENT_DIR` がないときは定期的には確かめず、`POST /api/host/check` のときだけ確かめる。
- `startUpdate()` は、`canUpdate`(つながっている・新しいリリースがある・更新していない・電源を頼んでいない)でなければ 409 で断る。始めたら、acs-host が `update.json` を書く前でも「始めた」と分かる状態を出し、1 秒ごとに `update.json` を読んで、終わるまで `host.status` を出す。
- `power()` は更新している間は 409 で断る。頼んだら `power` を `reboot` / `poweroff` にし、そのあとは更新も断る。
- `logs(source)` は `logs.<出どころ>.<system.logLines>` を頼んでから `state/logs/<出どころ>.log` を読む。`update` だけは頼まずに `state/update.log` を読む。
- 定時の再起動は、設定 `system.rebootEnabled` と `system.rebootTime` から次の時刻を決め(`schedule.ts` の `nextDailyAt`)、30 秒ごとに過ぎたかを確かめて `reboot` を頼む。更新している間は見送る。
- acs-host の断り(`busy`・`invalid`・`no-audio`・`failed`)と、届かない・返事がないことは、`HostActionError`(400・404・409・500・503・504)にして、ルートが `{ error }` と状態コードで返す。

### realtime(WebSocket の配信)

| 項目   | 内容                                                                         |
| ------ | ---------------------------------------------------------------------------- |
| 場所   | `apps/server/src/modules/realtime/`(`hub.ts`、`index.ts`、`routes.ts`)       |
| 依存   | `bus`、`settings`(スナップショットを付けるため)、`members`(一覧を付けるため) |
| 公開   | `RealtimeHub`(`add`、`remove`、`broadcast`)                                  |
| ルート | `GET /api/events`(WebSocket)                                                 |

- `createRealtimeModule` がイベントバスの 9 つのイベント(`upstream.enqueued` 以外)を購読し、`ServerEvent` に直して `hub.broadcast` で全接続に送る。`settings.changed` には `settings.snapshot()`(秘密の値は伏せたもの)を、`members.changed` には `members.list()` で読み直した一覧を付ける。
- `RealtimeHub` は接続中の WebSocket を `Set` で持つ。送信に失敗した接続は外す。
- ルートは `hono/bun` の `upgradeWebSocket` で接続を受け、開いたら `add`、閉じた・エラーなら `remove` する。クライアントからのメッセージは読まない。
- メッセージの形は [HTTP API と WebSocket](../api/http-api.md) にある。

## 未実装のモジュール

設計にはあるが、まだコードがないモジュール。計画の詳細は [設計方針](../overview/design-plan.md) にある。

| モジュール | 予定している役割                                                 |
| ---------- | ---------------------------------------------------------------- |
| `logs`     | イベントログを Postgres に保存し、設定画面から見られるようにする |

ディスプレイの電源を切る操作(Sway IPC の `output * power off`)は作っていない。画面の消灯はブラウザの中だけで行っている(→ [設計方針](../overview/design-plan.md))。

## テストの方針

- テストは `bun test`(`bun:test`)で書き、テストするファイルの隣に `*.test.ts` として置く。リポジトリのルートで `bun test` を実行すると全部が走る。DB・ネットワーク・VOICEVOX がなくても通るようにしている。
- **service をテストする。** DB を使う部分は repository のインターフェースをメモリで実装したフェイクに差し替える。例: `apps/server/src/modules/settings/service.test.ts` の `memoryRepository`、`apps/server/src/modules/members/members.test.ts` の `memoryDb`(members・face・attendance の 3 つの repository をまとめてメモリで持ち、3 つのモジュールを一緒に確かめる)。
- **設定はフェイクを渡す。** `settings.current()` が `DEFAULT_SETTINGS`(または一部を変えたもの)を返すだけのオブジェクトを作る(各テストの `fakeSettings`)。
- **外とのやり取りは引数で差し替える。** `fetch` は VOICEVOX や取得元のふりをする関数(`tts/service.test.ts` の `fakeVoicevox` は呼ばれたパスと body を記録する)、`now` は自分で進める時計、monitor の `sources` は値を返すだけのオブジェクト(`fakeSources`)にする。vision は `mkdtemp` で作った一時ディレクトリを `dir` にし、`progressIntervalMs: 0` にして進み具合のイベントを毎回出させる。
- **純粋な関数は切り出して直接テストする。** `/proc` の読み解きと使用率の計算(`monitor/compute.ts`)、zip の読み取り(`lib/zip.ts`)。
- `apps/server/src/testing/` にはテストだけで使う道具を置く。今は `build-zip.ts`(無圧縮と deflate のファイルを含む zip をメモリで組み立てる)だけで、本番のコードからは import しない。
- イベントは、テストの中でイベントバスを購読して配列に記録し、出た順番を確かめる。
- HTTP のルートを通したテストは、`app.request()` で直接呼ぶ(`face/routes.test.ts`、`lib/kiosk-static.test.ts`)。Prisma を使う repository のテストはない。
- 上流 API には実際につながない。upstream のテストは、偽の HTTP クライアント・Socket.IO・メモリの repository で確かめる。

| テスト                                              | 確かめていること                                                                                                                                                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/modules/settings/service.test.ts`  | 保存とイベント、不正な値が 1 つでもあれば保存しない、初期値と同じなら行を消す、reset、壊れた保存値でも起動する、履歴とキオスクへ送る値でトークンを伏せる、伏せた値が戻ってきたら保存値を残す                     |
| `apps/server/src/modules/members/members.test.ts`   | 追加時の初期状態、顔の正規化と入れ替え(上流の顔は残す)、いない人への登録、長さ 0 のベクトル、削除で顔も消える、状態の履歴、上流への送信ジョブを積む条件、まとめ                                                  |
| `apps/server/src/modules/upstream/upstream.test.ts` | 一覧の読み取り、取り込みの計画(足す・直す・ひも付け・まとめ・消す・送信待ち・顔の入れ替え)、送信キュー(本文と URL・間引き・送り直し・断られたら止める)、通知、Socket.IO の設定                                   |
| `apps/server/src/lib/runner.test.ts`                | 同時に 1 本だけ走る、途中の頼みを 1 回にまとめる、次の予約、止めたあと                                                                                                                                           |
| `apps/server/src/modules/tts/service.test.ts`       | 話す声だけを返す、設定の値の当てはめ、キャッシュと古いものからの破棄、上限を下げたらすぐ減らす・0 なら使わない、待つ時間は 2 つの呼び出しを合わせて 1 回分、VOICEVOX に届かないときの例外                        |
| `apps/server/src/modules/face/routes.test.ts`       | すべて 0 のベクトルは 400 で断り、保存しない                                                                                                                                                                     |
| `apps/server/src/modules/vision/service.test.ts`    | 取得と 3 つの展開、そろっていれば取得しない、失敗の理由と再試行の時刻、zip にないとき、取得元が空のとき                                                                                                          |
| `apps/server/src/modules/monitor/monitor.test.ts`   | `/proc` の読み解き、2 回目の取得での使用率と通信速度、隠すインターフェース、上流 API への `HEAD`、設定を続けて変えてもループが 1 本、古い結果で上書きしない                                                      |
| `apps/server/src/modules/host/host.test.ts`         | 依頼のファイルと返事、返事がないとき、引数の検査、リリースの選び方と比べ方、更新を押せる条件と進み具合、電源と更新の断り合い、ログ、音量の合わせ直し、定時再起動、本物の acs-host を偽のコマンドで動かしての往復 |
| `prod/host/acs-host.test.ts`                        | acs-host(bash)を偽の docker・curl・systemctl などで動かす: 名前の検査、音量、ログ、電源、更新の成功・取得の失敗・応答しないときの戻し                                                                            |
| `apps/server/src/lib/zip.test.ts`                   | 無圧縮と deflate の取り出し、zip でないときのエラー                                                                                                                                                              |
| `apps/server/src/lib/env.test.ts`                   | `HOST` の既定(`127.0.0.1`)、`KIOSK_DIST_DIR` の指定と空の扱い、不正な値で止まる                                                                                                                                  |
| `apps/server/src/lib/kiosk-static.test.ts`          | 画面のパスで `index.html`、ビルドしたファイルの配信、API が先に答える、dist の外は 404、どの応答にも COOP/COEP                                                                                                   |

型チェックは `bun run typecheck`、lint と整形は Biome(`bun run lint` / `bun run format`)で行う(→ [開発環境とコマンド](../system/development.md))。

## 関連文書

- [HTTP API と WebSocket](../api/http-api.md)
- [データベース](database.md)
- [設定](../settings/settings.md)
- [効果音と読み上げ](../audio/sound-and-speech.md)
- [ブラウザ内推論](../vision/inference.md)
- [全体像](../overview/architecture.md)
- [上流 API との連携](upstream.md)
- [設計方針](../overview/design-plan.md)
