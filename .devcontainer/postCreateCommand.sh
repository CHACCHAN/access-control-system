#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

# 顔認識のモデルの置き場所。.devcontainer/data は postgres などのために root で作られるので、
# 開発ユーザーが書き込めるディレクトリを先に用意しておく
sudo install -d -o "$(id -u)" -g "$(id -g)" .devcontainer/data/models

bun install
