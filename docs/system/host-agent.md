# 本体の操作(acs-host)

## 概要

設定画面から、キオスク本体の更新・再起動・電源オフ・音量の変更・ログの表示ができる。app はコンテナの中で動くので、本体を直接は操作しない。本番機に入れた **acs-host**(root で動く決まったスクリプト)に、共有のフォルダにファイルを置いて頼む。acs-host は systemd の path ユニットで、ファイルが置かれたときだけ動く。

| 画面(設定)                    | できること                                                              | 頼む操作                               |
| ----------------------------- | ----------------------------------------------------------------------- | -------------------------------------- |
| つながりと本体 › キオスク本体 | 本体の音量(`system.volume`)、再起動・電源オフ、定時の再起動、ログを見る | `volume`・`reboot`・`poweroff`・`logs` |
| つながりと本体 › 更新         | GitHub のリリースに今より新しいバージョンがあれば、ボタンで更新する     | `update`                               |

更新では、app のイメージだけでなく、その版の `prod/`(compose.yaml・本体のファイル・入れるパッケージ)も入れ替える。ターミナルでの作業は最初の導入(`prod/host/setup`)の 1 回だけで、そのあとは設定画面だけで済む。導入の手順は [本番機の導入と運用](production.md) にある。開発環境(devcontainer)では acs-host がないので、画面には「この環境では本体を操作できません」と出る。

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
- **入れる版のファイルは、本番機の側で決めたリポジトリから取る**。app が渡せるのはバージョンの番号だけで、取り出すのは `/etc/acs/host.env` の `ACS_REPO_DIR`(clone)にあるタグ `v<版>` の `prod/` だけ。git は clone の持ち主のユーザーで動かす(root で他人の `.git/config` を読まない)。
- 依頼のフォルダに置かれた、ふつうのファイル以外(ディレクトリ・シンボリックリンクなど)は消す。キオスクのログ(`kiosk`・`chromium`・`sway`)は kiosk ユーザーの権限で読むので、リンクを置かれても kiosk が読めないものは読まない。
- 1 回に片付ける依頼は 50 件まで。残りは、ユニットが終わったあと path ユニットがもう一度動かす。

## ファイル

| ファイル(リポジトリ)         | 置き場所(本番機)                      | 役割                                                                                                |
| ---------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `prod/host/acs-host`         | `/usr/local/libexec/acs-host`         | 依頼を片付け、更新を進めるスクリプト(bash)。`process`・`run-update <版>`・`fetch <版>`              |
| `prod/host/install`          | `/srv/acs/releases/<版>/host/install` | その版を入れるスクリプト。`prepare`・`host`・`up`・`verify`(下の「更新」)                           |
| `prod/host/setup`            | (clone から 1 度だけ動かす)           | 最初の導入。`/etc/acs/host.env`・acs-host・`shared/.env` を置き、`acs-host run-update` で版を入れる |
| `prod/host/acs-host.path`    | `/etc/systemd/system/`                | `PathExistsGlob=<ACS_HOST_DIR>/requests/*` で依頼のフォルダを見張る(install が置き場所を埋めて置く) |
| `prod/host/acs-host.service` | `/etc/systemd/system/`                | `Type=oneshot` で `acs-host process` を動かす                                                       |
| `prod/host/acs-host.env`     | `/etc/acs/host.env`                   | 本番機ごとの設定(下の表)。なければ install が置き、あれば上書きしない                               |
| `prod/host/acs-compose`      | `/usr/local/bin/acs-compose`          | 動かしている版(`current`)の `docker compose`                                                        |
| `prod/host/packages.txt`     | (install が読む)                      | 入れておく Debian のパッケージ                                                                      |

本番機の `/srv/acs/shared/data/host/` の中:

| パス                        | 所有・権限      | コンテナでは                | 中身                                                     |
| --------------------------- | --------------- | --------------------------- | -------------------------------------------------------- |
| `requests/`                 | uid 1000、700   | `/host/requests`(読み書き)  | 依頼(空のファイル)                                       |
| `state/results/<id>.json`   | root、755 / 644 | `/host/state`(読み取り専用) | 依頼ごとの返事。1 時間より古いものは次に動いたときに消す |
| `state/agent.json`          |                 |                             | acs-host が最後に動いた時刻(`{"protocol":2,"at":…}`)     |
| `state/volume.json`         |                 |                             | 最後に読んだ音量                                         |
| `state/logs/<出どころ>.log` |                 |                             | 頼まれて集めたログ                                       |
| `state/update.json`         |                 |                             | 最後の更新の進み具合(`HostUpdateRun`)                    |
| `state/update.log`          |                 |                             | 最後の更新の記録(ログの「更新」で出る)                   |

