# 設計方針と今後の計画

## 概要

ACS2.0 で決めた方針と、まだ作っていない部分(ディスプレイの電源操作など)の設計をまとめる。今動いている部分の全体像は [architecture.md](architecture.md)、本番機の導入と更新の手順は [../system/production.md](../system/production.md) を参照。

> この文書の「未実装」「計画」とある部分はコードがまだない。作るときにこの文書を更新し、決まったことを各分野の文書へ移す。

## 決定事項

| 項目                   | 決定                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 言語                   | TypeScript のみ                                                                                                                                                                                                     |
| バックエンド           | Bun + Hono + Prisma(モジュラモノリス)                                                                                                                                                                               |
| フロントエンド         | React(Vite)                                                                                                                                                                                                         |
| データ                 | PostgreSQL(設定・ミラー・履歴・送信キュー)、Redis(作り置きのセリフと音声。消えても作り直すだけ)                                                                                                                     |
| 読み上げ               | VOICEVOX Engine 公式コンテナ(CPU 版)。読み上げるセリフは、人がいない間に llama.cpp の llama-server(CPU、別のコンテナ)で人ごと・状態ごとに作り置きする。作れていないときは状態ごとの雛形を読む                       |
| 推論                   | ブラウザ内で WASM による CPU 推論(onnxruntime-web、Web Worker)。GPU は画面表示専用                                                                                                                                  |
| 実行基盤               | Docker Compose(サーバー側のみ: app・PostgreSQL・Redis・VOICEVOX・llm)。Chromium はホストで動かす                                                                                                                    |
| 本番のネットワーク     | app はホストのネットワークで動かし、`127.0.0.1` でだけ待ち受ける。DB・Redis・VOICEVOX・llm もホストの `127.0.0.1` だけ                                                                                              |
| ホスト                 | Debian 13 最小構成(デスクトップ環境なし)+ Sway + Chromium キオスクモード                                                                                                                                            |
| 上流 API               | 引き続き正本として使う。ローカルの PostgreSQL にミラーし、書き込みは送信キュー経由                                                                                                                                  |
| 上流が止まっているとき | 書き込みはキューにため、復旧後に送り直す                                                                                                                                                                            |
| 設定                   | **ハードコードしない。基本すべて設定画面から変更できる**                                                                                                                                                            |
| 固定の文字             | ステータス行の「CPU」「メモリ」、設定ボタン、設定画面の操作の文などは固定のままにする(設定にしない)                                                                                                                 |
| 設定画面へのアクセス   | キオスク本体からのみ。パスワードなし(研究室メンバーだけが使う前提)                                                                                                                                                  |
| 台数                   | キオスクは 1 台のみ(今後も増やさない)                                                                                                                                                                               |
| 本人確認               | 1 人ずつ。複数の顔を照合はするが、確認画面は 1 人分だけ出し、別の人が来たら切り替える                                                                                                                               |
| 廃止した機能           | 外部サイト表示                                                                                                                                                                                                      |
| レジストリ             | GHCR。GitHub のリリースで自動ビルド                                                                                                                                                                                 |
| 更新                   | リポジトリに今より新しいリリースが出たら、設定画面のボタンで更新できる。本番機の acs-host が DB の退避・入れ替え・応答の確認を行い、だめなら戻す                                                                    |
| 本体の操作             | コンテナからは本体を直接触らない。共有のフォルダに名前だけのファイルを置き、systemd の path ユニットで動く root の決まったスクリプト(acs-host)が行う。docker.sock や D-Bus は渡さない                               |
| メンバーの手での操作   | 一覧のメンバーを押して状態を変えられる。この端末だけのメンバーは、そこで名前の変更・削除もできる                                                                                                                    |
| 上流とのひも付け       | 名前が 1 人ずつだけ一致したら自動でひも付ける。残りは一覧から手で上流のメンバーにまとめる                                                                                                                           |
| 送信の間引き           | 送れずにたまった同じ人の状態の変更は、最後の 1 件だけ送る(設定で全件にもできる)。顔は最後の 1 件だけ                                                                                                                |
| 送信の起こし方         | Redis ではなく、プロセス内のイベントバス(`upstream.enqueued`)で起こす。キオスクは 1 台・1 プロセスのため                                                                                                            |
| 画面の消灯             | ディスプレイの電源は切らず、ブラウザで画面を黒く覆う(疑似消灯)。人が来たら顔か画面に触れたことで点ける                                                                                                              |
| キャラクタ             | 待ち受けに VRM のキャラクタを重ねる(Three.js、透明な canvas)。モデルは同梱の 3 体。動きはコードで作り、しぐさごとに VRMA で差し替えられる。場面・曜日・時間帯のルールでモデルを切り替え、モデルごとに声を変えられる |

## 本番機の構成

