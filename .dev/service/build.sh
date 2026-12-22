#!/usr/bin/env bash
# Build Cortex from its source into .dev/bin and .dev/ui/dist.
#
#   build.sh            everything below
#   build.sh go         the hub, the papers service and the command cortex
#   build.sh page       the page the hub serves, with what it is built from
#   build.sh extension  the VS Code extension, .dev/bin/cortex-review.vsix
#
# It needs Go for go, Node with npm for page, and pnpm for extension. VERSION names the version the
# programs say; GOOS and GOARCH build for another system, BIN into another folder. After it: cortex service restart
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
bin="${BIN:-$root/.dev/bin}"
version="${VERSION:-$(git -C "$root" describe --tags --always --dirty 2>/dev/null || echo dev)}"
export CGO_ENABLED=0

need() { command -v "$1" >/dev/null 2>&1 || { echo "build.sh: $1 is not found: $2" >&2; exit 1; }; }

build_go() {
	local go="${GO:-go}" exe="" part module package name flags
	command -v "$go" >/dev/null 2>&1 || go="$HOME/.local/opt/go/bin/go"
	need "$go" "install Go (https://go.dev/dl/), or set GO to it"
	[ "$("$go" env GOOS)" != windows ] || exe=.exe
	mkdir -p "$bin"
	for part in engine:hub:hub engine:cortex:cortex papers:cortex-papers:cortex-papers ${exe:+engine:cortex:cortexw}; do
		IFS=: read -r module package name <<<"$part"
		flags="-s -w -X main.version=$version"
		# The program Windows runs in the background is built without a console window.
		[ "$name" != cortexw ] || flags="$flags -H=windowsgui"
		(cd "$root/.dev/$module" && "$go" build -trimpath -buildvcs=false -ldflags "$flags" -o "$bin/$name$exe" "./cmd/$package")
		echo "built $name$exe"
	done
}

build_page() {
	need npm "install Node 22 or later (https://nodejs.org)"
	"$root/.dev/vendor/pele.sh"
	"$root/.dev/present/part.sh"
	(cd "$root/.dev/ui" && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npm run --silent build >/dev/null)
	echo "built .dev/ui/dist"
}

build_extension() {
	need pnpm "run npm install -g pnpm"
	mkdir -p "$bin"
	(cd "$root/.dev/vscode" && pnpm install --frozen-lockfile --silent && pnpm run --silent package >/dev/null)
	mv "$root/.dev/vscode"/hub-review-*.vsix "$bin/cortex-review.vsix"
	echo "built cortex-review.vsix"
}

case "${1:-all}" in
all) build_go; build_page; build_extension ;;
go) build_go ;;
page) build_page ;;
extension) build_extension ;;
*) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
