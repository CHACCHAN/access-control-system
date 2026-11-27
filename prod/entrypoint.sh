#!/bin/sh
# app コンテナの起動。マイグレーションを流してからサーバーを起動する(prod/Dockerfile の ENTRYPOINT)
set -eu

# モデルは初回起動時にここへ取得する。bind したディレクトリに書けないと取得に失敗し続けるので、先に知らせる
if ! mkdir -p "$MODELS_DIR" 2>/dev/null || [ ! -w "$MODELS_DIR" ]; then
  echo "[entrypoint] MODELS_DIR ($MODELS_DIR) に書き込めません。" >&2
  echo "[entrypoint] ホスト側のディレクトリの所有者を uid $(id -u) にしてください(例: sudo chown -R $(id -u):$(id -g) data/models)" >&2
  exit 1
fi

cd /app/apps/server

echo "[entrypoint] マイグレーションを適用します"
bun run db:deploy

exec bun src/index.ts
