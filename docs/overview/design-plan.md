# 設計方針と今後の計画

## 概要

ACS2.0 で決めた方針と、まだ作っていない部分(ディスプレイの電源操作と定時再起動)の設計をまとめる。今動いている部分の全体像は [architecture.md](architecture.md)、本番機の導入と更新の手順は [../system/production.md](../system/production.md) を参照。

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
| 上流とのひも付け       | 名前が 1 人ずつだけ一致したら自動でひも付ける。残りは一覧から手で上流のメンバーにまとめる                    |
| 送信の間引き           | 送れずにたまった同じ人の状態の変更は、最後の 1 件だけ送る(設定で全件にもできる)。顔は最後の 1 件だけ         |
| 送信の起こし方         | Redis ではなく、プロセス内のイベントバス(`upstream.enqueued`)で起こす。キオスクは 1 台・1 プロセスのため     |
| 画面の消灯             | ディスプレイの電源は切らず、ブラウザで画面を黒く覆う(疑似消灯)。人が来たら顔か画面に触れたことで点ける       |

## 本番機の構成

`prod/`(compose・Dockerfile・ホストの設定ファイル)と、何も入っていない Debian 13 からの導入手順は実装済みで、[../system/production.md](../system/production.md) にまとめている。ここには、まだ作っていない部分(host モジュール)の設計と、画面の減光・消灯で決めたことを残す。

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
  App <-- "同期 / 送信キュー / 通知" --> Upstream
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

### 画面の減光と消灯

ブラウザの中だけで実装済み(→ [../system/kiosk-operations.md](../system/kiosk-operations.md) の「画面を暗くする・消す(疑似消灯)」)。

- 人がいるかどうかはブラウザが判定する(一定以上の大きさの顔か手が映ったか、画面に触れたか)。
- 消灯は、画面全体を黒で覆う疑似消灯にした。ディスプレイの電源は切らないので host モジュールは要らない。消している間も顔の検出だけは間隔を延ばして続け、人が来たら点ける。
- ディスプレイの電源まで切りたくなったら、`off` になったときに host モジュール(Sway IPC の `output * power off/on`)へ指示を足す。人が来たことの判定はそのまま使える。
- 設定の `system.*`(定時再起動)はまだ何もしない(→ [../settings/settings.md](../settings/settings.md))。

## 上流 API とのミラーと送信キュー

実装済み。全件同期・送信キュー・Socket.IO の通知の仕様は [../server/upstream.md](../server/upstream.md) にまとめている。設計のときに決めたこと:

- 上流から受け取った JSON は、そのまま `members.raw`(jsonb)にも保存する。
- 上流と JSON の形は、設定のテンプレート(`{{key}}` を置いた JSON。旧実装と同じ書き方)で読み書きする。
- 送信待ちのジョブが残っている人は、全件同期や通知で上流の値が届いても手元の状態を優先する。送れたあとの同期でそろえる。
- 上流にある顔ベクトルは `w600k_r50` で作られているので、顔のモデルは変えられない。

## 配布と更新

実装済み。GitHub のリリースで app のイメージを GHCR に push し(`.github/workflows/release.yaml`)、本番機ではターミナルから `prod/compose.yaml` のタグを書き換えて入れ替える。手順は [../system/production.md](../system/production.md) の「更新」、CI は [../system/development.md](../system/development.md) を参照。設定画面からの更新は作らない(2026-11-27 に決定。app のコンテナにホストの Docker を操作させないため)。

## 未決事項

- [ ] 顔の向きの許容(`registration.maxTurn`、初期値 0.25)が実際の運用で厳しすぎないか
- [ ] 実機での確認: Sway + nouveau での表示、WASM 推論の速度(特に `w600k_r50`)、手の検出の精度
- [ ] 起動時の自己診断(旧実装の BootCheck に当たるもの)を残すか、どこまでやるか
- [ ] E2E テストの仕組み(Playwright)をリポジトリに入れるか(今は手元のスクリプトで確かめている。→ [../system/development.md](../system/development.md))
