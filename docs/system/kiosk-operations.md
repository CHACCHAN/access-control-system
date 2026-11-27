# キオスクの運用

## 概要

キオスクは、人が付かずに動き続ける前提の端末である(台数は 1 台)。この文書は、無人で動かすための機能をまとめる。今あるのは、画面の下端のステータス行と、それを支えるサーバーの `monitor` モジュール(CPU・メモリ・温度・ネットワーク・上流 API への到達性の測定)である。人がいないときに画面を暗くする・消す、決まった時刻に再起動する、といった機能は、設定項目だけが先にあり、動作は未実装である。

本番機(iMac 2012、Debian 13 + Sway + Chromium のキオスクモード)の構成とホストの操作のしかたは計画の段階で、[設計方針と今後の計画](../overview/design-plan.md) にまとめている。

## 実装状況

| 機能                                                                      | 状態                       | 場所                                                                   |
| ------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------- |
| ステータス行(サーバーとの接続、CPU、メモリ、温度、ネットワーク、上流 API) | 実装済み                   | `apps/kiosk/src/features/monitor/`, `apps/server/src/modules/monitor/` |
| 上流 API に届くかの確認                                                   | 実装済み(届くかを見るだけ) | `apps/server/src/modules/monitor/service.ts`                           |
| サーバーとの接続が切れたときの再接続と取り直し                            | 実装済み                   | `apps/kiosk/src/shared/useServerEvents.ts`                             |
| 人がいないときに暗くする(`display.dim*`)                                  | 設定だけあり、動作は未実装 | `packages/contracts/src/settings/sections.ts`                          |
| 一定時間で画面を消す(`display.screenOff*`)                                | 設定だけあり、動作は未実装 | 同上                                                                   |
| 毎日決まった時刻に再起動する(`system.reboot*`)                            | 設定だけあり、動作は未実装 | 同上                                                                   |
| 画面の点灯・消灯、再起動・電源断(`host` モジュール)                       | 未実装                     | —                                                                      |
| Chromium のキオスクモードでの自動起動、本番の compose(`prod/`)            | 実装済み                   | `prod/`、[production.md](production.md)                                |

## ステータス行

`apps/kiosk/src/features/monitor/StatusStrip.tsx`。待ち受けの画面の下端に、サーバーとの接続とキオスク本体の状態を 1 行で出す。顔の登録と設定の画面には出さない。

### 表示する項目

左から順に、小さな見出し(補助色)と値(`font-figure` の数字)の組を並べる。異常のある値は警告の色(`--color-warn`)にする。

| 見出し                 | 値                                                                                                                | 警告の色にするとき     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------- |
| サーバー               | WebSocket がつながっていれば「接続中」、それ以外(つなぎ始めを含む)は「再接続しています」                          | つながっていないとき   |
| CPU                    | 使用率(%、整数)と、右に使用率の推移の折れ線(直近 48 回、右端が最新、幅 72px)                                      | —                      |
| メモリ                 | 使用率(%)と、使っている量 / 全体の量(GB、小数 1 桁)。使っている量は「全体 − すぐに使える量」                      | —                      |
| 温度                   | CPU の温度(℃、整数)。取れない環境では項目ごと出さない                                                             | —                      |
| インターフェースの名前 | IPv4 アドレス(複数なら空白で区切る)と、受信 ↓・送信 ↑ の速さ(bps・kbps・Mbps・Gbps)。インターフェースごとに並べる | リンクが `down` のとき |
| ネットワーク           | IPv4 アドレスを持つインターフェースが 1 つもないとき、代わりに「つながっていません」                              | 常に                   |
| 上流 API               | 「未設定」「確認中」「n ms」(応答までの時間)「届きません」のどれか                                                | 「届きません」のとき   |

- サーバーとの接続以外の項目は、`monitor.showOnKiosk` が有効で、最初の測定値が届いてから出す。`monitor.showOnKiosk` を切ると「サーバー」だけが残る(サーバーは測定を続ける)。
- 使用率と通信の速さは前回の測定との差から出すため、サーバーを起動して最初の 1 回は「—」になる。
- IPv4 アドレスを持たないインターフェース(IPv6 だけのものなど)は出さない。
- 測定値には、画面に出していない値(ホスト名、起動からの時間、CPU の型番とコア数、ロードアベレージ、MAC アドレス、IPv6 アドレス、リンク速度、デフォルトゲートウェイ、上流 API の HTTP ステータスとエラーの文)も入っている。`GET /api/monitor` で見られる。
- 数字の整え方は `apps/kiosk/src/features/monitor/format.ts`(`formatPercent`・`formatGigabytes`・`formatBitRate`)。GB は 1024³ バイト、bps はバイト数 × 8 で、1000 ごとに単位を上げる。

