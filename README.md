# access-control-system (ACS2.0)

顔認証とジェスチャーで研究室の在室状態(在室・外出・帰宅)を管理するキオスク。

> 現在 ACS2.0 として全面的に作り直している最中。旧実装(Tauri + Rust, v0.7.x)は [`legacy`](../../tree/legacy) ブランチにある。
> 設計は [docs/architecture.md](docs/architecture.md) を参照。

## 構成

| パス                 | 内容                                                             |
| -------------------- | ---------------------------------------------------------------- |
| `apps/server`        | Bun + Hono(+ Prisma)。API と、ビルド済みのキオスク画面を配信する |
| `apps/kiosk`         | React(Vite)。キオスク画面と設定画面                              |
| `packages/contracts` | サーバーとキオスクで共有する zod スキーマ                        |
| `packages/vision`    | ブラウザ内の推論(onnxruntime-web)                                |
| `.devcontainer/`     | 開発環境(workspace + PostgreSQL + Redis + VOICEVOX)              |
| `prod/`              | 本番用の compose とホスト設定(これから作る)                      |

## 開発

VS Code + Dev Containers 拡張機能で、このフォルダを **Reopen in Container** で開く。初回はコンテナ作成後に `bun install` が自動で走る。

```bash
bun run dev        # サーバー(:3000)とキオスク(:5173)を同時に起動
bun run typecheck  # 全パッケージの型チェック
bun run lint       # Biome による lint / format チェック
bun run format     # Biome で自動修正
bun run test       # テスト
bun run db:migrate # Prisma のスキーマ変更からマイグレーションを作って DB に当てる
```

初回は `bun run db:migrate` で DB を作ってから `bun run dev` する。

ブラウザで http://localhost:5173 を開く(設定画面は `/settings`)。`/api` へのリクエストは Vite がサーバーへ中継する。

コンテナ内からは各サービスに次の名前でつながる(接続先は env で渡している)。

| サービス   | 接続先                                                   |
| ---------- | -------------------------------------------------------- |
| PostgreSQL | `postgresql://acs:acs@postgres:5432/acs`(`DATABASE_URL`) |
| Redis      | `redis://redis:6379`(`REDIS_URL`)                        |
| VOICEVOX   | `http://voicevox:50021`(`VOICEVOX_URL`)                  |

## ライセンス

[MIT](LICENSE)