`prod/`(compose・Dockerfile・ホストの設定ファイル)と、何も入っていない Debian 13 からの導入手順は実装済みで、[../system/production.md](../system/production.md) にまとめている。ここには、本体の操作の仕組みを選んだ理由と、画面の減光・消灯で決めたことを残す。

### 構成図

点線はまだ作っていないつながり。

```mermaid
flowchart LR
  subgraph Host["ホスト: Debian 13 (iMac 2012)"]
    Cam[(USB / 内蔵カメラ)]
    subgraph Sway["Sway (Wayland コンポジタ)"]
      Chromium["Chromium キオスク<br/>React SPA + 推論 Worker (WASM)"]
    end
    SwaySock[/Sway IPC ソケット/]
    Agent["acs-host<br/>(systemd の path ユニット、root)"]
    Shared[/data/host<br/>requests・state/]
    subgraph Compose["Docker Compose"]
      App["app<br/>Bun + Hono<br/>(ホストのネットワーク)"]
      PG[(PostgreSQL)]
      VV["voicevox<br/>(CPU)"]
    end
  end
  Upstream["上流 API<br/>HTTP + Socket.IO"]

  Cam --> Chromium
  Chromium <-- "HTTP (Hono RPC) / WebSocket<br/>127.0.0.1:3000" --> App
  App --> PG
  App --> VV
  App -- "依頼(名前だけのファイル)" --> Shared
  Shared -- "ファイルができたら" --> Agent
  Agent -- "返事・ログ・更新の進み具合" --> Shared
  Agent -- "更新・再起動・電源オフ" --> Compose
  Agent -. "画面の電源(未実装)" .-> SwaySock
  App <-- "同期 / 送信キュー / 通知" --> Upstream
```

- Redis は作り置きのセリフと音声に使う(2026-12-03 に本番の compose にも足した)。
- 待ち受けるアドレスとその理由は [../system/production.md](../system/production.md) の「待ち受けるアドレス」を参照。

### 読み上げるセリフを LLM で作る(lines モジュール)

実装済み(2026-12-03)。仕組みは [../audio/lines.md](../audio/lines.md) にある。決めたこと:

- 2026-11-27 には「LLM で文を作る案は採らない」と決めていた(本番機の CPU が弱く、読み上げが遅れるため)。2026-12-03 に、**その場では作らず、人がいない間に作り置きする**形にして採ることにした。読み上げの待ち時間は雛形のときと変わらない。
- LLM は app と別のコンテナ(llama.cpp の llama-server、`127.0.0.1:8080`)で動かす。モデルは LiquidAI の LFM2.5-1.2B-JP(GGUF、Q4_K_M)。モデルを決めずに起動し(ルーターモード)、設定 `lines.model` のモデルを app が取得させる。速さは測らずに入れた。
- 全員分 × 状態ごとのセリフを作り、VOICEVOX の音声も作って Redis に置く。使ったら作り直し、作り直せるまでは前のものを使う。Redis・LLM・VOICEVOX のどれが止まっても、状態ごとの雛形を読むだけにする。
- 名前は LLM に渡さず、`{name}` と書かせてサーバーが入れる(名前を言い間違えない、名前をモデルに渡さない)。
- 天気(Open-Meteo)とニュースの見出し(RSS)はキーの要らないものだけを使い、渡す割合と選び方を設定で決める。ニュースは使わない言葉で見出しを外すが、LLM の冗談までは止められないので、設定画面の「試しに作る」で確かめてから割合を決める。
- 作ったセリフは画面に出さない。

### コンテナからホストを操作する(acs-host)

実装済み(2026-12-02)。仕組みは [../system/host-agent.md](../system/host-agent.md)、導入は [../system/production.md](../system/production.md) にある。決めたこと:

- 最初は docker.sock や logind の D-Bus をコンテナに渡す案だったが、更新(compose の pull・up)まで含めると権限が大きくなりすぎるので、**systemd の path ユニット**にした。app は共有のフォルダ(`data/host/requests`)に `<id>.<操作>[.<引数>]` という空のファイルを置くだけで、何をするかはホストの `/usr/local/libexec/acs-host`(root 所有)が決める。返事のフォルダはコンテナに読み取り専用で渡す。
- 操作は `ping`・`volume`・`logs`・`update`・`reboot`・`poweroff` だけ。名前は正規表現で検査し、外れたものは捨てる。
- 更新は `systemd-run` で別のユニット(`acs-update`)にする。app のコンテナが入れ替わっても続く。2026-12-03 に、イメージだけでなく版ごとの `prod/` も入れ替える形に変えた(下の「配布と更新」)。DB は戻さない(退避から手で戻す)。
- 開発環境には acs-host がないので、app に `HOST_AGENT_DIR` を渡さない。画面には「この環境では本体を操作できません」と出る。
- ディスプレイの電源(Sway IPC の `output * power off/on`)は作っていない。足すなら acs-host に操作を 1 つ足し、kiosk ユーザーで `swaymsg` を動かす。

