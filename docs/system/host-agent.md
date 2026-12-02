# 本体の操作(acs-host)

## 概要

設定画面から、キオスク本体の更新・再起動・電源オフ・音量の変更・ログの表示ができる。app はコンテナの中で動くので、本体を直接は操作しない。本番機に入れた **acs-host**(root で動く決まったスクリプト)に、共有のフォルダにファイルを置いて頼む。acs-host は systemd の path ユニットで、ファイルが置かれたときだけ動く。

| 画面(設定)                    | できること                                                              | 頼む操作                               |
| ----------------------------- | ----------------------------------------------------------------------- | -------------------------------------- |
| つながりと本体 › キオスク本体 | 本体の音量(`system.volume`)、再起動・電源オフ、定時の再起動、ログを見る | `volume`・`reboot`・`poweroff`・`logs` |
| つながりと本体 › 更新         | GitHub のリリースに今より新しいバージョンがあれば、ボタンで更新する     | `update`                               |

導入の手順は [本番機の導入と運用](production.md) の「本体の操作(acs-host)を入れる」にある。開発環境(devcontainer)では acs-host がないので、画面には「この環境では本体を操作できません」と出る。

```mermaid
sequenceDiagram
  participant K as 設定画面
  participant A as app(コンテナ、uid 1000)
  participant R as data/host/requests
  participant P as acs-host.path
  participant H as acs-host(root)
  participant S as data/host/state(コンテナには読み取り専用)
  K->>A: POST /api/host/reboot
  A->>R: 空のファイル <id>.reboot を置く
  P-->>H: ファイルができた → acs-host.service(acs-host process)
  H->>R: 依頼のファイルを消す
  H->>H: 名前を検査して、決まった操作だけを行う
  H->>S: results/<id>.json に返事を書く
  A->>S: 返事を待って読む(200 ms ごと)
  A-->>K: HostStatus(WebSocket の host.status でも届く)
```

## なぜこの形にしたか

コンテナから本体を操作するやり方はいくつかある。いちばん権限を絞れて、仕組みが単純なものを選んだ(2026-12-02)。

| やり方                                 | 採らなかった理由                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| docker.sock をコンテナに渡す           | app が乗っ取られると、ホストの root と同じことができる                                                             |
| D-Bus(logind・systemd)をコンテナに渡す | 再起動はできるが、更新(compose の pull・up)やログ・音量には別の仕組みが要る。polkit のルールも増える               |
| SSH でホストに入る                     | 鍵をコンテナに置くことになり、できることを絞りにくい                                                               |
| **systemd の path ユニット(採用)**     | コンテナは「名前だけのファイル」を置けるだけ。何をするかはホストの root のスクリプトが決める。systemd の標準の機能 |

守っていること:

- **スクリプトは共有のフォルダに置かない**。`/usr/local/libexec/acs-host`(root 所有、755)に置く。コンテナから書き換えられる場所に置くと、root で何でも動かせてしまう。
- **ファイルの名前だけを読み、中身は読まない**。名前は正規表現で検査し、決まった操作と、形の決まった引数(数・バージョン・ログの出どころ)だけを受け付ける。外れたものは捨てる。シェルに渡す値はすべて検査したものだけ。
- **返事のフォルダはコンテナに読み取り専用で渡す**(`state:ro`)。app が返事やログを書き換えることはできない。書くのは acs-host だけで、一時ファイルに書いてから `mv` で置き換える。
- 依頼のフォルダに置かれた、ふつうのファイル以外(ディレクトリ・シンボリックリンクなど)は消す。キオスクのログ(`kiosk`・`chromium`・`sway`)は kiosk ユーザーの権限で読むので、リンクを置かれても kiosk が読めないものは読まない。
- 1 回に片付ける依頼は 50 件まで。残りは、ユニットが終わったあと path ユニットがもう一度動かす。

## ファイル

| ファイル(リポジトリ)         | 置き場所(本番機)              | 役割                                                                                     |
| ---------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------- |
| `prod/host/acs-host`         | `/usr/local/libexec/acs-host` | 依頼を片付けるスクリプト(bash)。`acs-host process` と `acs-host run-update <バージョン>` |
| `prod/host/acs-host.path`    | `/etc/systemd/system/`        | `PathExistsGlob=/opt/acs/prod/data/host/requests/*` で依頼のフォルダを見張る             |
| `prod/host/acs-host.service` | `/etc/systemd/system/`        | `Type=oneshot` で `acs-host process` を動かす                                            |
| `prod/host/acs-host.env`     | `/etc/acs/host.env`           | 本番機ごとの設定(下の表)                                                                 |

