#!/usr/bin/env bash
# Bring the workspace in line with its submodules: .dev/vendor/openspec, .dev/vendor/pstack and
# .dev/vendor/pele.
#
# Usage: sync.sh
#
# The submodules are the only source of what Cortex takes from outside by git. To move to
# another version, check it out in the submodule, run this, and commit:
#
#   git -C .dev/vendor/openspec fetch --tags && git -C .dev/vendor/openspec checkout v2.4.1
#   git -C .dev/vendor/pstack pull
#   git -C .dev/vendor/pele fetch --tags && git -C .dev/vendor/pele checkout 1.13.0
#   .dev/vendor/sync.sh
#   git add -A && git commit
#
# What it does:
#   1. fetches a submodule that is not there yet, at the commit the workspace records
#   2. builds OpenSpec from its submodule and writes the command .dev/bin/openspec
#   3. writes OpenSpec's own skills, commands and workflows for the three CLIs into .claude and
#      .agents, as that version generates them, in place of the ones of the version before
#   4. writes the pstack skills Cortex takes into .dev/library/skill (pstack.py), and builds
#      the schema of the preset every project links (.dev/preset/build.py)
#   5. builds pele, the page's mermaid renderer, from its submodule (pele.sh); the page itself
#      is built by .dev/service/build.sh page
#   6. says whether the command "openspec" of this machine is the same version
#
# It can be run again at any time and changes nothing outside the workspace.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
vendor="$root/.dev/vendor"
cd "$root"

# 1. The submodules. Only one that is not fetched yet is fetched, at the commit the workspace
# records: a submodule that is there keeps the commit checked out in it, which may be a newer one
# that this run is to bring in.
for module in .dev/vendor/openspec .dev/vendor/pstack .dev/vendor/pele; do
	case "$(git submodule status "$module")" in
		-*) git submodule update --init "$module" ;;
	esac
done

# 2. OpenSpec, built where it lies.
if ! command -v pnpm >/dev/null 2>&1; then
	echo "sync.sh: pnpm is not found; OpenSpec is built with it" >&2
	exit 1
fi
(cd "$vendor/openspec" && pnpm install --frozen-lockfile --silent && pnpm run --silent build >/dev/null)
node_bin="$(command -v node)"
mkdir -p "$root/.dev/bin"
cat > "$root/.dev/bin/openspec" <<EOF
#!/bin/sh
# OpenSpec as built from the submodule .dev/vendor/openspec. Written by .dev/vendor/sync.sh.
exec "$node_bin" "$vendor/openspec/bin/openspec.js" "\$@"
EOF
chmod +x "$root/.dev/bin/openspec"
version="$("$root/.dev/bin/openspec" --version)"
echo "openspec $version built from $(git -C "$vendor/openspec" describe --tags --always)"

# 3. OpenSpec's files for the three CLIs: generated in a scratch folder, then put in place of
# the ones of the version before. Only names OpenSpec owns are touched: openspec, openspec-* and opsx.
# From version 2 on, init installs the skills for the whole machine unless it is told
# "--scope project". So that no version can write outside the workspace from here, the run also
# gets a home folder of its own, with a copy of this machine's OpenSpec settings and no telemetry.
scratch="$(mktemp -d)"
scratch_top="$scratch"
trap 'rm -rf "$scratch_top"' EXIT
mkdir -p "$scratch/project" "$scratch/home/.config"
if [ -d "$HOME/.config/openspec" ]; then
	cp -R "$HOME/.config/openspec" "$scratch/home/.config/"
fi
git -C "$scratch/project" init -q
scope=""
case "$("$root/.dev/bin/openspec" init --help 2>/dev/null || true)" in
	*--scope*) scope="--scope project" ;;
esac
# shellcheck disable=SC2086
(cd "$scratch/project" && HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/home/.config" \
	OPENSPEC_TELEMETRY=0 DO_NOT_TRACK=1 \
	"$root/.dev/bin/openspec" init --tools claude,codex,antigravity $scope --no-animation . >/dev/null 2>&1)
scratch_home="$scratch/home"
scratch="$scratch/project"

mkdir -p "$root/.claude/skills" "$root/.claude/commands" "$root/.agents/skills" "$root/.agents/workflows"
find "$root/.claude/skills" "$root/.agents/skills" -mindepth 1 -maxdepth 1 \( -name 'openspec' -o -name 'openspec-*' \) -exec rm -rf {} +
rm -rf "$root/.claude/commands/opsx"
find "$root/.agents/workflows" -mindepth 1 -maxdepth 1 -name 'opsx-*' -exec rm -f {} +
count=0
for tool in .claude/skills .agents/skills; do
	for skill in "$scratch/$tool"/openspec "$scratch/$tool"/openspec-*; do
		[ -e "$skill" ] || [ -L "$skill" ] || continue
		cp -a "$skill" "$root/$tool/"
		count=$((count + 1))
	done
done
if [ -d "$scratch/.claude/commands/opsx" ]; then
	cp -a "$scratch/.claude/commands/opsx" "$root/.claude/commands/"
fi
for flow in "$scratch/.agents/workflows"/opsx-*; do
	[ -e "$flow" ] || continue
	cp -a "$flow" "$root/.agents/workflows/"
done
rmdir "$root/.claude/commands" "$root/.agents/workflows" 2>/dev/null || true
echo "openspec $count skill folders written for the three CLIs"
if [ -n "$(find "$scratch_home" -mindepth 1 -not -path "$scratch_home/.config*" -print -quit)" ]; then
	echo "openspec NOTE: this version's init also wrote into the home folder; here that went to a scratch one and was dropped" >&2
fi
if [ "$count" -eq 0 ]; then
	echo "sync.sh: OpenSpec's init wrote no skill where they are looked for; the CLIs now have none" >&2
	exit 1
fi

# 4. The pstack skills of the library, and the schema of the workspace's preset, which is
# OpenSpec's own schema with Cortex's additions.
python3 "$vendor/pstack.py"
python3 "$root/.dev/preset/build.py"
rm -rf "$vendor/__pycache__" "$root/.dev/preset/__pycache__"

# 5. pele, built where it lies. The page takes it from there.
"$vendor/pele.sh"

# 6. The command agents reach by its name.
if command -v openspec >/dev/null 2>&1; then
	machine="$(openspec --version 2>/dev/null || true)"
	if [ "$machine" = "$version" ]; then
		echo "machine  the command openspec is $machine too"
	else
		echo "machine  WARNING: the command openspec of this machine is $machine, the workspace's is $version." >&2
		echo "         Agents call it by its name and get $machine; the skills written above are $version's." >&2
	fi
else
	echo "machine  WARNING: this machine has no command openspec; agents call it by that name" >&2
fi