### 画面の減光と消灯

ブラウザの中だけで実装済み(→ [../system/kiosk-operations.md](../system/kiosk-operations.md) の「画面を暗くする・消す(疑似消灯)」)。

- 人がいるかどうかはブラウザが判定する(一定以上の大きさの顔か手が映ったか、画面に触れたか)。
- 消灯は、画面全体を黒で覆う疑似消灯にした。ディスプレイの電源は切らないので host モジュールは要らない。消している間も顔の検出だけは間隔を延ばして続け、人が来たら点ける。
- ディスプレイの電源まで切りたくなったら、`off` になったときに acs-host へ Sway IPC の `output * power off/on` を頼む操作を足す。人が来たことの判定はそのまま使える。

## 上流 API とのミラーと送信キュー

実装済み。全件同期・送信キュー・Socket.IO の通知の仕様は [../server/upstream.md](../server/upstream.md) にまとめている。設計のときに決めたこと:

- 上流から受け取った JSON は、そのまま `members.raw`(jsonb)にも保存する。
- 上流と JSON の形は、設定のテンプレート(`{{key}}` を置いた JSON。旧実装と同じ書き方)で読み書きする。
- 送信待ちのジョブが残っている人は、全件同期や通知で上流の値が届いても手元の状態を優先する。送れたあとの同期でそろえる。
- 上流にある顔ベクトルは `w600k_r50` で作られているので、顔のモデルは変えられない。

## 配布と更新

実装済み。GitHub のリリースで app のイメージを GHCR に push し(`.github/workflows/release.yaml`)、本番機では設定 › 更新のボタンで acs-host が入れ替える。手順は [../system/production.md](../system/production.md) の「更新」、仕組みは [../system/host-agent.md](../system/host-agent.md) の「更新」、CI は [../system/development.md](../system/development.md) を参照。

2026-11-27 には「設定画面からの更新は作らない」と決めていた(app のコンテナにホストの Docker を操作させないため)。2026-12-02 に、app には名前だけのファイルを置かせ、Docker の操作はホストの acs-host だけが行う形にして、設定画面から更新できるようにした。

2026-12-03 に、更新の範囲を広げた。それまでの更新は `.env` の `ACS_VERSION` を書き換えて app のイメージだけを入れ替えていたので、セリフの生成で redis と llm のサービスを足したときに、本番機で `git pull` と `docker compose up -d` を手で行う必要があった。「更新は設定画面だけで済ませたい」という求めに合わせて、次の形にした:

- 版ごとに置く: タグ `v<版>` の `prod/` を `/srv/acs/releases/<版>/` に取り出し、`current` のリンクで動かす版を決める。データと `.env` は `/srv/acs/shared/` に置き、compose の project directory にする。前の版がそのまま残るので、戻すときはリンクを戻して compose し直すだけで済む。
- 版ごとの手順は、その版の `prod/host/install` が持つ(`prepare`・`host`・`up`・`verify`)。acs-host は段取りだけを持つので、新しい版で要る手順(サービス・パッケージ・本体のファイルの追加)は、前の版の acs-host のまま入る。install は acs-host 自身・systemd のユニット・Sway と Chromium の設定・パッケージも入れる。
- 新しい版を動かしてから確かめる(`/api/health` の版・すべてのサービス・入れ替えた acs-host が依頼に答えること)。だめなら前の版の install で本体のファイルを戻し、前の版の compose で動かし直す。イメージの取得は今の版を動かしたまま行う。
- 入れる版は、本番機の側で決めた clone(`/etc/acs/host.env` の `ACS_REPO_DIR`)のタグから取る。app が渡せるのはバージョンの番号だけ。
- ターミナルでの作業は、最初の導入(と 2.0 の置き方からの移し替え)の `prod/host/setup` 1 回だけ。2.0 の acs-host は新しい置き方を知らないので、2.0 からはこの 1 回が要る。
- 採らなかったもの: 毎回 `git pull` した clone の `prod/` でそのまま動かす(書きかけの状態で動き、戻すのも難しい)、Watchtower などの自動更新(本体のファイルやサービスの追加を入れられない)。

## 未決事項

- [ ] 顔の向きの許容(`registration.maxTurn`、初期値 0.25)が実際の運用で厳しすぎないか
- [ ] 実機での確認: Sway + nouveau での表示、WASM 推論の速度(特に `w600k_r50`)、手の検出の精度
- [ ] 起動時の自己診断(旧実装の BootCheck に当たるもの)を残すか、どこまでやるか
- [ ] E2E テストの仕組み(Playwright)をリポジトリに入れるか(今は手元のスクリプトで確かめている。→ [../system/development.md](../system/development.md))
