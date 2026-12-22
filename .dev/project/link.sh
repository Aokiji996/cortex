#!/usr/bin/env bash
# Put a project's checkout or worktree into the standard Cortex format: the command `cortex link`, by its earlier name.
# It is written once, for Linux, macOS and Windows, in .dev/engine/internal/workspace.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
exec "${CORTEX_BIN:-$root/.dev/bin/cortex}" link --root "$root" "$@"
