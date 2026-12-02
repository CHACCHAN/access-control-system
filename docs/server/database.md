# データベース

## 概要

サーバーのデータは PostgreSQL に置き、Prisma 7 で読み書きする。

- スキーマは `apps/server/prisma/schema.prisma`、マイグレーションは `apps/server/prisma/migrations/`、Prisma CLI の設定は `apps/server/prisma.config.ts`。
- テーブルは `settings`、`setting_revisions`、`members`、`face_descriptors`、`attendance_events`、`upstream_jobs` の 6 つ。
- 設定は初期値から変更した項目だけを保存し、変更のたびに履歴を残す。初期値はコード(`packages/contracts/src/settings/sections.ts`)が持つ。
- 在室状態を変えるたびに、変更の履歴を `attendance_events` に残す。
- 顔は画像ではなく、512 次元の顔ベクトル(長さ 1 にそろえたもの)だけを保存する。
- Redis には、作り置きのセリフと音声だけを置く(消えても作り直すだけなので、退避しない)。
- 上流 API のメンバーは `members` にミラーし、上流への送信は `upstream_jobs`(送信キュー)に積んでから送る(→ [上流 API との連携](upstream.md))。ログのテーブルは未実装である(→ [設計方針](../overview/design-plan.md))。

開発環境(`.devcontainer/compose.yaml`)の PostgreSQL は `postgres:18.7` イメージで、データは `.devcontainer/data/postgres` に bind している(git の対象外)。接続先はサーバーの環境変数 `DATABASE_URL`(→ [サーバーのモジュール](modules.md) の環境変数の節)。

## Prisma の構成

