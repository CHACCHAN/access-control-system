# 設計方針と今後の計画

## 概要

ACS2.0 で決めた方針と、まだ作っていない部分(上流 API との同期、画面の電源操作と減光)の設計をまとめる。今動いている部分の全体像は [architecture.md](architecture.md)、本番機の導入と更新の手順は [../system/production.md](../system/production.md) を参照。

> この文書の「未実装」「計画」とある部分はコードがまだない。作るときにこの文書を更新し、決まったことを各分野の文書へ移す。

## 決定事項

| 項目                   | 決定                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| 言語                   | TypeScript のみ                                                                                              |
| バックエンド           | Bun + Hono + Prisma(モジュラモノリス)                                                                        |
| フロントエンド         | React(Vite)                                                                                                  |
| データ                 | PostgreSQL(設定・ミラー・履歴・送信キュー)、Redis(一時状態・pub/sub・キャッシュ。今はまだ使っていない)       |
| 読み上げ               | VOICEVOX Engine 公式コンテナ(CPU 版)。読み上げる文は状態ごとの雛形を設定で書く。LLM で文を作る案は採らない   |
| 推論                   | ブラウザ内で WASM による CPU 推論(onnxruntime-web、Web Worker)。GPU は画面表示専用                           |
| 実行基盤               | Docker Compose(サーバー側のみ: app・PostgreSQL・VOICEVOX)。Chromium はホストで動かす                         |
| 本番のネットワーク     | app はホストのネットワークで動かし、`127.0.0.1` でだけ待ち受ける。DB と VOICEVOX もホストの `127.0.0.1` だけ |
| ホスト                 | Debian 13 最小構成(デスクトップ環境なし)+ Sway + Chromium キオスクモード                                     |
| 上流 API               | 引き続き正本として使う。ローカルの PostgreSQL にミラーし、書き込みは送信キュー経由                           |
| 上流が止まっているとき | 書き込みはキューにため、復旧後に送り直す                                                                     |
| 設定                   | **ハードコードしない。基本すべて設定画面から変更できる**                                                     |
| 固定の文字             | ステータス行の「CPU」「メモリ」、設定ボタン、設定画面の操作の文などは固定のままにする(設定にしない)          |
| 設定画面へのアクセス   | キオスク本体からのみ。パスワードなし(研究室メンバーだけが使う前提)                                           |
| 台数                   | キオスクは 1 台のみ(今後も増やさない)                                                                        |
| 本人確認               | 1 人ずつ。複数の顔を照合はするが、確認画面は 1 人分だけ出し、別の人が来たら切り替える                        |
| 廃止した機能           | 外部サイト表示                                                                                               |
| レジストリ             | GHCR。GitHub のリリースで自動ビルド                                                                          |
| 更新                   | ターミナルで compose のイメージのタグを書き換えて入れ替える。設定画面からの更新は作らない                    |
| メンバーの手での操作   | 一覧のメンバーを押して状態を変えられる。この端末だけのメンバーは、そこで名前の変更・削除もできる             |

## 本番機の構成

`prod/`(compose・Dockerfile・ホストの設定ファイル)と、何も入っていない Debian 13 からの導入手順は実装済みで、[../system/production.md](../system/production.md) にまとめている。ここには、まだ作っていない部分(host モジュールと画面の減光・消灯)の設計を残す。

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
    DBus[/システム D-Bus<br/>logind・systemd/]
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
  App -. "画面の点灯・消灯" .-> SwaySock
  App -. "再起動・電源断" .-> DBus
  App <-. "同期 / 送信キュー / 受信" .-> Upstream