app は env の `HOST_AGENT_DIR`(本番の compose では `/host`)で、このフォルダの場所を知る。空か渡されていなければ、本体は操作できない(`agent.state` が `unconfigured`)。

### `/etc/acs/host.env`

root 所有の 644 にする。acs-host と install が動くたびに読むので、書き換えたあとに何かを再起動する必要はない(`ACS_HOST_DIR` を変えたときは、次の更新か setup で path ユニットが置き直される)。

| 変数                         | 初期値                                   | 意味                                                                                                                         |
| ---------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ACS_ROOT`                   | `/srv/acs`                               | `releases/`・`current`・`shared/` を置く場所                                                                                 |
| `ACS_REPO_DIR`               | `/opt/acs`                               | リリースを取り出す git の clone(タグ `v<版>` の `prod/` を使う)。setup が clone の場所を書く                                 |
| `ACS_KEEP_RELEASES`          | `3`                                      | 残しておく版の数(今の版と前の版は数に関わらず残す)                                                                           |
| `ACS_HOST_DIR`               | `$ACS_ROOT/shared/data/host`             | 依頼と返事のフォルダ                                                                                                         |
| `KIOSK_USER`                 | `kiosk`                                  | 画面を出すユーザー(音量・キオスクのログ・自動ログインに使う。なければ install が作る)                                        |
| `KIOSK_LOG_DIR`              | `<KIOSK_USER のホーム>/.local/state/acs` | `kiosk.log`・`chromium.log`・`sway.log` のある場所                                                                           |
| `ACS_DB_USER`・`ACS_DB_NAME` | `acs`・`acs`                             | 更新の前に退避する DB                                                                                                        |
| `ACS_HEALTH_URL`             | `http://127.0.0.1:3000/api/health`       | 今のバージョンを読む URL                                                                                                     |
| `ACS_UPDATE_WAIT_SECONDS`    | `600`                                    | 更新のあと、新しい版が応答してすべてのサービスが動くまで待つ秒数。過ぎたら前の版に戻す                                       |
| `ACS_UPDATE_POLL_SECONDS`    | `5`                                      | 応答を確かめる間隔                                                                                                           |
| `ACS_VERIFY_AGENT_SECONDS`   | `30`                                     | 更新のあと、入れ替えた acs-host が依頼に答えるまで待つ秒数(0 なら確かめない)                                                 |
| `ACS_VERIFY_OPTIONAL`        | `llm`                                    | 更新のあと、動いていなくても前の版に戻さないサービス(空白で区切る)。記録には出す。空にすると、すべてのサービスが動くまで待つ |
| `ACS_POWER_DELAY_SECONDS`    | `3`                                      | 再起動・電源オフを頼まれてから行うまでの秒数(画面に「まもなく…」を出す間)                                                    |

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

| 出どころ                                      | 画面の名前                                   | 集め方                                                               |
| --------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------- |
| `app`・`postgres`・`voicevox`・`redis`・`llm` | サーバー・データベース・読み上げ・Redis・LLM | 今の版の `docker compose logs --timestamps --tail <行数> <サービス>` |
| `kiosk`・`chromium`・`sway`                   | 画面の起動・ブラウザ・Sway                   | kiosk ユーザーで `tail -n <行数> $KIOSK_LOG_DIR/<出どころ>.log`      |
| `system`                                      | OS                                           | `journalctl -b -o short-iso -n <行数>`(今回の起動から)               |
| `update`                                      | 更新                                         | 頼まずに `state/update.log` をそのまま読む(最後の更新の記録すべて)   |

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

### 置き場所

```text
/srv/acs/                     ACS_ROOT
├── releases/<版>/            タグ v<版> の prod/ の中身 + release.env(ACS_VERSION=<版>)
├── current -> releases/<版>  動かしている版
└── shared/                   .env・data/・backups/(compose の project directory)
```

compose はいつも `docker compose --project-directory shared --env-file shared/.env --env-file releases/<版>/release.env -f releases/<版>/compose.yaml` で動かす。データの bind(`./data/...`)は `shared/` から数えるので、版を替えてもデータは同じ場所にある。

