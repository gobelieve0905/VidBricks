#!/bin/bash
set -eu
base=$(cd "$(dirname "$0")" && pwd)
cd "$HOME"
exec "$base/runtime/node" "$base/agent/bin.mjs" setup
