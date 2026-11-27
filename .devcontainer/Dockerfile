# 開発用ワークスペースのイメージ。本番ホストと同じ Debian 13 (trixie) ベース。
ARG BUN_VERSION=1.4.5

FROM oven/bun:${BUN_VERSION}-debian AS bun

FROM mcr.microsoft.com/devcontainers/base:2-trixie

# Bun は公式イメージからバイナリだけ持ってくる(バージョンは BUN_VERSION で固定)
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx

# DB / Redis の動作確認用クライアント
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        postgresql-client \
        redis-tools \
    && rm -rf /var/lib/apt/lists/*