```

- Redis は開発環境にだけある。コードが使うようになったら本番の compose にも足す。
- 待ち受けるアドレスとその理由は [../system/production.md](../system/production.md) の「待ち受けるアドレス」を参照。

### コンテナからホストを操作する(host モジュール、未実装)

| 操作             | 手段                                                                  | コンテナへのマウント                                                                                                 |
| ---------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 画面の点灯・消灯 | Sway IPC(`output * power off/on`)                                     | `$XDG_RUNTIME_DIR` のディレクトリごと(ソケット名 `sway-ipc.<uid>.<pid>.sock` は起動のたびに変わるため、app 側で探す) |
| 再起動・電源断   | logind の D-Bus(`org.freedesktop.login1.Manager.Reboot` / `PowerOff`) | `/run/dbus/system_bus_socket`                                                                                        |

- 実行先を `sway` / `mock` で切り替えられるようにする(開発中は `mock`)。
- Sway のソケットはユーザー権限で守られているので、app コンテナの uid/gid をキオスク用ユーザーとそろえる。今の手順では app はイメージの `bun`(uid 1000)で動き、`kiosk` は管理用のユーザーのあとに作るので uid 1001 になる。作るときに compose の `user:` と `data/models` の所有者をそろえる。
- logind の操作は polkit のルールで、キオスク用ユーザーにだけ許可する。
- 追加で要るホストの設定ファイル(polkit のルールなど)は `prod/host/` に足し、[../system/production.md](../system/production.md) の手順に加える。

### 画面の減光と消灯(未実装)

- 人がいるかどうかの判定はブラウザが行う(顔が映っているか、画面に触れたか)。暗くする・消す・点けるの指示は host モジュールに出す。
- 画面が消えている間もカメラと顔検出は低い頻度で動かし続け、顔が映ったら画面を点ける。
- 設定の `display.*`(暗くするまでの時間・暗さ・消すまでの時間)と `system.*`(定時再起動)はすでに設定画面にあるが、まだ何もしない(→ [../settings/settings.md](../settings/settings.md))。

## 上流 API とのミラーと送信キュー(未実装)

メンバーと在室状態の正本は、研究室の外部サーバー(上流 API)が持っている。ACS2.0 はそれをローカルにミラーし、上流が止まっていてもキオスクが動き続けるようにする。今はキオスクで追加したメンバーだけで動いている(`Member.upstreamId` は空)。

```mermaid
sequenceDiagram
  participant K as キオスク
  participant A as attendance
  participant O as outbox (PostgreSQL)
  participant U as upstream
  participant UP as 上流 API

  K->>A: 状態変更(在室 → 外出)
  A->>A: ミラーを更新し、履歴を保存
  A->>O: 送信ジョブを登録(同じトランザクション)
  A-->>K: すぐに完了と返す
  U->>O: 送信待ちのジョブを取り出す
  U->>UP: POST
  alt 成功
    U->>O: done にする
  else 失敗・タイムアウト
    U->>O: 待ち時間を延ばして再試行を予約する
  end
```

- **生データも保存する**: 上流から受け取った JSON は、そのまま `raw`(jsonb)として保存する。項目名の対応表から計算した列も一緒に保存する。対応表を直したときは、上流に問い合わせ直さず `raw` から計算し直せる。
- **対応表は設定で編集する**: 旧実装のテンプレート(`{{key}}` を使った置き換え)の考え方を引き継ぐ。読む方向(上流のデータ → ミラー)にも、書く方向(送信の body)にも使う。状態の値の対応は設定の `status.upstreamValues` に用意してある。
- **送信キューの順序**: 同じメンバーのジョブは登録順に送る。
- **衝突の扱い**: 送信待ちのジョブが残っているメンバーについては、全件同期で上流の値が届いても**ローカルの値を優先する**。送信が終わったあとの同期でそろえる。
- **ジョブの起こし方**: ジョブを登録したら Redis の pub/sub で送信処理を起こす。Redis が使えないときのために、一定間隔で取り出しにも行く。
- **見える化**: 送信待ちの件数、最後に同期できた時刻、上流への接続状態を、キオスクの画面と設定画面に出す。
- 受信: 上流の Socket.IO(`statusUpdated`)で、ほかの端末からの変更を受け取る。
- 顔ベクトル: 上流にある顔ベクトルは `w600k_r50` で作られているので、顔のモデルは変えられない。キオスクで登録した顔も上流へ送る(`apps/server/src/modules/face/service.ts` と `attendance/service.ts` に、送信キューに積む場所の印がある)。
- 今の設定画面にある `upstream.*` のうち、`membersEndpoint` / `apiToken` / `requestTimeoutMs` は画面下の「上流 API」の到達確認だけに使っている。

## 配布と更新

実装済み。GitHub のリリースで app のイメージを GHCR に push し(`.github/workflows/release.yaml`)、本番機ではターミナルから `prod/compose.yaml` のタグを書き換えて入れ替える。手順は [../system/production.md](../system/production.md) の「更新」、CI は [../system/development.md](../system/development.md) を参照。設定画面からの更新は作らない(2026-11-27 に決定。app のコンテナにホストの Docker を操作させないため)。

## 未決事項

- [ ] キオスクで追加したメンバー(`upstreamId` が空)を、上流とつなぐときにどう対応付けるか(名前で突き合わせる、設定画面で手で選ぶ、など)
- [ ] 送信キューで、同じメンバーの連続した状態変更を最後の 1 件にまとめて送るか、全件送るか(上流が履歴を持っているかによる)
- [ ] 顔の向きの許容(`registration.maxTurn`、初期値 0.25)が実際の運用で厳しすぎないか
- [ ] 実機での確認: Sway + nouveau での表示、WASM 推論の速度(特に `w600k_r50`)、手の検出の精度
- [ ] 起動時の自己診断(旧実装の BootCheck に当たるもの)を残すか、どこまでやるか
- [ ] E2E テストの仕組み(Playwright)をリポジトリに入れるか(今は手元のスクリプトで確かめている。→ [../system/development.md](../system/development.md))
