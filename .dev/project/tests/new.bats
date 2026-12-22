#!/usr/bin/env bats
# Tests of new.sh and link.sh. Each test runs a copy of the scripts in a temporary workspace, with
# a Codex config of its own (CODEX_HOME) and --no-orca: nothing of this machine's workspace, of
# Orca or of the home folder is touched. Run: bats .dev/project/tests/

setup() {
	here="$(cd "$BATS_TEST_DIRNAME/../../.." && pwd)"
	# OpenSpec as the workspace builds it (.dev/vendor/sync.sh), or the one OPENSPEC names. The
	# machine's own command may be a version without presets outside the workspace.
	openspec="${OPENSPEC:-$here/.dev/bin/openspec}"
	[ -x "$openspec" ] || openspec="$(command -v openspec || true)"
	[ -n "$openspec" ] || skip "no openspec on this machine"
	if (cd "$BATS_TEST_TMPDIR" && "$openspec" preset add 2>&1) | grep -q "unknown command"; then
		skip "this openspec has no presets: run .dev/vendor/sync.sh, or set OPENSPEC"
	fi
	# The real path: macOS's temporary folder lies behind a link, and cortex writes where a link leads.
	ws="$(cd "$BATS_TEST_TMPDIR" && pwd -P)/ws"
	mkdir -p "$ws/.dev/bin" "$ws/.agents/skills" "$ws/.claude" "$ws/.codex" "$ws/.ckpts" "$ws/.data" "$BATS_TEST_TMPDIR/codex"
	cp -r "$here/.dev/project" "$here/.dev/preset" "$ws/.dev/"
	ln -s "$openspec" "$ws/.dev/bin/openspec"
	# The command the scripts are: the one built here (.dev/service/build.sh go), or the one CORTEX_BIN names.
	export CORTEX_BIN="${CORTEX_BIN:-$here/.dev/bin/cortex}"
	[ -x "$CORTEX_BIN" ] || skip "no .dev/bin/cortex: run .dev/service/build.sh go"
	echo "# rules" > "$ws/CLAUDE.md"
	echo "# rules" > "$ws/AGENTS.md"
	echo "{}" > "$ws/.mcp.json"
	: > "$BATS_TEST_TMPDIR/codex/config.toml"
	export CODEX_HOME="$BATS_TEST_TMPDIR/codex" OPENSPEC_TELEMETRY=0 DO_NOT_TRACK=1
	export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
}

@test "--paper makes a paper in 03-present" {
	run "$ws/.dev/project/new.sh" iccv --paper --no-orca
	[ "$status" -eq 0 ]
	p="$ws/03-present/iccv"
	[ -d "$p/.git" ]
	[ -f "$p/openspec/config.yaml" ]
	grep -q 'use: \[paper\]' "$p/openspec/config.yaml"
	# The paper's folder is empty but for what git needs: no template is put there.
	[ "$(ls -A "$p/openspec/paper")" = ".gitkeep" ]
	# The links to the workspace, and nothing of a research project.
	[ -L "$p/CLAUDE.md" ] && [ -L "$p/.claude" ] && [ -L "$p/.mcp.json" ] && [ -d "$p/.agents" ]
	[ ! -e "$p/exps" ] && [ ! -e "$p/logs" ] && [ ! -e "$p/ckpts" ] && [ ! -e "$p/.data" ] && [ ! -e "$p/.ckpts" ]
	[ ! -e "$ws/00-brain" ]
	[ ! -e "$ws/01-projects/iccv" ]
	# Its .gitignore leaves out LaTeX's build files and keeps PDFs.
	grep -qx '\*.aux' "$p/.gitignore"
	! grep -q '^\*\.pdf' "$p/.gitignore"
	echo x > "$p/openspec/paper/main.pdf"; echo x > "$p/openspec/paper/main.aux"
	[ "$(git -C "$p" status --porcelain)" = "?? openspec/paper/main.pdf" ]
	# One commit, and nothing left to commit but that trial file.
	[ "$(git -C "$p" log --format=%s)" = "Start iccv in the Cortex paper format" ]
}

@test "a name is taken in either folder" {
	"$ws/.dev/project/new.sh" one --paper --no-orca
	run "$ws/.dev/project/new.sh" one --no-orca
	[ "$status" -eq 1 ]
	[[ "$output" == *"03-present/one is already there"* ]]
	[ ! -e "$ws/01-projects/one" ]
	"$ws/.dev/project/new.sh" two --no-orca
	run "$ws/.dev/project/new.sh" two --paper --no-orca
	[ "$status" -eq 1 ]
	[[ "$output" == *"01-projects/two is already there"* ]]
	[ ! -e "$ws/03-present/two" ]
}

