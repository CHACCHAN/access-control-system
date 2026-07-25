#!/usr/bin/env bash
set -e
cd "${WORKSPACE_DIR}"

export CARGO_HOME="/home/vscode/.cargo"
export RUSTUP_HOME="/home/vscode/.rustup"
export BUN_INSTALL="/home/vscode/.bun"
export USER_LOCAL="/home/vscode/.local"
export PATH="$USER_LOCAL/bin:$BUN_INSTALL/bin:$CARGO_HOME/bin:$PATH"

sudo mkdir -p "$RUSTUP_HOME" && sudo chown -R vscode:vscode "$RUSTUP_HOME"
sudo mkdir -p "$CARGO_HOME" && sudo chown -R vscode:vscode "$CARGO_HOME"
sudo mkdir -p "$BUN_INSTALL" && sudo chown -R vscode:vscode "$BUN_INSTALL"
sudo mkdir -p "$USER_LOCAL" && sudo chown -R vscode:vscode "$USER_LOCAL"

# Rustup & wasm-pack
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable

rustup target add wasm32-unknown-unknown
cargo install wasm-pack --locked
cargo install cargo-watch --locked || true
cargo install tauri-cli --version "^2" --locked

# Bun
curl -fsSL https://bun.sh/install | bash

sudo chown -R vscode:vscode \
    "${WORKSPACE_DIR}/node_modules" \
    "${WORKSPACE_DIR}/dist" \
    "${WORKSPACE_DIR}/src-tauri/target"

bun install

# Codex CLI
curl -fsSL https://chatgpt.com/codex/install.sh -o /tmp/install-codex.sh
CODEX_NON_INTERACTIVE=1  sh /tmp/install-codex.sh
rm /tmp/install-codex.sh

echo "export PATH=$PATH" >> /home/vscode/.bashrc