### データの流れ

```mermaid
sequenceDiagram
  participant M as monitor(サーバー)
  participant H as /proc と /sys
  participant U as 上流 API
  participant B as イベントバス
  participant R as realtime
  participant K as キオスク(useMonitor)
  K->>M: GET /api/monitor(画面を開いたときと、再接続のたび)
  loop monitor.intervalSeconds ごと
    M->>H: CPU・メモリ・温度・ネットワーク・ゲートウェイを読む
    M->>M: 前回との差から使用率と通信の速さを出す
    M->>B: monitor.sampled
    B->>R: monitor.sampled
    R-->>K: monitor.sample(WebSocket)
  end
  loop monitor.upstreamCheckSeconds ごと
    M->>U: HEAD upstream.membersEndpoint
    U-->>M: 応答(どの HTTP ステータスでも届いたとみなす)
  end
```

- キオスク側は `apps/kiosk/src/features/monitor/useMonitor.ts`。最初に `GET /api/monitor` で取り、そのあとは WebSocket の `monitor.sample` が届くたびに差し替える。CPU の使用率は 48 回分を手元に残して折れ線にする。
- `GET /api/monitor` は、サーバーがまだ 1 回も測っていなければ 503(`まだ状態を取得していません`)を返す。キオスクはこれを無視して、次の `monitor.sample` を待つ。
- 上流 API の確認の結果は次の測定値にのせて配る。そのため画面への反映は、確認のあと最大で `monitor.intervalSeconds` 遅れる。

## サーバーの `monitor` モジュール

`apps/server/src/modules/monitor/`。追加のパッケージや外部コマンドは使わず、Bun から `node:os` と `/proc`・`/sys` を直接読む。

| ファイル     | 役割                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------ |
| `sources.ts` | 読む先(`MonitorSources`)。Linux の実装 `linuxSources` を持つ。テストでは差し替える                                 |
| `compute.ts` | `/proc` の中身を読み解く関数と、2 回の測定の差から使用率や速さを出す関数。入出力を持たないので、そのままテストする |
| `service.ts` | 定期的に測ってイベントバスに流す。上流 API への到達も確かめる                                                      |
| `routes.ts`  | `GET /api/monitor`(最新の測定値)                                                                                   |
| `index.ts`   | `linuxSources` をつないでモジュールを作る。`apps/server/src/index.ts` が起動時に `start()` する                    |

### 測り方

| 値                     | 読む先                                                                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU 使用率             | `/proc/stat` の先頭行(`cpu `、全コアの合計)の user・nice・system・idle・iowait・irq・softirq・steal。idle + iowait を「何もしていない時間」とし、前回との差で `1 − 空き ÷ 全体` を出す(0〜1 に収める)。`/proc/stat` がなければ `os.cpus()` の合計で代わりにする |
| CPU の型番・コア数     | `os.cpus()`                                                                                                                                                                                                                                                     |
| ロードアベレージ       | `os.loadavg()`                                                                                                                                                                                                                                                  |
| メモリ                 | `/proc/meminfo` の `MemTotal` と `MemAvailable`(なければ `MemFree`)。読めなければ `os.totalmem()` と `os.freemem()`。使用率は `1 − すぐに使える量 ÷ 全体`                                                                                                       |
| 温度                   | `/sys/class/hwmon/*/name` が `coretemp`・`k10temp`・`zenpower` のものの `temp1_input`(ミリ度)。なければ `/sys/class/thermal/thermal_zone*/temp` の最高値。どちらもなければ取れない(`null`)                                                                      |
| インターフェースの一覧 | `/proc/net/dev` と `os.networkInterfaces()` の両方に出る名前を合わせ、`monitor.hiddenInterfaces` に前方一致するものを除き、名前順に並べる                                                                                                                       |
| IP・MAC                | `os.networkInterfaces()`(MAC が全部 0 のものは捨てる)                                                                                                                                                                                                           |
| リンクの状態・速度     | `/sys/class/net/<名前>/operstate`(`up`・`down`、それ以外は `unknown`)と `speed`(Mbps。0 以下や読めないときは `null`)                                                                                                                                            |
| 通信の速さ             | `/proc/net/dev` の受信・送信のバイト数の累計の、前回との差 ÷ 経過秒。初回とカウンターが戻ったときは `null`                                                                                                                                                      |
| デフォルトゲートウェイ | `/proc/net/route` の宛先 `00000000` で、`RTF_GATEWAY`(0x2)が立っている経路。16 進のリトルエンディアンを読み替える                                                                                                                                               |
| 上流 API               | 次節                                                                                                                                                                                                                                                            |

