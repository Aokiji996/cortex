#!/usr/bin/env bash
# Build pele, the page's mermaid renderer, from its submodule .dev/vendor/pele.
#
# Usage: pele.sh
#
# The page (.dev/ui) takes pele from this folder, not from npm: its package.json names
# "file:../vendor/pele". The page reads pele's built files, .dev/vendor/pele/dist, which git
# does not keep, so they are built here. A build that already stands for the commit checked
# out in the submodule is left as it is.
#
# To move to another version:
#
#   git -C .dev/vendor/pele fetch --tags && git -C .dev/vendor/pele checkout <tag>
#   .dev/service/build.sh page      (builds pele, then the page)
#   git add -A && git commit
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
pele="$root/.dev/vendor/pele"

case "$(git -C "$root" submodule status .dev/vendor/pele)" in
	-*) git -C "$root" submodule update --init .dev/vendor/pele ;;
esac

head="$(git -C "$pele" rev-parse HEAD)"
if [ -n "$(git -C "$pele" status --porcelain)" ]; then
	# Changed files in the submodule: the build is of them, so it is never taken as standing.
	head="$head+changes"
fi
stamp="$pele/dist/.built-from"
if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$head" ] && [ -f "$pele/dist/esm/lazy.js" ]; then
	echo "pele $(git -C "$pele" describe --tags --always) is built"
	exit 0
fi

command -v npm >/dev/null 2>&1 || { echo "pele.sh: npm is not found; pele is built with it" >&2; exit 1; }
(cd "$pele" && npm ci --no-audit --no-fund --ignore-scripts --silent && npm run --silent build >/dev/null)
[ -f "$pele/dist/esm/lazy.js" ] || { echo "pele.sh: the build wrote no dist/esm/lazy.js" >&2; exit 1; }
case "$head" in *+changes) ;; *) printf '%s\n' "$head" > "$stamp" ;; esac
echo "pele $(git -C "$pele" describe --tags --always) built from its submodule"
