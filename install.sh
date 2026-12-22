#!/bin/sh
# Install Cortex on Linux or macOS, or bring it up to date: run it again at any time.
#
#   curl -fsSL https://github.com/Aokiji996/cortex/releases/latest/download/install.sh | sh
#
# What it does: clones Cortex into ~/cortex, unpacks the release's built programs there after
# checking their SHA-256, and runs `cortex setup`, which says every step. It needs no root.
#
#   CORTEX_DIR      where Cortex lies (default: ~/cortex)
#   CORTEX_VERSION  a release's tag (default: the newest)
#   CORTEX_SETUP    flags for `cortex setup`, such as "--no-service" or "--read"
#   CORTEX_SOURCE, CORTEX_BUNDLE   another repository, and a bundle on this disk (for tests)
set -eu

main() {
	repo="https://github.com/${CORTEX_REPO:-Aokiji996/cortex}"
	dir="${CORTEX_DIR:-$HOME/cortex}"
	source="${CORTEX_SOURCE:-$repo}"

	case "$(uname -s)" in
	Linux) os=linux ;;
	Darwin) os=darwin ;;
	*) die "this script is for Linux and macOS; on Windows run install.ps1 in PowerShell" ;;
	esac
	case "$(uname -m)" in
	x86_64 | amd64) arch=amd64 ;;
	arm64 | aarch64) arch=arm64 ;;
	*) die "there is no build for $(uname -m): build it from source (CONTRIBUTING.md)" ;;
	esac
	need git "https://git-scm.com"
	need curl "your system's packages have it"
	need tar "your system's packages have it"
	need node "Node.js 22.20 or later: https://nodejs.org"
	node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 20) ? 0 : 1)' ||
		die "Node.js $(node --version) is too old: 22.20 or later is needed (https://nodejs.org)"

	version="${CORTEX_VERSION:-}"
	if [ -z "$version" ] && [ -z "${CORTEX_BUNDLE:-}" ]; then
		# The page of the newest release leads to its tag; no key and no limit of an API is needed.
		version="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$repo/releases/latest")" || die "$repo has no release that can be reached"
		version="${version##*/}"
	fi

	tmp="$(mktemp -d)"
	trap 'rm -rf "$tmp"' EXIT
	name="cortex-$os-$arch.tar.gz"
	if [ -n "${CORTEX_BUNDLE:-}" ]; then
		cp "$CORTEX_BUNDLE" "$tmp/$name"
	else
		say "downloading Cortex $version for $os-$arch"
		curl -fsSL -o "$tmp/$name" "$repo/releases/download/$version/$name"
		curl -fsSL -o "$tmp/SHA256SUMS" "$repo/releases/download/$version/SHA256SUMS"
		want="$(awk -v n="$name" '$2 == n || $2 == "*" n { print $1 }' "$tmp/SHA256SUMS")"
		if command -v sha256sum >/dev/null 2>&1; then got="$(sha256sum "$tmp/$name")"; else got="$(shasum -a 256 "$tmp/$name")"; fi
		[ -n "$want" ] && [ "$want" = "${got%% *}" ] || die "$name is not the file the release names (its SHA-256 differs): nothing was installed"
	fi

	if [ ! -e "$dir" ]; then
		say "cloning into $dir"
		git clone -q ${version:+--branch "$version"} -c advice.detachedHead=false "$source" "$dir"
	elif [ -d "$dir/.dev" ] && [ -e "$dir/.git" ]; then
		if [ -n "$version" ]; then
			say "bringing $dir to $version"
			git -C "$dir" fetch -q "$source" tag "$version"
			git -C "$dir" merge -q --ff-only "$version" ||
				die "$dir has changes of its own: join them with git -C $dir merge $version, then run this again"
		fi
	else
		die "$dir is there and is no Cortex: name another folder with CORTEX_DIR"
	fi
	tar -xzf "$tmp/$name" -C "$dir"
	# shellcheck disable=SC2086 # the flags are words
	"$dir/.dev/bin/cortex" setup ${CORTEX_SETUP:-}
}

say() { printf '%s\n' "$*"; }
die() {
	printf 'install.sh: %s\n' "$*" >&2
	exit 1
}
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is not here: $2"; }

# Everything stands in main, so a download that breaks off runs nothing.
main
