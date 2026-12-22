#!/usr/bin/env bash
# Build the component library as a part of the hub's page, into .dev/present/part/dist.
#
# Usage: part.sh
#
# The page (.dev/ui) draws a progress page's component calls with the library's own components
# (.dev/present/components), which are React; the page itself is Preact. So they are built
# apart, with a React of their own, as one script the page loads the first time a page holds a
# call, and the parts that script loads later (Plotly, three.js, Spark). The page's build copies
# what stands in part/dist; git does not keep it, so it is built here.
#
# It needs the small install of part/ alone (part/package.json: React, three.js, Spark, Plotly,
# the image slider, esbuild), never the export side's large one (install.sh). A build that
# already stands for the library and the part as they are committed is left as it is.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
part="$root/.dev/present/part"
# What the part is built from: the library's source, and the part's own files.
sources=(.dev/present/components/src .dev/present/part)

head=""
for s in "${sources[@]}"; do
	head="$head$(git -C "$root" rev-parse "HEAD:$s" 2>/dev/null || echo none) "
done
head="${head% }"
if [ -n "$(git -C "$root" status --porcelain -- "${sources[@]}")" ] || [[ "$head" == *none* ]]; then
	# Changed files among them: the build is of them, so it is never taken as standing.
	head="$head+changes"
fi
stamp="$part/dist/.built-from"
if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$head" ] && [ -f "$part/dist/manifest.json" ]; then
	echo "the page's component part is built"
	exit 0
fi

command -v npm >/dev/null 2>&1 || { echo "part.sh: npm is not found; the component part is built with it" >&2; exit 1; }
(cd "$part" && npm ci --no-audit --no-fund --ignore-scripts --silent && node build.mjs >/dev/null)
[ -f "$part/dist/manifest.json" ] || { echo "part.sh: the build wrote no dist/manifest.json" >&2; exit 1; }
case "$head" in *+changes) ;; *) printf '%s\n' "$head" > "$stamp" ;; esac
echo "the page's component part built from .dev/present/components"
