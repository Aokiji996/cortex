# Contributing

## Build from source

You need Go (the version in `.dev/engine/go.mod`), Node.js 22.20 or later, and pnpm. On Windows run the
scripts in Git Bash, with Developer Mode on.

```sh
git clone -c core.symlinks=true --recurse-submodules https://github.com/Aokiji996/cortex ~/cortex
cd ~/cortex
.dev/service/build.sh                        # the programs, the page, the extension
(cd .dev/release/openspec && npm ci)         # OpenSpec, for the tests of projects
.dev/bin/cortex setup
```

`cortex setup` takes `openspec` from a release's bundle; from source, `.dev/vendor/sync.sh` builds it.

## Test

| Part | Command |
|---|---|
| The hub, `cortex` | `go vet ./... && go test ./...` in `.dev/engine` |
| The papers service | the same in `.dev/papers` |
| The page | `npm test` in `.dev/ui` (needs Chrome) |
| The extension | `pnpm run check && pnpm test` in `.dev/vscode` |
| The read harness | `python -m pytest` in `.dev/harness/read/skill/read-tools` and `.../console` |
| Projects | `OPENSPEC=$PWD/.dev/release/openspec/node_modules/.bin/openspec npx bats .dev/project/tests/` |
| An installed Cortex | `node .dev/release/smoke.mjs`: one review round, on a fresh workspace |

CI runs these on Linux, macOS and Windows, and installs the bundles on all three. A pull request is merged when
it is green.

## Rules

- Code that differs between systems lies in `.dev/engine/internal/sys` or in a file named for its system.
- Name the workspace as `~/.cortex` in skills and rules, never by a machine's own path.
- A skill taken from elsewhere keeps its licence beside its `SKILL.md`; one written for Cortex is named in
  `.dev/release/own-skills.txt`.
- `CLAUDE.md` and `AGENTS.md` are the same text, and so are the skills in `.claude/skills` and `.agents/skills`.

## Release

Push a tag `v<major>.<minor>.<patch>` on `main`. The release is made only when every check has passed on every
system.
