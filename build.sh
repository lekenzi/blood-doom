#!/bin/sh
# Builds docs/doom.wasm. Needs Blood, and LLVM plus LLD from Homebrew.
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:/opt/homebrew/opt/llvm/bin:/opt/homebrew/opt/lld/bin:$PATH"
blood check .
blood build doom.root -o docs/doom.wasm --emit cdylib --target wasm32-unknown-unknown
ls -l docs/doom.wasm
