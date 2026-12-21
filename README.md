<p align="center">
  <img src="docs/ui/acs-logo-banner.png" alt="ACS — Access Control System" width="100%" />
</p>

# access-control-system (ACS2.0)

顔認証とジェスチャーで研究室の在室状態(在室・外出・帰宅)を管理するキオスク。カメラの前に立った人を顔で見分けて名前で呼び、確認画面のボタンか手の形(グー・チョキ・パー)で状態を記録する。

ACS2.0 は旧実装(Tauri + Rust のデスクトップアプリ、v0.7.x)を TypeScript だけで作り直したもの。旧実装は [`legacy`](../../tree/legacy) ブランチにある。

## 技術スタック

- **サーバー**: Bun + Hono + Prisma 7(PostgreSQL)。モジュラモノリス
- **キオスク画面**: React 19 + Vite + Tailwind CSS v4。デザインは青焼き(cyanotype)
- **推論**: ブラウザの Web Worker で onnxruntime-web(WASM)。CPU のみ
  - 顔: SCRFD(`det_10g`)→ 106 点(`2d106det`)→ ArcFace 512 次元(`w600k_r50`)。InsightFace の buffalo_l
  - 手: MediaPipe の手のひら検出 + 21 点(OpenCV Zoo の ONNX 版)
- **読み上げ**: VOICEVOX Engine(コンテナ)。効果音は Web Audio でその場で合成
- **共有の型**: zod スキーマ(`packages/contracts`)。設定画面もここから自動で組み立てる
- **上流 API**: メンバーと在室状態の正本(研究室のポータル)。サーバーが PostgreSQL にミラーし、状態の変更と顔は送信キューから送り、ほかの端末での変更は Socket.IO で受け取る

## 開発環境のセットアップ

[Dev Containers](https://containers.dev/) を前提にしている。VS Code と Dev Containers 拡張機能があれば、環境はコンテナが用意する。

1. このリポジトリを clone し、VS Code で開く。
2. コマンドパレット(`Ctrl+Shift+P`)から **Dev Containers: Reopen in Container** を実行する。初回はイメージのビルドに数分かかる。
3. コンテナができると `bun install` が自動で走る(`.devcontainer/postCreateCommand.sh`)。
4. DB を作ってから起動する。

```bash
bun run db:migrate   # Prisma のスキーマから DB を作る(初回とスキーマを変えたとき)
bun run dev          # サーバー(:3000)とキオスク(:5173)を同時に起動
```

ブラウザで http://localhost:5173 を開く。`/kiosk` が待ち受け、`/register` が顔の登録、`/settings` が設定。`/api` へのリクエストは Vite がサーバーへ中継する。

初回の起動では、サーバーが顔のモデル(InsightFace の buffalo_l、約 289 MB の zip から必要な 3 つ)と手のモデル(約 8 MB)をインターネットから取得し、`.devcontainer/data/models` に保存する。取得が終わるまで、キオスクのカメラ映像の左下に「顔認識の準備をしています」と出る。

コンテナの中からは、各サービスに次の名前でつながる(接続先は env で渡している)。データはすべて `.devcontainer/data/` に bind mount され、git の対象外。

| サービス   | 接続先                                                   |
| ---------- | -------------------------------------------------------- |
| PostgreSQL | `postgresql://acs:acs@postgres:5432/acs`(`DATABASE_URL`) |
| Redis      | `redis://redis:6379`(`REDIS_URL`)                        |
| VOICEVOX   | `http://voicevox:50021`(`VOICEVOX_URL`)                  |

## コマンド

```bash
bun run dev            # サーバーとキオスクを同時に起動
bun run typecheck      # 全パッケージの型チェック
bun run lint           # Biome による lint / format のチェック
bun run format         # Biome で自動修正
bun run test           # テスト
bun run db:migrate     # スキーマの変更からマイグレーションを作って DB に当てる
bun run docs:settings  # docs/settings/settings.md の設定項目の一覧を作り直す
```

## ディレクトリ構成

```
access-control-system/
├── apps/
│   ├── server/       # Bun + Hono + Prisma。API、モデルの取得と配信、VOICEVOX への中継
│   └── kiosk/        # React。待ち受け・本人確認・顔の登録・設定の画面と、推論 Worker
├── packages/
│   ├── contracts/    # サーバーとキオスクで共有する zod スキーマ(設定・API・イベント)
│   └── vision/       # 推論の前処理・後処理と onnxruntime-web のエンジン
├── prod/             # 本番の compose・app の Dockerfile・ホスト(Sway / Chromium)の設定
├── docs/             # 仕様書
├── .github/          # CI と、リリースで GHCR にイメージを push するワークフロー
└── .devcontainer/    # 開発環境(workspace + PostgreSQL + Redis + VOICEVOX)
```

## 本番機への導入

本番機(iMac 2012)には Debian 13 を入れ、サーバー側(app・PostgreSQL・Redis・VOICEVOX・LLM)を `prod/compose.yaml` で動かし、画面はホストの Chromium が Sway の上でキオスクモードで出す。app のイメージは GitHub のリリースを公開すると GHCR(`ghcr.io/chacchan/access-control-system:<版>`)に push される。

導入は、リポジトリを clone して `sudo prod/host/setup` を 1 回動かすだけ。そのあとの更新は、設定 › 更新のボタンで行う(リリースの `prod/` ごと入れ替わり、動かなければ前の版に戻る)。何も入っていない Debian 13 からの導入、更新、DB の退避は [docs/system/production.md](docs/system/production.md) にまとめている。

## ドキュメント

仕様書は [docs/](docs/index.md) にある(分野ごとにディレクトリを分けている)。全体像は [docs/overview/architecture.md](docs/overview/architecture.md)、上流 API との連携は [docs/server/upstream.md](docs/server/upstream.md)、まだ作っていない部分(画面の電源操作)の設計は [docs/overview/design-plan.md](docs/overview/design-plan.md) を参照。

## ライセンス

MIT License([LICENSE](LICENSE))。作成者: 中山裕哉(24G3102)