@test "--python does not go with --paper" {
	run "$ws/.dev/project/new.sh" three --paper --python 3.12 --no-orca
	[ "$status" -eq 1 ]
	[ ! -e "$ws/03-present/three" ]
}

@test "without --paper it makes a research project as before" {
	run "$ws/.dev/project/new.sh" depth --no-orca
	[ "$status" -eq 0 ]
	p="$ws/01-projects/depth"
	grep -q 'use: \[research\]' "$p/openspec/config.yaml"
	# The preset by a path that holds on every machine, in every checkout.
	grep -q 'path: \.\./\.claude/preset$' "$p/openspec/config.yaml"
	[ -z "$(grep "$ws" "$p/openspec/config.yaml")" ]
	[ -d "$p/openspec/../.claude/preset/presets" ]
	for d in specs/method specs/code related ideas experiments; do [ -f "$p/openspec/$d/.gitkeep" ]; done
	[ -f "$p/exps/.gitkeep" ] && [ -f "$p/logs/.gitkeep" ] && [ -f "$p/ckpts/.gitkeep" ]
	[ -L "$p/.data" ] && [ -L "$p/.ckpts" ]
	[ "$(readlink "$ws/00-brain/01-project/depth")" = "$p/openspec" ]
	[ ! -e "$p/openspec/paper" ]
	cmp "$p/.gitignore" "$ws/.dev/project/gitignore"
	[ "$(git -C "$p" log --format=%s)" = "Start depth in the Cortex project format" ]
	[ -z "$(git -C "$p" status --porcelain)" ]
}

@test "link.sh gives a paper's worktree no run folders" {
	"$ws/.dev/project/new.sh" iccv --paper --no-orca
	"$ws/.dev/project/new.sh" depth --no-orca
	git -C "$ws/03-present/iccv" worktree add -q -b write "$BATS_TEST_TMPDIR/wt-paper"
	git -C "$ws/01-projects/depth" worktree add -q -b head "$BATS_TEST_TMPDIR/wt-research"
	run "$ws/.dev/project/link.sh" "$BATS_TEST_TMPDIR/wt-paper"
	[ "$status" -eq 0 ]
	[ -L "$BATS_TEST_TMPDIR/wt-paper/.claude" ] && [ -d "$BATS_TEST_TMPDIR/wt-paper/.agents" ]
	[ ! -e "$BATS_TEST_TMPDIR/wt-paper/exps" ] && [ ! -e "$BATS_TEST_TMPDIR/wt-paper/.data" ]
	[ -z "$(git -C "$BATS_TEST_TMPDIR/wt-paper" status --porcelain)" ]
	run "$ws/.dev/project/link.sh" "$BATS_TEST_TMPDIR/wt-research"
	[ "$status" -eq 0 ]
	[ -d "$BATS_TEST_TMPDIR/wt-research/exps" ] && [ -L "$BATS_TEST_TMPDIR/wt-research/.data" ]
	# Only the temporary Codex config was written.
	grep -q "wt-paper" "$CODEX_HOME/config.toml"
}

@test "--no-vault makes a research project with no link in the vault" {
	run "$ws/.dev/project/new.sh" library --no-vault --no-orca
	[ "$status" -eq 0 ]
	[ -d "$ws/01-projects/library/.git" ]
	[ -d "$ws/01-projects/library/exps" ]
	[ ! -e "$ws/00-brain/01-project/library" ] && [ ! -L "$ws/00-brain/01-project/library" ]
}