### acs-host がすること

更新は数分かかり、途中で app のコンテナが入れ替わる。そのため acs-host は `systemd-run --unit=acs-update` で別のユニットとして `acs-host run-update <版>` を動かし、すぐに `started` を返す。進み具合は `state/update.json` に書き、app は 1 秒ごとに読んで画面に出す。記録は `state/update.log` と、ユニットのジャーナル(`journalctl -u acs-update`)の両方に出る。

```mermaid
flowchart TD
  F["1. fetch: タグ v&lt;版&gt; の prod/ を<br/>releases/&lt;版&gt;/ に取り出す"] -->|失敗| F1["failed(fetch-failed)<br/>何も変えていない"]
  F --> P["2. prepare: compose.yaml を確かめ、<br/>イメージをすべて取る(今の版は動いたまま)"]
  P -->|失敗| F2["failed(prepare-failed)<br/>何も変えていない"]
  P --> B["3. backup: 今の版の DB を退避<br/>shared/backups/acs-before-&lt;版&gt;-&lt;日時&gt;.sql.gz"]
  B -->|失敗| F3["failed(backup-failed)<br/>何も変えていない"]
  B --> H["4. host: 本体のファイル・パッケージ・<br/>systemd のユニットを入れる"]
  H -->|失敗| RB
  H --> U["5. up: current を新しい版に向け、<br/>up -d --remove-orphans"]
  U -->|失敗| RB
  U --> V["6. verify: /api/health が新しい版を返し、<br/>すべてのサービスが動き、acs-host が答える"]
  V -->|時間切れ| RB["前の版に戻す: 前の版の install で<br/>host → current を戻す → up → verify"]
  V --> OK["succeeded<br/>古い版とそのイメージを片付ける"]
  RB --> RBOK["rolledBack(host-failed / up-failed / verify-failed)"]
  RB -->|戻せない| F4["failed(rollback-failed)"]
```

- **リリースごとの手順は、その版の `install` が持つ**。acs-host は段取り(取り出し・退避・戻し・片付け)だけを持ち、イメージの取得・本体のファイル・データのディレクトリ・確かめ方は、新しい版の `releases/<版>/host/install` に任せる。新しい版で要る手順(パッケージやサービスの追加など)は、その版の install に書けば、前の版の acs-host のまま入る。
- **install の決まり**(版をまたいで変えない): `ACS_RELEASE=<版のディレクトリ> ACS_VERSION=<版> install <prepare|host|up|verify>` で呼ぶ。終了コードは 0 がうまくいった、10 が「入れたが、画面まわりは再起動で反映する」(`host` だけ)、ほかは失敗。`/etc/acs/host.env` は install も読む。
- **acs-host 自身も入れ替わる**。4 の `host` で、新しい版の acs-host を一時ファイルに書いてから置き換えるので、動いている acs-host は前の中身のまま最後まで動く。次の依頼からは新しい acs-host が答える。6 の `verify` は、入れ替えた acs-host が path ユニット経由で `ping` に答えるところまで確かめる(答えなければ前の版に戻す。設定画面から本体を操作できなくなるのを防ぐ)。
- 6 の「すべてのサービス」から、`ACS_VERIFY_OPTIONAL`(初期値 `llm`)のサービスは外す。llm はセリフの生成をオンにしたときだけ使い、動かなくても app は「読み上げ」の文で動くので、それだけで前の版に戻さない(動いていなければ記録に出す)。
- **前の版に戻すとき**は、前の版の install で本体のファイルを戻し、`current` を戻して前の版の compose で動かし直す。`--remove-orphans` なので、新しい版で足したサービスは止まる。**DB は戻さない**。新しいバージョンのマイグレーションで DB の形が変わっていて前のバージョンが動かないときは、3 の退避から手で戻す([本番機の導入と運用](production.md) の「DB の退避と戻し方」)。
- **画面まわりが変わったとき**(Sway・Chromium の設定、自動ログイン、`acs-kiosk`、パッケージ)は、動いている画面にはすぐには反映しない。`update.json` の `rebootRequired` が true になり、設定 › 更新に再起動の案内と「再起動する」が出る。
- うまくいったら、版のディレクトリを新しいほうから `ACS_KEEP_RELEASES` 個(と前の版)だけ残し、消した版だけが使っていたイメージを消す。
- 新しい app が起動すると、キオスクの画面は WebSocket がつながり直したときに `/api/health` のバージョンが変わったことに気づき、自動で読み込み直す(`apps/kiosk/src/shared/VersionWatcher.tsx`)。Chromium を開き直す必要はない。
- 更新している間は、再起動・電源オフと定時の再起動は行わない(acs-host も `busy` で断る)。
- 進み具合の段階(`step`)は `fetch` → `prepare` → `backup` → `host` → `up` → `verify` →(`rollback`)→ `done`。うまくいかなかった理由(`reason`)は `fetch-failed`・`prepare-failed`・`backup-failed`・`host-failed`・`up-failed`・`verify-failed`・`rollback-failed`。2.0 の acs-host が書いた `pull`・`restart`・`health` と `pull-failed`・`restart-failed`・`health-timeout` も読める。

