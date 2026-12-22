#!/usr/bin/env bash
# Make the public Cortex from this repository, whose own history and private files stay here.
#
#   publish.sh check                 say what stands in the way; change nothing
#   publish.sh commit "<message>"    also make the public commit, on the branch public
#
# The public tree is this one, as committed at HEAD, without the paths of private.txt: no file is
# rewritten, so a change made in public applies here as it is. The branch public holds one commit
# for each run and shares no history with the others. Nothing is pushed: that is
#   git push <the public repository> public:main
# With WORKTREE=1 the files as they lie here are taken, for a trial before a commit.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
here=.dev/release
[ -f "$here/private.txt" ] || { echo "publish.sh: this is the public repository already" >&2; exit 1; }
what="${1:-check}"
case "$what" in check|commit) ;; *) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
list() { grep -vE '^[[:space:]]*(#|$)' "$1"; }

# An index of its own: the one of this checkout is not touched.
export GIT_INDEX_FILE="$tmp/index"
git read-tree HEAD
[ -z "${WORKTREE:-}" ] || git add -A .
while IFS= read -r path; do
	git rm -r -q --cached --ignore-unmatch -- "$path"
done < <(list "$here/private.txt")
tree="$(git write-tree)"

bad=0
fault() { echo "in the way: $*" >&2; bad=1; }

while IFS= read -r word; do
	hits="$(git grep -lIiE -e "$word" "$tree" -- 2>/dev/null | cut -d: -f2- | head -5 || true)"
	[ -z "$hits" ] || fault "a private word (line $(grep -nxF -- "$word" "$here/private-words.txt" | head -1 | cut -d: -f1) of private-words.txt) stands in: $(echo "$hits" | tr '\n' ' ')"
done < <(list "$here/private-words.txt")
while IFS= read -r address; do
	hits="$(git grep -lIiF -e "$address" "$tree" -- 2>/dev/null | cut -d: -f2- | head -5 || true)"
	[ -z "$hits" ] || fault "an address of this repository's own commits stands in: $(echo "$hits" | tr '\n' ' ')"
done < <({ git log --format='%ae%n%ce' HEAD; git config user.email || true; } | sort -u | grep @ | grep -vE '@(users\.)?noreply\.')
git ls-tree -r --name-only "$tree" > "$tmp/files"
grep -qx LICENSE "$tmp/files" || fault "there is no LICENSE at the top: without one nobody may use it"
owner="$(git grep -lF OWNER/cortex "$tree" -- ':!.dev/release/publish.sh' | cut -d: -f2- | tr '\n' ' ' || true)"
[ -z "$owner" ] || fault "OWNER/cortex stands for the public repository's address in: $owner"
# A skill taken from others carries their licence; one of Cortex's own says so.
while IFS= read -r skill; do
	grep -qiE "^\.dev/library/skill/$skill/(LICEN[SC]E|COPYING)" "$tmp/files" ||
		grep -qx "$skill" <(list "$here/own-skills.txt") ||
		fault "the skill $skill has no licence, and own-skills.txt does not name it"
done < <(sed -nE 's#^\.dev/library/skill/([^/]+)/.*#\1#p' "$tmp/files" | sort -u)
while IFS= read -r file; do fault "a machine's own file: $file"; done < <(grep -E '(^|/)(\.env|\.settings|id_[a-z0-9]+|.*\.(pem|key|pyc|db))$|^\.mcp\.json$' "$tmp/files" || true)
if command -v gitleaks >/dev/null 2>&1; then
	mkdir "$tmp/tree" && git archive "$tree" | tar -x -C "$tmp/tree"
	gitleaks dir "$tmp/tree" --no-banner --redact --config "$here/gitleaks.toml" > "$tmp/leaks" 2>&1 || { fault "gitleaks found something that looks like a key:"; cat "$tmp/leaks" >&2; }
else
	echo "note: gitleaks is not here, so keys were not looked for; the public CI looks again"
fi
[ "$bad" -eq 0 ] || exit 1
echo "nothing stands in the way: $(wc -l < "$tmp/files" | tr -d ' ') files"
[ "$what" = commit ] || exit 0

[ -n "${2:-}" ] || { echo "publish.sh: say what this version brings: publish.sh commit \"<message>\"" >&2; exit 2; }
# The author's address becomes public with the commit: it is asked for, never taken from git.
: "${PUBLIC_NAME:?set PUBLIC_NAME, the name the public commits carry}"
: "${PUBLIC_EMAIL:?set PUBLIC_EMAIL, the address they carry: GitHub gives you one ending in users.noreply.github.com}"
parent="$(git rev-parse -q --verify refs/heads/public || true)"
if [ -n "$parent" ] && [ "$(git rev-parse "$parent^{tree}")" = "$tree" ]; then
	echo "the branch public has this already"
	exit 0
fi
commit="$(GIT_AUTHOR_NAME="$PUBLIC_NAME" GIT_AUTHOR_EMAIL="$PUBLIC_EMAIL" GIT_COMMITTER_NAME="$PUBLIC_NAME" GIT_COMMITTER_EMAIL="$PUBLIC_EMAIL" \
	git commit-tree "$tree" ${parent:+-p "$parent"} -m "$2")"
git update-ref refs/heads/public "$commit" ${parent:+"$parent"}
echo "the branch public is at $(git log -1 --format='%h %s' "$commit"); nothing was pushed"