| 場所                                      | 内容                                                                                                                                                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/prisma/schema.prisma`        | モデルの定義。`generator client` は Prisma 7 の `prisma-client` で、出力先は `apps/server/src/generated/prisma`(git の対象外)。`datasource db` には `provider = "postgresql"` だけを書き、URL は書かない |
| `apps/server/prisma.config.ts`            | Prisma CLI の設定。スキーマの場所、マイグレーションの場所、接続先(`env("DATABASE_URL")`)                                                                                                                 |
| `apps/server/src/lib/db.ts`               | 実行時のクライアント。`PrismaClient` を PostgreSQL のドライバーアダプター `@prisma/adapter-pg`(`PrismaPg`)で作る                                                                                         |
| `apps/server/src/modules/*/repository.ts` | DB を読み書きする唯一の場所。複数の書き込みはここでトランザクション(`db.$transaction`)にまとめる                                                                                                         |

- テーブル名は `@@map` で複数形のスネークケースにしている(`Member` → `members`)。列名は Prisma の項目名のまま(`statusSince` など大文字を含む)なので、SQL を手で書くときは `"statusSince"` のように二重引用符で囲む。
- 日時の列は `TIMESTAMP(3)`(タイムゾーンなし、ミリ秒まで)。Prisma は UTC で書き込む。
- `updatedAt` に付けた `@updatedAt` と、`Member.id` の `@default(uuid())` は Prisma のクライアントが値を入れる。DB の列には既定値がないので、SQL で直接行を足すときは自分で値を入れる。

## テーブル

### `settings`(`Setting`)

設定画面で初期値から変更した項目だけを持つ。

| 列          | 型             | NULL | 既定値          | 内容                                                                                                     |
| ----------- | -------------- | ---- | --------------- | -------------------------------------------------------------------------------------------------------- |
| `key`       | `TEXT`         | 不可 | —               | 主キー。`"<セクション>.<項目>"`(例: `recognition.matchThreshold`)                                        |
| `value`     | `JSONB`        | 不可 | —               | 値。zod で検証したあとの値を JSON のまま入れる。オブジェクトの項目(`tts.phrases` など)はオブジェクト全体 |
| `updatedAt` | `TIMESTAMP(3)` | 不可 | Prisma が入れる | 最後に変えた時刻                                                                                         |

### `setting_revisions`(`SettingRevision`)

設定の変更履歴。1 項目の 1 回の変更が 1 行になる。

| 列          | 型             | NULL | 既定値              | 内容                                      |
| ----------- | -------------- | ---- | ------------------- | ----------------------------------------- |
| `id`        | `SERIAL`       | 不可 | 連番                | 主キー                                    |
| `key`       | `TEXT`         | 不可 | —                   | 変えた項目のキー                          |
| `before`    | `JSONB`        | 可   | —                   | 変える前の値。NULL は「初期値だった」     |
| `after`     | `JSONB`        | 可   | —                   | 変えたあとの値。NULL は「初期値に戻した」 |
| `changedAt` | `TIMESTAMP(3)` | 不可 | `CURRENT_TIMESTAMP` | 変えた時刻                                |

インデックス: `(key, changedAt)`(`setting_revisions_key_changedAt_idx`)。項目ごとの履歴を引くためのもので、今の `GET /api/settings/revisions` は `id` の降順で全件から取る。履歴は消さない(保持期間はない)。

### `members`(`Member`)

キオスクに出すメンバー。上流 API から取り込んだ人(`upstreamId` が入る)と、キオスクの顔の登録の画面で追加した人(この端末だけのメンバー。`upstreamId` が NULL)を持つ。

| 列            | 型                   | NULL | 既定値                | 内容                                                                                         |
| ------------- | -------------------- | ---- | --------------------- | -------------------------------------------------------------------------------------------- |
| `id`          | `UUID`               | 不可 | Prisma が UUID を作る | 主キー                                                                                       |
| `upstreamId`  | `TEXT`               | 可   | —                     | 上流 API のメンバー ID。一意(`members_upstreamId_key`。NULL は何行あってもよい)              |
| `name`        | `TEXT`               | 不可 | —                     | 名前(API で前後の空白を除き、1〜64 文字に制限)                                               |
| `status`      | `"AttendanceStatus"` | 不可 | —                     | 今の在室状態。追加時は設定 `registration.initialStatus`(追加した人の最初の状態、既定 `left`) |
| `statusSince` | `TIMESTAMP(3)`       | 不可 | `CURRENT_TIMESTAMP`   | 今の状態になった時刻                                                                         |
| `iconUrl`     | `TEXT`               | 可   | —                     | 写真の URL。上流から取り込んだ人で、上流が写真を持っていれば入る                             |
| `raw`         | `JSONB`              | 可   | —                     | 上流から受け取った 1 人分の JSON そのもの。この端末だけのメンバーは NULL                     |
| `createdAt`   | `TIMESTAMP(3)`       | 不可 | `CURRENT_TIMESTAMP`   | 追加した時刻。一覧はこの昇順(同時なら `id` の昇順)に並べる                                   |
| `updatedAt`   | `TIMESTAMP(3)`       | 不可 | Prisma が入れる       | 最後に変えた時刻                                                                             |

関係: `faces`(`FaceDescriptor` の一覧)、`attendance`(`AttendanceEvent` の一覧)、`upstreamJobs`(`UpstreamJob` の一覧)。

### `face_descriptors`(`FaceDescriptor`)

照合に使う顔ベクトル。1 人に複数持てる(顔の登録では既定で 5 枚撮る)。

| 列          | 型                   | NULL   | 既定値              | 内容                                                                 |
| ----------- | -------------------- | ------ | ------------------- | -------------------------------------------------------------------- |
| `id`        | `SERIAL`             | 不可   | 連番                | 主キー。`GET /api/faces` はこの順に読む                              |
| `memberId`  | `UUID`               | 不可   | —                   | `members.id` への外部キー                                            |
| `vector`    | `DOUBLE PRECISION[]` | (下記) | —                   | ArcFace(`w600k_r50`)の 512 次元のベクトル。保存前に長さ 1 にそろえる |
| `source`    | `TEXT`               | 不可   | —                   | `local`(キオスクで撮った)/ `upstream`(上流から受け取った。1 人 1 つ) |
| `createdAt` | `TIMESTAMP(3)`       | 不可   | `CURRENT_TIMESTAMP` | 保存した時刻                                                         |

- インデックス: `memberId`(`face_descriptors_memberId_idx`)。
- `vector` は pgvector ではなく、ふつうの浮動小数点の配列である。照合はキオスクのブラウザで行うので、DB で類似度を計算することはない。次元数(512)と値が有限であることは API(`faceVectorSchema`)で確かめ、DB では制約を付けていない(Prisma のリスト型なので、マイグレーションの SQL にも `NOT NULL` がない)。

### `attendance_events`(`AttendanceEvent`)

在室状態の変更履歴(→ 後述の「状態変更の履歴」)。

| 列         | 型                   | NULL | 既定値              | 内容                                                                                                                                        |
| ---------- | -------------------- | ---- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`       | `SERIAL`             | 不可 | 連番                | 主キー                                                                                                                                      |
| `memberId` | `UUID`               | 不可 | —                   | `members.id` への外部キー                                                                                                                   |
| `from`     | `"AttendanceStatus"` | 可   | —                   | 変える前の状態。今のコードは常に入れる                                                                                                      |
| `to`       | `"AttendanceStatus"` | 不可 | —                   | 変えたあとの状態                                                                                                                            |
| `trigger`  | `TEXT`               | 不可 | —                   | 何で変えたか。`tap`(本人確認の画面のボタン)/ `gesture`(手の形)/ `board`(一覧でメンバーを押した)/ `upstream`(上流の取り込みか通知で変わった) |
| `at`       | `TIMESTAMP(3)`       | 不可 | `CURRENT_TIMESTAMP` | 変えた時刻。`members.statusSince` と同じ値を入れる                                                                                          |

インデックス: `(memberId, at)`(`attendance_events_memberId_at_idx`)。

### `upstream_jobs`(`UpstreamJob`)

上流 API への送信キュー(→ [上流 API との連携](upstream.md))。状態の変更と顔の登録を、保存と同じトランザクションで積む。送れたら行を消す。

| 列              | 型             | NULL | 既定値              | 内容                                                                                                                     |
| --------------- | -------------- | ---- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `id`            | `SERIAL`       | 不可 | 連番                | 主キー。この順に送る                                                                                                     |
| `kind`          | `TEXT`         | 不可 | —                   | `attendance`(状態の変更)/ `face`(顔の登録)                                                                               |
| `memberId`      | `UUID`         | 不可 | —                   | `members.id` への外部キー。送るときに、その人の `upstreamId` と名前を読む                                                |
| `payload`       | `JSONB`        | 不可 | —                   | `attendance` は `{ "status": "present" }` のように変えたあとの状態。`face` は `{}`(送るときにその人の顔の平均を計算する) |
| `state`         | `TEXT`         | 不可 | `'pending'`         | `pending`(送るのを待っている)/ `failed`(上流に断られたので止めた)                                                        |
| `attempts`      | `INTEGER`      | 不可 | `0`                 | 送ろうとして失敗した回数。送り直しの待ち時間はこの回数で倍々に延ばす                                                     |
| `nextAttemptAt` | `TIMESTAMP(3)` | 不可 | `CURRENT_TIMESTAMP` | この時刻より前には送らない                                                                                               |
| `lastError`     | `TEXT`         | 可   | —                   | 最後に送れなかった理由                                                                                                   |
| `createdAt`     | `TIMESTAMP(3)` | 不可 | `CURRENT_TIMESTAMP` | 積んだ時刻                                                                                                               |

インデックス: `(state, id)`(`upstream_jobs_state_id_idx`。送るジョブを古い順に読む)、`(memberId, kind, state)`(`upstream_jobs_memberId_kind_state_idx`。送信待ちの人を調べる)。

### 列挙型 `AttendanceStatus`

`present`(在室)/ `away`(外出)/ `left`(帰宅)の 3 つ。DB の型 `"AttendanceStatus"` として作り、`members.status`、`attendance_events.from` / `to` で使う。`packages/contracts/src/attendance.ts` の `ATTENDANCE_STATUSES` と同じ並びである。画面に出す名前は設定 `status.labels`(表示名)、上流 API とやり取りする文字列は設定 `status.upstreamValues`(上流での値)で変えるので、DB の値は変えない。

## 関係と削除時の扱い

| 子のテーブル                 | 親           | 親を消したとき                    | 親の ID を変えたとき          |
| ---------------------------- | ------------ | --------------------------------- | ----------------------------- |
| `face_descriptors.memberId`  | `members.id` | 一緒に消える(`ON DELETE CASCADE`) | 追従する(`ON UPDATE CASCADE`) |
| `attendance_events.memberId` | `members.id` | 一緒に消える(`ON DELETE CASCADE`) | 追従する(`ON UPDATE CASCADE`) |
| `upstream_jobs.memberId`     | `members.id` | 一緒に消える(`ON DELETE CASCADE`) | 追従する(`ON UPDATE CASCADE`) |

- メンバーを消す(`DELETE /api/members/:id`)と、その人の顔ベクトルと在室状態の履歴は DB の外部キーの働きで消える。members の repository は `members` の行を消すだけで、子の行を自分では消さない。
- 論理削除(消した印を付けて残す)はしない。消したメンバーの履歴は残らない。
- 顔の登録で `replace: true`(既定)のときは、その人の `face_descriptors` のうち `source = 'local'` を全部消してから入れ直す(上流から届いた顔は残す)。
- メンバーをまとめる(取り込みで名前が一致したとき・`POST /api/members/:id/merge`)ときは、`face_descriptors` と `attendance_events` の `memberId` をまとめる先に付け替えてから、元の人を消す(`apps/server/src/lib/member-merge.ts`)。元の人の送信待ちのジョブは一緒に消える。
- `settings` と `setting_revisions` はほかのテーブルと関係を持たない。`settings` の行を消すことは「その項目を初期値に戻す」ことと同じである。

## マイグレーション

### 一覧

| マイグレーション                          | 内容                                                                                                                                                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261126153900_init_settings`            | `settings` と `setting_revisions` を作り、`(key, changedAt)` のインデックスを付ける                                                                                                       |
| `20261127042020_members_faces_attendance` | 列挙型 `AttendanceStatus`、`members`・`face_descriptors`・`attendance_events` を作り、`upstreamId` の一意インデックス、`memberId` 系のインデックス、外部キー(`ON DELETE CASCADE`)を付ける |
| `20261127090629_upstream_jobs`            | 送信キュー `upstream_jobs` を作り、`(state, id)` と `(memberId, kind, state)` のインデックス、外部キー(`ON DELETE CASCADE`)を付ける                                                       |

各フォルダの `migration.sql` が実際に流れる SQL である。`migration_lock.toml`(`provider = "postgresql"`)は Prisma が管理するファイルなので手で直さない。

### コマンド

ルートの `package.json` のスクリプトは `@acs/server` に絞って `apps/server/package.json` のスクリプトを呼ぶ。どれもリポジトリのルートで実行する。

| コマンド              | 中身                    | 使う場面                                                                                                                         |
| --------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `bun run db:migrate`  | `prisma migrate dev`    | スキーマを変えたあと。前回のマイグレーションとの差から新しいマイグレーションを作り、開発用の DB に当てる。名前を聞かれる         |
| `bun run db:deploy`   | `prisma migrate deploy` | まだ当てていないマイグレーションを順に当てるだけ。新しいマイグレーションは作らない。取ってきたマイグレーションを当てるときと本番 |
| `bun run db:generate` | `prisma generate`       | クライアント(`apps/server/src/generated/prisma`)を作り直す。`bun install` の postinstall でも走る                                |

### スキーマを変える手順

1. `apps/server/prisma/schema.prisma` を直す。
2. `bun run db:migrate` を実行し、マイグレーションの名前(英小文字とアンダースコア、例: `add_outbox`)を入れる。`apps/server/prisma/migrations/<日時>_<名前>/migration.sql` ができ、開発用の DB に当たる。
3. できた `migration.sql` を読み、意図どおりか確かめる(列の削除や型の変更でデータが消えないか)。
4. クライアントの型を確実に新しくするため `bun run db:generate` も実行し、`bun run typecheck` を通す。
5. `schema.prisma` と新しいマイグレーションのフォルダを一緒にコミットする。当て終わったマイグレーションは書き換えない。

**設定項目を足すだけならマイグレーションは要らない。** 設定は `settings` テーブルにキーと値の組で入るので、`sections.ts` に項目を足せば済む(→ [設定](../settings/settings.md))。

### 当て方

- **開発環境**: 最初に環境を作ったときと、ほかの人のマイグレーションを取ってきたときに `bun run db:deploy` を実行する。サーバーは起動時にマイグレーションを当てない。テーブルがないと、起動の最初(settings モジュールが保存済みの設定を読むところ)で失敗する。
- `migrate dev` は、DB の状態がマイグレーションの記録と食い違っていると DB を作り直す(全データを消す)ことを提案する。消してよいか分からないときは中断する。
- **本番**: app のコンテナの起動時に、`prod/entrypoint.sh` が `prisma migrate deploy` を流してからサーバーを起動する(→ [本番機](../system/production.md))。

## 設定の保存の仕方

設定の保存は `apps/server/src/modules/settings/` の service と repository が受け持つ。設定の仕組み全体と項目の一覧は [設定](../settings/settings.md) にある。

```mermaid
flowchart TD
  A["PATCH /api/settings<br/>{ set, reset }"] --> B{"キーと値を項目ごとに検証"}
  B -- "1 つでも不正" --> E["422 { errors }<br/>何も保存しない"]
  B -- "すべて正しい" --> C["項目ごとに保存後の値を決める<br/>初期値と同じ値・reset は「行なし」"]
  C --> D{"今の保存値と比べて<br/>変わった項目があるか"}
  D -- "ない" --> F["200 今の設定<br/>保存もイベントもなし"]
  D -- "ある" --> G["1 トランザクションで<br/>settings を upsert / delete<br/>setting_revisions に 1 行ずつ追加"]
  G --> H["DB から読み直す(reload)"]
  H --> I["イベントバスに settings.changed"]
  I --> J["200 保存後の設定"]
```

- **変更した項目だけを保存する。** 値が初期値と同じなら行を作らず、あれば消す。初期値をコードで変えたとき、変えていない項目が新しい初期値に追従するようにするためである。
- 値の比較は、zod で検証したあとの値を `JSON.stringify` して行う(zod の出力はスキーマの順にキーが並ぶので比べられる)。
- 変わった項目ごとに、`settings` の行の追加・更新・削除と、`setting_revisions` への 1 行の追加を行う。全項目を 1 つのトランザクションで行うので、途中で失敗すれば何も変わらない。
- 履歴の `before` / `after` の NULL は「初期値」を表す。初期値に戻したときは `after` が NULL になる。
- 保存のあと、サーバーは DB の全行を読み直してメモリの設定を作り直し、`settings.changed` をイベントバスに出す。realtime がキオスクへ配り、monitor・vision なども必要なら動きを変える(→ [サーバーのモジュール](modules.md))。
- **スキーマに合わない保存値の扱い**: 起動時と保存のあとの読み直しで、行ごとに今のスキーマで検証する(`packages/contracts/src/settings/index.ts` の `resolveSettings`)。スキーマにないキー(項目を消した・名前を変えた)や、検証に通らない値(範囲を狭めた・型を変えた)の行は無視して初期値を使い、`[settings] 今のスキーマに合わない保存値を無視しました: <キー>` を `console.warn` に出す。スキーマを変えても起動できなくなることはない。無視した行は DB から消さずに残り、`overridden` にも入らない。
- 設定はサーバーのメモリにも持っている。DB の `settings` を SQL で直接書き換えても、サーバーは次に保存されるか再起動するまで気づかない。設定は設定画面か `PATCH /api/settings` で変える。
- `upstream.apiToken`(API トークン)も平文で `settings` と `setting_revisions` に入る。伏せるのは、キオスクへ送る値(`GET /api/settings`、`PATCH` の応答、WebSocket の `settings.changed`)と `GET /api/settings/revisions` の応答である(秘密の値の扱いは [HTTP API と WebSocket](../api/http-api.md) の設定の節)。

## 状態変更の履歴(`AttendanceEvent`)

在室状態を変えたときの流れは `apps/server/src/modules/attendance/repository.ts` にある。

1. トランザクションを始め、メンバーの今の `status` と `statusSince` を読む。いなければ何もせず 404 にする。
2. 今と同じ状態なら、何も書かずに終わる(履歴は増えない)。
3. 違えば、`members` の `status` と `statusSince`(今の時刻)を更新し、`attendance_events` に `from`(前の状態)・`to`(新しい状態)・`trigger`・`at`(`statusSince` と同じ時刻)を 1 行足す。
4. トランザクションを終え、イベントバスに `members.changed` を出す。

- `trigger` は API(`statusChangeSchema`)で `tap`・`gesture`・`board` に限っている。`upstream` は、上流の取り込みか通知で変わったときに upstream モジュールだけが書く(このときは送信キューに積まない)。
- 上流とひも付いた人の状態を API で変えたときは、同じトランザクションで `upstream_jobs` に `attendance` のジョブを積む(→ [上流 API との連携](upstream.md))。
- 履歴を見る API や画面はまだない(未実装)。今は SQL で直接見る。

```sql
SELECT m.name, e."from", e."to", e."trigger", e."at"
FROM attendance_events e
JOIN members m ON m.id = e."memberId"
ORDER BY e."at" DESC
LIMIT 20;
```

- メンバーを消すと、その人の履歴も消える(`ON DELETE CASCADE`)。

## Redis

作り置きのセリフと音声だけに使う(→ [セリフの作り置き](../audio/lines.md) の「置き場所」)。サーバーは env の `REDIS_URL` があれば Bun の `RedisClient` でつなぎ、なければ app のメモリに置く。開発環境では compose の `redis:8.12.0`(データは `.devcontainer/data/redis`)、本番では `prod/compose.yaml` の `redis`(データは本番機の `/srv/acs/shared/data/redis`、`127.0.0.1:6379`)を使う。

| キー                                     | 型       | 中身                                                                 |
| ---------------------------------------- | -------- | -------------------------------------------------------------------- |
| `acs:lines`                              | ハッシュ | フィールド `<メンバーの ID>:<状態>`、値はセリフの JSON(`StoredLine`) |
| `acs:lines:audio:<メンバーの ID>:<状態>` | 文字列   | そのセリフの音声(WAV のバイト列)                                     |

- Redis は消えても作り直すだけなので、DB の退避には入れない。読み上げの音声のキャッシュ(`tts.cacheEntries`)は今もサーバーのメモリに持つ。

送信キューのジョブを積んだときに送信処理を起こすのは、Redis の pub/sub ではなくプロセス内のイベントバス(`upstream.enqueued`)にした(キオスクは 1 台・1 プロセスのため)。Redis の pub/sub は使っていない。

## まだないテーブル

設計にはあるが、まだスキーマにないもの。ログのモジュールを作るときに足す(→ [設計方針](../overview/design-plan.md))。

| モデル     | 予定している用途                                               |
| ---------- | -------------------------------------------------------------- |
| `EventLog` | アプリのログ(レベル、出どころ、メッセージ、付随する情報、時刻) |

## 関連文書

- [サーバーのモジュール](modules.md)
- [上流 API との連携](upstream.md)
- [HTTP API と WebSocket](../api/http-api.md)
- [設定](../settings/settings.md)
- [顔の登録](../face-auth/face-registration.md)
- [開発環境とコマンド](../system/development.md)
- [設計方針](../overview/design-plan.md)