### 手で動かす

設定画面と同じ更新を、ターミナルからも動かせる(前の版に戻すときも同じ)。記録は画面にも出る。

```sh
sudo /usr/local/libexec/acs-host run-update 2.2.0
```

`acs-host fetch <版>` は取り出しだけを行う(setup が使う)。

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

- `prod/host/acs-host.test.ts`: acs-host・install・setup を、docker・curl・systemctl・systemd-run・wpctl・journalctl・apt-get などを偽物に差し替えて動かす。git と tar は本物で、いまの `prod/` を載せた一時的なリポジトリにタグを付けて、そこから取り出す。本体に置くファイルは `ACS_SYSROOT`(一時ディレクトリ)の下に置く。確かめていること: 依頼の検査、音量、ログ、電源、setup(初めての導入・2.0 の置き方からの移し替え・古いタグを断る)、更新(成功・取り出しやイメージや退避の失敗・応答しない/動かないサービス/本体のファイルを入れられないときの戻し・戻せないとき・古い版とイメージの片付け)、install の `host` が変わっていないものを置き直さないこと、`verify` が acs-host の返事を待つこと。
- `apps/server/src/modules/host/host.test.ts`: サーバーのモジュール。2.0 の acs-host が書いた `update.json` も読めること。最後のテストは本物の acs-host を偽のコマンドで動かし、app からの依頼が届いて返事が読めるところまでを確かめる。

## うまくいかないとき

| 症状                                 | 確かめること                                                                                                                                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「この環境では本体を操作できません」 | app に `HOST_AGENT_DIR` が渡っていない。`readlink /srv/acs/current` の版の `compose.yaml` で動いているか(`acs-compose ps`)                                                                                                |
| 「本体(acs-host)」が「応答しません」 | `systemctl status acs-host.path`(`active (waiting)` か)、`journalctl -u acs-host.service`。`shared/data/host/requests` が uid 1000 で書けるか。`/etc/systemd/system/acs-host.path` のパスが `ACS_HOST_DIR` と合っているか |
| 依頼が `requests/` に残ったまま      | `acs-host.path` が動いていない(`sudo systemctl enable --now acs-host.path`)                                                                                                                                               |
| 音量で「音の出力が見つかりません」   | kiosk で自動ログインして Sway が動いているか。`sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) wpctl status`                                                                                                   |
| 更新が `fetch-failed`                | 本番機から GitHub に届くか。`ACS_REPO_DIR` の clone の `origin` にそのタグがあるか(`git -C /opt/acs tag -l 'v*'`)。2.0 以前のタグ(`prod/host/install` がない)には入れ替えられない                                         |
| 更新が `prepare-failed`              | リリースの Actions(`release`)が終わってイメージができているか。本番機から GHCR に届くか。非公開なら `docker login ghcr.io` したか                                                                                         |
| 更新が `verify-failed` で戻った      | ログ(更新)に、応答した版とまだ動いていないサービスが出る。マイグレーションやモデルの確かめに時間がかかるなら `ACS_UPDATE_WAIT_SECONDS` を延ばす                                                                           |
| 更新が `rollback-failed`             | `acs-compose ps`、`acs-compose logs app`、ログ(更新)。動いていた版に `sudo /usr/local/libexec/acs-host run-update <版>` で戻す                                                                                            |
| 更新のボタンが押せない               | ボタンの下に理由が出る。「リポジトリの最新」が「確かめられません」なら、`update.repository` と、本番機から `api.github.com` に届くか                                                                                      |
