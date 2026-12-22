#!/usr/bin/env bash
# Install what the export, the check and the tests of .dev/present run on.
#
# Usage: install.sh
#
# About 1.1 GB of Node packages (the site's builder, the diagram tools, the test runner) go into
# .dev/present/node_modules, out of git, exactly as package-lock.json names them. The hub's
# build does not need them: the page's component part has a small install of its own (part.sh).
# An install that stands for the lock as it is now is left as it is.
#
# It needs Node 24 or newer. The diagram pictures and the tests also need Chrome, at
# /usr/bin/google-chrome or where PRESENT_CHROME names it.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

command -v node >/dev/null 2>&1 || { echo "install.sh: node is not found; .dev/present needs Node 24 or newer" >&2; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "install.sh: npm is not found" >&2; exit 1; }
major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 24 ]; then
	echo "install.sh: Node $(node -v) is too old; .dev/present needs Node 24 or newer" >&2
	exit 1
fi

want="$(cat "$here/package-lock.json" "$here/package.json" "$here/components/package.json" "$here/site/package.json" | sha256sum | cut -d' ' -f1)"
stamp="$here/node_modules/.installed-from"
if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$want" ]; then
	echo "the packages of .dev/present are installed"
	exit 0
fi

echo "installing the packages of .dev/present (about 1.1 GB, once)"
(cd "$here" && npm ci --no-audit --no-fund --silent)
printf '%s\n' "$want" > "$stamp"
echo "the packages of .dev/present are installed"
