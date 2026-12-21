#!/usr/bin/env bash
set -euo pipefail
QINGTU_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
export CARGO_HOME="$QINGTU_ROOT/.tooling/cargo"
export RUSTUP_HOME="$QINGTU_ROOT/.tooling/rustup"
if [ -d "$QINGTU_ROOT/.tooling/node/bin" ]; then
  export PATH="$QINGTU_ROOT/.tooling/node/bin:$PATH"
fi
if [ -d "$CARGO_HOME/bin" ]; then
  export PATH="$CARGO_HOME/bin:$PATH"
fi
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$CARGO_HOME=/cargo --remap-path-prefix=$RUSTUP_HOME=/rustup --remap-path-prefix=$QINGTU_ROOT=/workspace --remap-path-prefix=$HOME=/user"
