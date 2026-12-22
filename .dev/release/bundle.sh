#!/usr/bin/env bash
# Pack what a release adds to the source for one system: the programs, the built page, the VS Code
# extension and OpenSpec. It unpacks at a checkout's top, into folders git does not keep.
#
#   bundle.sh <linux|darwin|windows> <amd64|arm64> <folder>    writes <folder>/cortex-<os>-<arch>.tar.gz
#
# The page and the extension are built once and then taken as they stand; VERSION names the version.
set -euo pipefail

os="${1:?bundle.sh <os> <arch> <folder>}" arch="${2:?bundle.sh <os> <arch> <folder>}"
mkdir -p "${3:?bundle.sh <os> <arch> <folder>}"
out="$(cd "$3" && pwd)"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

[ -f "$root/.dev/ui/dist/index.html" ] || "$root/.dev/service/build.sh" page
[ -f "$root/.dev/bin/cortex-review.vsix" ] || "$root/.dev/service/build.sh" extension
mkdir -p "$stage/.dev/bin/openspec-pkg" "$stage/.dev/ui"
GOOS="$os" GOARCH="$arch" BIN="$stage/.dev/bin" "$root/.dev/service/build.sh" go
cp "$root/.dev/bin/cortex-review.vsix" "$stage/.dev/bin/"
cp -R "$root/.dev/ui/dist" "$stage/.dev/ui/dist"
cp "$root/.dev/release/openspec/package.json" "$root/.dev/release/openspec/package-lock.json" "$stage/.dev/bin/openspec-pkg/"
# No links among them: the archive also unpacks where links cannot be made.
(cd "$stage/.dev/bin/openspec-pkg" && npm ci --omit=dev --ignore-scripts --no-bin-links --no-audit --no-fund --silent)
tar -czf "$out/cortex-$os-$arch.tar.gz" -C "$stage" .dev
echo "packed $out/cortex-$os-$arch.tar.gz"