### 測る周期と設定の反映

- 測ったら `monitor.intervalSeconds` 秒後に次を測る。間隔は毎回設定から読むので、設定を変えると次の回から効く。測るのに失敗したら `[monitor] 状態を取れませんでした` とログに出して続ける。
- 上流 API の確認も同じく、確認が終わってから `monitor.upstreamCheckSeconds` 秒後に次を確かめる。
- `monitor.hiddenInterfaces` は測るたびに読み直す。

### 上流 API への到達の確認

- `upstream.membersEndpoint`(メンバー一覧の URL)が空なら「未設定」(`unconfigured`)にして、通信しない。
- 空でなければ、その URL に `HEAD` を送る。`upstream.apiToken` があれば `Authorization` ヘッダーにそのまま入れる。`upstream.requestTimeoutMs` で打ち切る。
- 応答があれば、HTTP ステータスが何であっても(401 や 404 でも)「届いた」(`reachable`)とし、送ってから応答までの時間をミリ秒で記録する。通信の失敗やタイムアウトは「届かない」(`unreachable`)とし、エラーの文を記録する。
- 「確認中」(`checking`)は、「未設定」から URL を入れた直後の最初の確認の間だけ出る。
- `upstream.*` のどれかを保存すると、間隔を待たずにすぐ確かめ直す。
- 確かめるのは届くかどうかだけで、上流 API とのデータのやり取り(同期・送信キュー)は未実装である(→ [設計方針と今後の計画](../overview/design-plan.md))。

### コンテナの中で動かすときの注意

- `/proc/stat` と `/proc/meminfo` はコンテナの中でもホスト全体の値になる。CPU の型番とコア数もホストのものが見える。コンテナにかけた CPU やメモリの制限は反映されない。
- ネットワークは、コンテナ自身のインターフェースが見える。ブリッジのネットワークで動かすと、ステータス行に出るのはコンテナの `eth0` とブリッジの IP(`172.x.x.x` など)で、ホストの IP と通信量ではない。開発コンテナでもこの状態になる。
- 温度は、`/sys/class/hwmon` にホストのセンサーが見えないと取れない。開発コンテナでは取れず、ステータス行に温度が出なかった。
- 本番ではホストの IP と通信量を出すため、app のコンテナを `network_mode: host` で動かしている(`prod/compose.yaml`。→ [本番機の導入と運用](production.md))。`monitor.hiddenInterfaces` の既定値に `docker`・`br-`・`veth` を入れてあるのは、そのとき Docker の仮想インターフェースを隠すため。

### 関係する設定

全項目の一覧は [設定仕様](../settings/settings.md) にある。

| キー                           | 設定画面の名前                  | 既定値                         | 範囲         |
| ------------------------------ | ------------------------------- | ------------------------------ | ------------ |
| `monitor.showOnKiosk`          | キオスク画面の下に表示する      | 有効                           | —            |
| `monitor.intervalSeconds`      | 取得の間隔                      | 3 秒                           | 1〜60        |
| `monitor.upstreamCheckSeconds` | 上流 API に届くかを確かめる間隔 | 30 秒                          | 10〜3600     |
| `monitor.hiddenInterfaces`     | 表示しないネットワーク          | `lo, docker, br-, veth, virbr` | カンマ区切り |
| `upstream.membersEndpoint`     | メンバー一覧の URL              | 空                             | —            |
| `upstream.apiToken`            | API トークン                    | 空                             | —            |
| `upstream.requestTimeoutMs`    | タイムアウト                    | 10000 ミリ秒                   | 1000〜60000  |

## 画面の減光と消灯(未実装)

設定の「画面」(`display`)に、人がいないときに画面を暗くする・消すための項目がある。しかし、これらを読むコードはまだなく(`sections.ts` の定義と設定のテストにしか出てこない)、値を変えても何も起きない。

| キー                       | 設定画面の名前         | 既定値 | 範囲   |
| -------------------------- | ---------------------- | ------ | ------ |
| `display.dimEnabled`       | 人がいないとき暗くする | 有効   | —      |
| `display.dimAfterSeconds`  | 暗くするまでの時間     | 10 秒  | 1〜600 |
| `display.dimOpacity`       | 暗さ                   | 0.55   | 0〜1   |
| `display.screenOffEnabled` | 一定時間で画面を消す   | 有効   | —      |
| `display.screenOffMinutes` | 画面を消すまでの時間   | 10 分  | 1〜240 |

