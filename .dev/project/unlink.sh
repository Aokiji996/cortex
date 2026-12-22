#!/usr/bin/env bash
# Forget the checkout of a worktree that is gone: the command `cortex unlink`, by its earlier name.
# It is written once, for Linux, macOS and Windows, in .dev/engine/internal/workspace.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
exec "${CORTEX_BIN:-$root/.dev/bin/cortex}" unlink --root "$root" "$@"