@test "--progress makes the progress pages in 03-present" {
	run "$ws/.dev/project/new.sh" progress --progress --no-orca
	[ "$status" -eq 0 ]
	p="$ws/03-present/progress"
	[ -d "$p/.git" ]
	# Stock OpenSpec with no preset, and the pages' folder, empty but for what git needs.
	[ -f "$p/openspec/config.yaml" ]
	! grep -q '^presets:' "$p/openspec/config.yaml"
	! grep -Eq 'use: \[(paper|research)\]' "$p/openspec/config.yaml"
	[ -d "$p/openspec/specs" ] && [ -d "$p/openspec/changes" ]
	[ "$(ls -A "$p/openspec/progress")" = ".gitkeep" ]
	[ ! -e "$p/openspec/paper" ]
	# The media folder: a real folder in the main checkout, empty, and not in git.
	[ -d "$p/media" ] && [ ! -L "$p/media" ] && [ -z "$(ls -A "$p/media")" ]
	# The links to the workspace, and nothing of a research project.
	[ -L "$p/CLAUDE.md" ] && [ -L "$p/.claude" ] && [ -L "$p/.mcp.json" ] && [ -d "$p/.agents" ]
	[ ! -e "$p/exps" ] && [ ! -e "$p/logs" ] && [ ! -e "$p/ckpts" ] && [ ! -e "$p/.data" ] && [ ! -e "$p/.ckpts" ]
	[ ! -e "$ws/00-brain" ]
	[ ! -e "$ws/01-projects/progress" ]
	cmp "$p/.gitignore" "$ws/.dev/project/gitignore-progress"
	grep -q '^# progress$' "$p/README.md"
	grep -q 'openspec/progress/<project>/<yy-mm-dd>.md' "$p/README.md"
	# One commit, and nothing left to commit: a media file is not git's, a page is.
	[ "$(git -C "$p" log --format=%s)" = "Start progress in the Cortex progress format" ]
	[ -z "$(git -C "$p" status --porcelain)" ]
	mkdir -p "$p/media/depth" "$p/openspec/progress/depth"
	echo x > "$p/media/depth/scene.spz"; echo "# Week" > "$p/openspec/progress/depth/26-12-21.md"
	[ "$(git -C "$p" status --porcelain -uall)" = "?? openspec/progress/depth/26-12-21.md" ]
	! git -C "$p" ls-files | grep -q '^media'
}

@test "--progress goes with neither --paper nor --python" {
	run "$ws/.dev/project/new.sh" three --progress --paper --no-orca
	[ "$status" -eq 1 ]
	[[ "$output" == *"--progress does not go with --paper"* ]]
	run "$ws/.dev/project/new.sh" three --progress --python 3.12 --no-orca
	[ "$status" -eq 1 ]
	[[ "$output" == *"--python does not go with --progress"* ]]
	[ ! -e "$ws/03-present/three" ] && [ ! -e "$ws/01-projects/three" ]
}

@test "--progress refuses a name that is taken, and its name is then taken" {
	"$ws/.dev/project/new.sh" one --paper --no-orca
	run "$ws/.dev/project/new.sh" one --progress --no-orca
	[ "$status" -eq 1 ]
	[[ "$output" == *"03-present/one is already there"* ]]
	[ ! -e "$ws/03-present/one/media" ]
	"$ws/.dev/project/new.sh" progress --progress --no-orca
	run "$ws/.dev/project/new.sh" progress --no-orca
	[ "$status" -eq 1 ]
	[[ "$output" == *"03-present/progress is already there"* ]]
	[ ! -e "$ws/01-projects/progress" ]
}

@test "link.sh links the media folder into a worktree of the progress pages" {
	"$ws/.dev/project/new.sh" progress --progress --no-orca
	p="$ws/03-present/progress"
	wt="$BATS_TEST_TMPDIR/wt-progress"
	git -C "$p" worktree add -q -b depth-week "$wt"
	[ ! -e "$wt/media" ]
	run "$ws/.dev/project/link.sh" "$wt"
	[ "$status" -eq 0 ]
	[[ "$output" == *"linked   media -> "* ]]
	# The link names the main checkout's own folder, by its full path.
	[ -L "$wt/media" ]
	[ "$(readlink "$wt/media")" = "$(cd "$p" && pwd -P)/media" ]
	[ "$(cd "$wt/media" && pwd -P)" = "$(cd "$p/media" && pwd -P)" ]
	[ -L "$wt/.claude" ] && [ -d "$wt/.agents" ]
	[ ! -e "$wt/exps" ] && [ ! -e "$wt/.data" ]
	# A file put into the main checkout's folder is seen from the worktree, and one put there
	# through the worktree lies in the main checkout; git lists neither, the link neither.
	mkdir -p "$p/media/depth"
	echo scene > "$p/media/depth/scene.spz"
	[ "$(cat "$wt/media/depth/scene.spz")" = "scene" ]
	echo clip > "$wt/media/depth/clip.mp4"
	[ -f "$p/media/depth/clip.mp4" ]
	[ -z "$(git -C "$wt" status --porcelain -uall)" ]
	[ -z "$(git -C "$p" status --porcelain -uall)" ]
	# A page written in the worktree is git's.
	mkdir -p "$wt/openspec/progress/depth"
	echo "# Week" > "$wt/openspec/progress/depth/26-12-21.md"
	[ "$(git -C "$wt" status --porcelain -uall)" = "?? openspec/progress/depth/26-12-21.md" ]
	# The main checkout keeps its real folder when link.sh runs on it.
	run "$ws/.dev/project/link.sh" "$p"
	[ "$status" -eq 0 ]
	[[ "$output" != *"media"* ]]
	[ -d "$p/media" ] && [ ! -L "$p/media" ]
}

