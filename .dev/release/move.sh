#!/usr/bin/env bash
# move.sh <workspace>: packs a workspace that is installed here, sets it aside, and sets the pack up in
# another folder, as on a new device: the project, its worktree outside the workspace with work that is
# not committed, and one review round. For CI: it renames <workspace> and ~/orca. CORTEX_RUN=1 where
# there is no service, as in a container.
set -euo pipefail
old=${1:?which workspace}
new=$HOME/elsewhere far=$HOME/orca/workspaces/moving/far
tar=tar
# Windows' own tar, which makes links; the one of Git Bash writes copies.
openspec=openspec
if [ -n "${SYSTEMROOT:-}" ]; then tar="$SYSTEMROOT/System32/tar.exe" openspec=openspec.cmd; fi
export GIT_AUTHOR_NAME=move GIT_AUTHOR_EMAIL=move@example.invalid GIT_COMMITTER_NAME=move GIT_COMMITTER_EMAIL=move@example.invalid

"$old/.dev/bin/cortex" new moving --no-orca
git -C "$old/01-projects/moving" worktree add -q -b far "$far"
"$old/.dev/bin/cortex" link "$far"
echo 'not committed' > "$far/note.md"
mkdir "$new"
"$old/.dev/bin/cortex" pack "$new/all.tar.gz"
"$old/.dev/bin/cortex" service remove
mv "$old" "$old-before"
mv "$HOME/orca" "$HOME/orca-before"

(cd "$new" && "$tar" -xzf all.tar.gz)
"$new/cortex/.dev/bin/cortex" setup --no-vscode
if [ -n "${CORTEX_RUN:-}" ]; then
	"$new/cortex/.dev/bin/cortex" run >"$new/run.log" 2>&1 &
	trap 'kill %1' EXIT
	sleep 3
fi
"$new/cortex/.dev/bin/cortex" check
node "$new/cortex/.dev/release/smoke.mjs"
[ "$(cat "$far/note.md")" = 'not committed' ]
[ "$(git -C "$far" status --porcelain)" = '?? note.md' ]
[ "$(git -C "$far" rev-parse --abbrev-ref HEAD)" = far ]
for dir in "$far" "$new/cortex/01-projects/moving"; do
	[ -f "$dir/CLAUDE.md" ] && [ -d "$dir/.claude/preset/presets" ]
	(cd "$dir" && "$new/cortex/.dev/bin/$openspec" list)
done
if grep -q "$old/" "$new/cortex/.mcp.json" "$new/cortex/.codex/config.toml"; then exit 1; fi
"$new/cortex/.dev/bin/cortex" service remove
echo "moved: everything works from $new/cortex"