計画している動きは次のとおり(詳細は [設計方針と今後の計画](../overview/design-plan.md))。

- 人がいるかどうかはブラウザが判定する(顔が映っているか、画面に触れたか)。
- 暗くするのはブラウザの中で行い、画面を消す・点けるのはサーバーの `host` モジュールに指示する。`host` は Sway IPC(`output * power off/on`)でディスプレイの電源を切る。
- 画面が消えている間もカメラと顔の検出は低い頻度で動かし続け、顔が映ったら画面を点ける。

既定値で「暗くする」「消す」の両方が有効になっているので、実装した時点で、設定を触らなくても動き始める。

## 定時の再起動(未実装)

設定の「システム」(`system`)に、毎日決まった時刻に再起動する項目がある。これも読むコードはまだない。

| キー                   | 設定画面の名前               | 既定値  | 形式    |
| ---------------------- | ---------------------------- | ------- | ------- |
| `system.rebootEnabled` | 毎日決まった時刻に再起動する | 無効    | —       |
| `system.rebootTime`    | 再起動する時刻               | `04:00` | `HH:MM` |

再起動と電源断は、`host` モジュールが logind の D-Bus(`org.freedesktop.login1.Manager.Reboot` / `PowerOff`)で行う計画である。

## ホストの操作(`host` モジュール、未実装)

画面の点灯・消灯と再起動・電源断は、コンテナで動くサーバーからホストを操作する `host` モジュールにまとめる計画である。実行先を `sway` と `mock` で切り替えられるようにし、開発中は `mock` で動かす。どのソケットをコンテナに渡すか、権限をどう与えるか(polkit のルール、uid/gid のそろえ方)は [設計方針と今後の計画](../overview/design-plan.md) にある。今のコードには `host` モジュールも、設定画面から再起動するボタンもない。

## 止まらずに動き続けるための作り

今のコードで、無人運用に関わる振る舞いをまとめる。

- **サーバーとの接続**: WebSocket(`/api/events`)が切れると、1・2・5・10 秒(以後は 10 秒ごと)と間を延ばして再接続する。待つ間隔は接続の仕組みそのものなので、設定項目にはしていない。切れている間、ステータス行は「サーバー 再接続しています」を警告の色で出し、設定画面には保存を控えるよう注意を出す。つながり直すたびに、設定・メンバー・顔ベクトル・モデルの状態・システムの状態を取り直す(→ [HTTP API と WebSocket](../api/http-api.md))。
- **サーバーの再起動**: キオスクの画面は読み込み直さなくてよい。サーバーが戻れば上の再接続で追いつく。
- **カメラ**: 開けなかったときはカメラの枠に `kioskText.cameraUnavailable` を出し、`camera.retrySeconds`(既定 5 秒)ごとに開き直す。カメラが挿されたら待たずに開き直す。動いている途中でカメラが外れた(トラックが終わった)ときや、映像が届かないまま `camera.retrySeconds` たったときも開き直す。画面を読み込み直す必要はない(→ [カメラの取得と青焼き表示](../camera/camera-capture.md))。
- **推論の Worker**: 初期化に失敗したり落ちたりしたら、キャプションに `kioskText.modelsFailed` を出し、`vision.restartSeconds`(既定 30 秒)後に Worker を作り直す(→ [ブラウザ内推論](../vision/inference.md))。
- **WebGL**: WebGL2 が使えない・コンテキストを失ったときは、カメラ映像を CSS で青焼きに近づけて出し、粒子は出さない。コンテキストが戻れば元に戻る(→ [デザイン](../ui/design.md))。
- **顔と手のモデル**: サーバーが起動時にモデルを確かめ、なければ取得する。失敗したら `vision.downloadRetrySeconds`(既定 300 秒)後にやり直し、取得元の URL を保存し直したときはすぐにやり直す。その間、キャプションには `kioskText.modelsPreparing` または `modelsFailed` を出す(→ [ブラウザ内推論](../vision/inference.md))。
- **設定**: DB に保存された値が今のスキーマに合わなければ、その値を捨てて初期値で起動する(ログに `[settings] 今のスキーマに合わない保存値を無視しました` と出す)。設定の変更はすべて再起動なしで反映される。