@test "link.sh run again on a worktree of the progress pages changes nothing" {
	"$ws/.dev/project/new.sh" progress --progress --no-orca
	p="$ws/03-present/progress"
	wt="$BATS_TEST_TMPDIR/wt-progress"
	git -C "$p" worktree add -q -b depth-week "$wt"
	"$ws/.dev/project/link.sh" "$wt"
	before="$(cd "$wt" && find . -path ./.git -prune -o -path ./.agents -prune -o -print | sort; readlink "$wt/media"; cat "$CODEX_HOME/config.toml")"
	run "$ws/.dev/project/link.sh" "$wt"
	[ "$status" -eq 0 ]
	[[ "$output" == *"ok       media"* ]]
	[[ "$output" != *"linked"* ]]
	after="$(cd "$wt" && find . -path ./.git -prune -o -path ./.agents -prune -o -print | sort; readlink "$wt/media"; cat "$CODEX_HOME/config.toml")"
	[ "$before" = "$after" ]
	[ -z "$(git -C "$wt" status --porcelain -uall)" ]
}

@test "link.sh leaves a media folder of a worktree's own as it is, and says so" {
	"$ws/.dev/project/new.sh" progress --progress --no-orca
	p="$ws/03-present/progress"
	wt="$BATS_TEST_TMPDIR/wt-progress"
	git -C "$p" worktree add -q -b depth-week "$wt"
	mkdir -p "$wt/media/depth"
	echo own > "$wt/media/depth/a.png"
	run "$ws/.dev/project/link.sh" "$wt"
	[ "$status" -eq 1 ]
	[[ "$output" == *"REFUSED  media: something else is already there"* ]]
	[ ! -L "$wt/media" ] && [ "$(cat "$wt/media/depth/a.png")" = "own" ]
}

@test "link.sh gives a paper no media link, also when the paper has a media folder" {
	"$ws/.dev/project/new.sh" iccv --paper --no-orca
	mkdir -p "$ws/03-present/iccv/media"
	git -C "$ws/03-present/iccv" worktree add -q -b write "$BATS_TEST_TMPDIR/wt-paper"
	run "$ws/.dev/project/link.sh" "$BATS_TEST_TMPDIR/wt-paper"
	[ "$status" -eq 0 ]
	[ ! -e "$BATS_TEST_TMPDIR/wt-paper/media" ] && [ ! -L "$BATS_TEST_TMPDIR/wt-paper/media" ]
}

@test "removing a worktree of the progress pages keeps the media, and unlink.sh forgets its trust" {
	"$ws/.dev/project/new.sh" progress --progress --no-orca
	p="$ws/03-present/progress"
	wt="$BATS_TEST_TMPDIR/wt-progress"
	git -C "$p" worktree add -q -b depth-week "$wt"
	"$ws/.dev/project/link.sh" "$wt"
	mkdir -p "$p/media/depth"
	echo scene > "$p/media/depth/scene.spz"
	grep -Fqx "[projects.\"$wt\"]" "$CODEX_HOME/config.toml"
	# While the worktree is there unlink.sh refuses, and the link stays.
	run "$ws/.dev/project/unlink.sh" "$wt"
	[ "$status" -eq 1 ]
	[ -L "$wt/media" ]
	# git removes the worktree with its link; the folder the link named is not followed.
	git -C "$p" worktree remove --force "$wt"
	[ ! -e "$wt" ]
	[ "$(cat "$p/media/depth/scene.spz")" = "scene" ]
	run "$ws/.dev/project/unlink.sh" "$wt"
	[ "$status" -eq 0 ]
	! grep -Fq "[projects.\"$wt\"]" "$CODEX_HOME/config.toml"
}