本番機の `prod/data/host/` の中:

| パス                        | 所有・権限      | コンテナでは                | 中身                                                     |
| --------------------------- | --------------- | --------------------------- | -------------------------------------------------------- |
| `requests/`                 | uid 1000、700   | `/host/requests`(読み書き)  | 依頼(空のファイル)                                       |
| `state/results/<id>.json`   | root、755 / 644 | `/host/state`(読み取り専用) | 依頼ごとの返事。1 時間より古いものは次に動いたときに消す |
| `state/agent.json`          |                 |                             | acs-host が最後に動いた時刻(`{"protocol":1,"at":…}`)     |
| `state/volume.json`         |                 |                             | 最後に読んだ音量                                         |
| `state/logs/<出どころ>.log` |                 |                             | 頼まれて集めたログ                                       |
| `state/update.json`         |                 |                             | 最後の更新の進み具合(`HostUpdateRun`)                    |
| `state/update.log`          |                 |                             | 最後の更新の記録(ログの「更新」で出る)                   |

app は env の `HOST_AGENT_DIR`(本番の compose では `/host`)で、このフォルダの場所を知る。空か渡されていなければ、本体は操作できない(`agent.state` が `unconfigured`)。

### `/etc/acs/host.env`

root 所有の 644 にする。acs-host が動くたびに読むので、書き換えたあとに何かを再起動する必要はない。

| 変数                         | 初期値                                   | 意味                                                                      |
| ---------------------------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| `ACS_DIR`                    | `/opt/acs/prod`                          | `compose.yaml` と `.env` のあるディレクトリ                               |
| `ACS_HOST_DIR`               | `$ACS_DIR/data/host`                     | 依頼と返事のフォルダ。変えたら `acs-host.path` のパスもそろえる           |
| `KIOSK_USER`                 | `kiosk`                                  | 画面を出すユーザー(音量とキオスクのログに使う)                            |
| `KIOSK_LOG_DIR`              | `<KIOSK_USER のホーム>/.local/state/acs` | `kiosk.log`・`chromium.log`・`sway.log` のある場所                        |
| `ACS_SERVICE`                | `app`                                    | 更新で入れ替える compose のサービス                                       |
| `ACS_DB_USER`・`ACS_DB_NAME` | `acs`・`acs`                             | 更新の前に退避する DB                                                     |
| `ACS_HEALTH_URL`             | `http://127.0.0.1:3000/api/health`       | 今のバージョンを読む URL                                                  |
| `ACS_UPDATE_WAIT_SECONDS`    | `600`                                    | 更新のあと、新しいバージョンが応答するまで待つ秒数。過ぎたら前に戻す      |
| `ACS_UPDATE_POLL_SECONDS`    | `5`                                      | 応答を確かめる間隔                                                        |
| `ACS_POWER_DELAY_SECONDS`    | `3`                                      | 再起動・電源オフを頼まれてから行うまでの秒数(画面に「まもなく…」を出す間) |

## 依頼と返事

依頼は `requests/<id>.<操作>[.<引数>]` という名前の空のファイル。`<id>` は app が時刻と乱数から作る(`^[0-9a-z]{1,20}-[0-9a-z]{1,20}$`、例: `m4x2k1-9fz0q3`)。app は `wx`(すでにあれば失敗)で作る。

| 操作       | 引数                                | acs-host がすること                                                                                                 |
| ---------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `ping`     | なし                                | `agent.json` を書き、音量を読めたら返事に `volume` を付ける                                                         |
| `volume`   | `0`〜`100`                          | kiosk ユーザーの PipeWire で `wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ <n>%` と消音の解除。読み直した音量を返す |
| `logs`     | `<出どころ>.<行数>`(行数は 1〜9999) | ログを集めて `state/logs/<出どころ>.log` に書く(4 MB まで)                                                          |
| `update`   | バージョン(`2.1.0`、`v2.1.0` も可)  | `systemd-run --unit=acs-update` で更新を別のユニットとして始める(下の「更新」)                                      |
| `reboot`   | なし                                | `systemd-run --on-active=3s systemctl reboot`                                                                       |
| `poweroff` | なし                                | `systemd-run --on-active=3s systemctl poweroff`                                                                     |

ログの出どころ:

| 出どころ                      | 画面の名前                       | 集め方                                                             |
| ----------------------------- | -------------------------------- | ------------------------------------------------------------------ |
| `app`・`postgres`・`voicevox` | サーバー・データベース・読み上げ | `docker compose logs --timestamps --tail <行数> <サービス>`        |
| `kiosk`・`chromium`・`sway`   | 画面の起動・ブラウザ・Sway       | kiosk ユーザーで `tail -n <行数> $KIOSK_LOG_DIR/<出どころ>.log`    |
| `system`                      | OS                               | `journalctl -b -o short-iso -n <行数>`(今回の起動から)             |
| `update`                      | 更新                             | 頼まずに `state/update.log` をそのまま読む(最後の更新の記録すべて) |

