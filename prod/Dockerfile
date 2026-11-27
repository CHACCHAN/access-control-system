# syntax=docker/dockerfile:1
#
# 本番の app イメージ。API とビルドしたキオスクの画面を 1 つのコンテナで配信する。
# リポジトリのルートを context にしてビルドする(除外するものはルートの .dockerignore):
#
#   docker build -f prod/Dockerfile --build-arg APP_VERSION=2.0.0 -t acs-app .
#
# ふだんは GitHub のリリースで .github/workflows/release.yaml がビルドして GHCR に push する。
# 手順は docs/system/production.md。

# 開発環境(.devcontainer/Dockerfile)と同じバージョンにそろえる
ARG BUN_VERSION=1.4.5

# ---------------------------------------------------------------------------
# 依存関係の宣言だけを集める。ソースを変えても bun install のキャッシュが効くようにする
FROM oven/bun:${BUN_VERSION}-debian AS manifests
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json ./
COPY apps/server/package.json apps/server/prisma.config.ts apps/server/tsconfig.json apps/server/
# @acs/server の postinstall(prisma generate)がスキーマを読む
COPY apps/server/prisma apps/server/prisma
COPY apps/kiosk/package.json apps/kiosk/
COPY packages/contracts/package.json packages/contracts/
COPY packages/vision/package.json packages/vision/
# prisma.config.ts が DATABASE_URL を読むので、generate のためだけに仮の値を入れる(接続はしない)。
# 本物の値は compose が実行時に渡す
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build

# ---------------------------------------------------------------------------
# キオスクの画面(apps/kiosk/dist)をビルドする
FROM manifests AS kiosk
RUN bun install --frozen-lockfile
COPY packages packages
COPY apps apps
RUN cd apps/kiosk && bun run build

# ---------------------------------------------------------------------------
# サーバーが実行時に使う依存関係だけを入れる(prisma の CLI はマイグレーションに使う)
FROM manifests AS server-deps
RUN bun install --frozen-lockfile --production --filter @acs/server

# ---------------------------------------------------------------------------
FROM oven/bun:${BUN_VERSION}-debian AS runtime

# Prisma のマイグレーション用エンジン(schema-engine)が libssl を使う
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=server-deps /app ./
COPY packages/contracts/src packages/contracts/src
COPY apps/server/src apps/server/src
COPY --from=kiosk /app/apps/kiosk/dist apps/kiosk/dist
COPY --chmod=755 prod/entrypoint.sh /usr/local/bin/acs-entrypoint
# モデルの置き場所。compose ではホストのディレクトリを bind する
RUN mkdir -p /data/models && chown -R bun:bun /data

# 設定画面の「このソフトウェアについて」と /api/health に出るバージョン。リリースのタグから渡す
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION} \
  NODE_ENV=production \
  HOST=127.0.0.1 \
  PORT=3000 \
  KIOSK_DIST_DIR=/app/apps/kiosk/dist \
  MODELS_DIR=/data/models \
  CHECKPOINT_DISABLE=1 \
  PRISMA_HIDE_UPDATE_MESSAGE=1

LABEL org.opencontainers.image.source="https://github.com/CHACCHAN/access-control-system" \
  org.opencontainers.image.description="ACS2.0 在室管理キオスクの app(API と画面)" \
  org.opencontainers.image.licenses="MIT"

# イメージに入っている bun ユーザー(uid 1000)で動かす。MODELS_DIR に bind するディレクトリはこの uid が書けるようにする
USER bun
EXPOSE 3000

# 起動時にマイグレーションを流すので、最初のヘルスチェックまで少し待つ
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD ["bun", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

ENTRYPOINT ["acs-entrypoint"]
