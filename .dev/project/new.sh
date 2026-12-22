#!/usr/bin/env bash
# Start a new Cortex project: the command `cortex new`, by its earlier name.
# It is written once, for Linux, macOS and Windows, in .dev/engine/internal/workspace.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
exec "${CORTEX_BIN:-$root/.dev/bin/cortex}" new --root "$root" "$@"