行数は設定の `system.logLines`(初期値 500)。

返事は `state/results/<id>.json`:

```json
{
  "id": "m4x2k1-9fz0q3",
  "ok": true,
  "code": "done",
  "at": "2026-12-02T10:47:00+09:00",
  "volume": 70
}
```

| `code`     | `ok`  | 意味                                                         | 画面に出る文                                              |
| ---------- | ----- | ------------------------------------------------------------ | --------------------------------------------------------- |
| `done`     | true  | 終わった                                                     | —                                                         |
| `started`  | true  | 更新を始めた(進み具合は `update.json`)                       | —                                                         |
| `invalid`  | false | 名前か引数の形が違う                                         | acs-host に頼み方が正しくないと断られました               |
| `busy`     | false | 更新している(`acs-update.service` が動いている)              | 更新している間はできません                                |
| `no-audio` | false | 音の出力が見つからない(kiosk のセッションが動いていないなど) | 音の出力が見つかりません。…                               |
| `failed`   | false | コマンドが失敗した                                           | acs-host が操作に失敗しました。ログ(OS)を確かめてください |

app は返事を `system.hostTimeoutSeconds`(初期値 20 秒)まで待つ。来なければ依頼のファイルを消し、「本体(acs-host)」を「応答しません」(`agent.state` が `unreachable`)にする。

## 更新

### 押せるとき

「X に更新する」は、次のすべてがそろったときだけ押せる(`HostStatus.canUpdate`)。

1. acs-host とつながっている(`agent.state` が `ready`)
2. 設定の `update.repository` の GitHub のリリースに、今のバージョンより新しいものがある
3. 更新していない。再起動・電源オフを頼んだあとでもない

リリースは GitHub の API(`<update.apiUrl>/repos/<update.repository>/releases?per_page=30`)で、`update.checkHours`(初期値 6 時間)ごとに確かめる。下書きは除き、プレリリースは `update.prereleases` が on のときだけ数える。タグの先頭の `v` を外したものをバージョンとして、`Bun.semver.order` で比べる(形の違うタグは無視する)。「今すぐ確かめる」でも確かめられる。`update.*` を保存したときも確かめ直す。**本体を操作できない環境(`HOST_AGENT_DIR` がない)では、定期的には確かめない**。

GitHub の API は認証なしで 1 時間に 60 回まで(IP ごと)。初期値の 6 時間ごとなら足りる。断られたとき(403・429)は、そう画面に出る。

### acs-host がすること

更新は数分かかり、途中で app のコンテナが入れ替わる。そのため acs-host は `systemd-run --unit=acs-update` で別のユニットとして `acs-host run-update <バージョン>` を動かし、すぐに `started` を返す。進み具合は `state/update.json` に書き、app は 1 秒ごとに読んで画面に出す。

```mermaid
flowchart TD
  B["1. DB を退避<br/>backups/acs-before-&lt;版&gt;-&lt;日時&gt;.sql.gz"] -->|失敗| F1["failed(backup-failed)<br/>何も変えていない"]
  B --> P["2. .env を .env.before-update に写し、<br/>ACS_VERSION を書き換えて pull"]
  P -->|失敗| F2["failed(pull-failed)<br/>.env を戻す"]
  P --> R["3. docker compose up -d app"]
  R -->|失敗| RB
  R --> H["4. /api/health が新しいバージョンを返すまで待つ<br/>(ACS_UPDATE_WAIT_SECONDS)"]
  H -->|時間切れ| RB["前に戻す: .env を戻して up -d app、<br/>応答するまで待つ"]
  H --> OK["succeeded<br/>使わなくなったイメージを片付ける"]
  RB --> RBOK["rolledBack(restart-failed / health-timeout)"]
  RB -->|戻せない| F3["failed(rollback-failed)"]
```

- イメージのタグは `prod/.env` の `ACS_VERSION` で決まる(`compose.yaml` は `ghcr.io/chacchan/access-control-system:${ACS_VERSION:-latest}`)。acs-host は `compose.yaml` を書き換えない。
- マイグレーションは、新しい app が起動するときに流れる(`prod/entrypoint.sh`)。**前に戻すときは DB を戻さない**。新しいバージョンのマイグレーションで DB の形が変わっていて前のバージョンが動かないときは、1 の退避から手で戻す([本番機の導入と運用](production.md) の「DB の退避と戻し方」)。
- 新しい app が起動すると、キオスクの画面は WebSocket がつながり直したときに `/api/health` のバージョンが変わったことに気づき、自動で読み込み直す(`apps/kiosk/src/shared/VersionWatcher.tsx`)。Chromium を開き直す必要はない。
- 更新している間は、再起動・電源オフと定時の再起動は行わない(acs-host も `busy` で断る)。
- 進み具合の段階(`step`)は `backup` → `pull` → `restart` → `health` →(`rollback`)→ `done`。うまくいかなかった理由(`reason`)は `backup-failed`・`pull-failed`・`restart-failed`・`health-timeout`・`rollback-failed`。

## 音量と再起動

- **音量**: 設定の `system.volume`(0〜100%、初期値 70)を保存すると、すぐ本体に反映する。設定画面を開いたとき(`GET /api/host`)に本体の音量が設定と違っていれば、設定に合わせ直す。本体の音量は WirePlumber が覚えているので、再起動しても残る。
- **再起動・電源オフ**: 確認のあと、3 秒(`ACS_POWER_DELAY_SECONDS`)おいて行う。画面には「まもなく再起動します」と出る。
- **定時の再起動**: `system.rebootEnabled` が on なら、毎日 `system.rebootTime`(初期値 `04:00`)に app が `reboot` を頼む。時計が合わせ直されても外さないよう、30 秒ごとに時刻を過ぎたかを確かめる。更新している間は見送る。次の予定は「キオスク本体」の「次の定時再起動」に出る。

## サーバーのコード

`apps/server/src/modules/host/`:

| ファイル      | 役割                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `agent.ts`    | 依頼のファイルを置いて返事を待つ(`createFileAgent`)。`HOST_AGENT_DIR` がなければ `unconfiguredAgent` |
| `releases.ts` | GitHub のリリースを読み、いちばん新しいものを選ぶ                                                    |
| `schedule.ts` | 次の定時再起動の時刻                                                                                 |
| `service.ts`  | 状態(`HostStatus`)を持ち、更新・電源・ログ・音量・定時再起動・リリースの確認を行う                   |
| `routes.ts`   | `/api/host`(→ [HTTP API と WebSocket](../api/http-api.md))                                           |

画面は `apps/kiosk/src/features/host/`(`UpdatePanel`・`PowerPanel`・`LogsPanel`)。

## テスト

- `prod/host/acs-host.test.ts`: acs-host を、docker・curl・systemctl・systemd-run・wpctl・journalctl などを偽物に差し替えて動かす(依頼の検査、音量、ログ、電源、更新の成功・取得の失敗・応答しないときの戻し)。
- `apps/server/src/modules/host/host.test.ts`: サーバーのモジュール。最後のテストは本物の acs-host を偽のコマンドで動かし、app からの依頼が届いて返事が読めるところまでを確かめる。

## うまくいかないとき

| 症状                                 | 確かめること                                                                                                                                                                              |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「この環境では本体を操作できません」 | app に `HOST_AGENT_DIR` が渡っていない。`prod/compose.yaml` が新しいものか(`git pull` したか)                                                                                             |
| 「本体(acs-host)」が「応答しません」 | `systemctl status acs-host.path`(`active (waiting)` か)、`journalctl -u acs-host.service`。`data/host/requests` が uid 1000 で書けるか。`acs-host.path` のパスが `ACS_DIR` と合っているか |
| 依頼が `requests/` に残ったまま      | `acs-host.path` が動いていない(`sudo systemctl enable --now acs-host.path`)                                                                                                               |
| 音量で「音の出力が見つかりません」   | kiosk で自動ログインして Sway が動いているか。`sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) wpctl status`                                                                   |
| 更新が `pull-failed`                 | リリースの Actions(`release`)が終わってイメージができているか。本番機から GHCR に届くか。非公開なら `docker login ghcr.io` したか                                                         |
| 更新が `health-timeout` で戻った     | ログ(サーバー)と、ログ(更新)。マイグレーションやモデルの確かめに時間がかかるなら `ACS_UPDATE_WAIT_SECONDS` を延ばす                                                                       |
| 更新が `rollback-failed`             | `cd /opt/acs/prod && docker compose ps`、`docker compose logs app`。`.env` の `ACS_VERSION` を動いていたバージョンに直して `docker compose up -d app`                                     |
| 更新のボタンが押せない               | ボタンの下に理由が出る。「リポジトリの最新」が「確かめられません」なら、`update.repository` と、本番機から `api.github.com` に届くか                                                      |
