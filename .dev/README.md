# .dev

What Cortex itself is made of. Research projects live in `01-projects/`, papers in `03-present/`; nothing here belongs to one project.

| Folder | Holds |
|---|---|
| `contract/` | The hub's contract: what the hub does, written without reference to its code. The engine, the page and the extension follow it |
| `engine/` | The command `cortex` (Go; `internal/workspace`), which sets up a machine, runs the services and makes and links projects on Linux, macOS and Windows; and the hub (Go): projects, worktrees and their holders, review, checks, the builds of LaTeX documents, a project's media files, questions, Send and the wake, the inbox, Notify, the vault |
| `ui/` | The page the hub serves: the inbox, projects and their worktrees, the review of documents, the merged progress pages, the vault, and the Read views (Library, Math, Candidates, Console, Learn) |
| `vscode/` | The VS Code extension Cortex Review: the review of a worktree's code |
| `coordinator/` | What the coordinator hands an agent it starts: `holder.md`, `checker.md`, `discussant.md`. The coordinator's own playbook is the skill `cortex-develop`, for a paper and for progress pages the skill `cortex-write`, and for the library the skill `cortex-read` |
| `project/` | The standard format of a project: what a new one is filled with, and `new.sh`, `link.sh` and `unlink.sh`, the earlier names of `cortex new`, `cortex link` and `cortex unlink`. `cortex new` makes a research project in `01-projects`, with `--paper` a paper in `03-present`, and with `--progress` the project of the progress pages there; `cortex link` links a checkout or a worktree to the workspace, and a worktree of the progress pages to their media folder |
| `preset/` | The OpenSpec presets: `research`, where method, code, related work, ideas and experiments live in a project, and `paper`, where a paper lies and what a writing change's files hold |
| `library/`, `menu/` | The shared skills and rules, and the menus that name what each kind of work needs; the skill `cortex` is the way in |
| `vendor/` | OpenSpec, pstack and pele as git submodules. `sync.sh` builds and regenerates what comes from them; `pele.sh` builds pele, the page's mermaid renderer, which the page takes from here and not from npm |
| `present/` | What a progress page is drawn and exported with, copied from the framework 01-Present: `components/` (the chart, comparison, video, 3D and other components, and the rules a page is read by), `part/` and `part.sh` (the components built as a part of the hub's page), `site/` (a folder of pages as a static site), `scripts/` (`export`, `check`), `install.sh` (the export's packages, about 1.1 GB, out of git, installed on first use) |
| `servers/` | The MCP servers Cortex can run itself: their exact versions, the guard that keeps them on this machine, and how paper-search is started |
| `service/` | `build.sh`: builds the hub, the papers service, the command `cortex`, the page and the extension from the source |
| `release/` | What makes the public Cortex: `publish.sh` (the public tree, and the check that nothing private is in it), `bundle.sh` (what a release adds for one system), `smoke.mjs` (one review round on an installed Cortex), and OpenSpec as a release brings it |
| `harness/write/` | The write space: the rule every paper follows, what the coordinator hands a paper's writer and checker, and the skill `paper-build`; the rule every progress page follows, what the coordinator hands a page's writer and checker, and the skill `progress` |
| `harness/read/` | The read space: the rules of a paper's read, a math chapter and a lesson, what the coordinator hands a reader and a checker, and the scripts, among them the merge to the vault; and the library's upkeep: the skill `console` with `console.py`, by which an agent works a task of the Console, and the tasks' own skills (search, Gmail, the venues, the sync, the import of candidates) |
| `papers/` | The papers service (Go), beside the hub: Zotero's index joined with the reads of the project `library`, the Console's jobs and the candidates, for the page's Read views. It sends the coordinator one line per job through the hub (`papers/README.md`) |
| `bin/`, `var/` | Built programs and the hub's store. Not in git |

## What runs

| What | Where | From |
|---|---|---|
| The hub | `http://127.0.0.1:46600` (the page at `/`) | `.dev/bin/hub serve`, the service `cortex-hub` |
| The papers service | `http://127.0.0.1:46601`; the hub passes `/v1/papers` on to it (`--papers`) | `.dev/bin/cortex-papers serve`, the service `cortex-hub-papers`. Its store is `.dev/var/papers` |
| The page for your own phone and tablet | This computer's Tailscale address, port 46700, only while the command runs, or always where `direct.local.json` says so; it passes the page on to the devices that file names (the workspace's README) | `cortex direct`, or the service `cortex-direct` |
| The hub's tools for agents | Each CLI starts `.dev/bin/hub mcp --client cc\|cx\|ag` from its own config. Claude Code and Codex read a file of the workspace, `.mcp.json` and `.codex/config.toml`, which `cortex setup` writes and git does not keep. Antigravity reads its servers from the user's own settings alone, so `cortex setup` names the hub there with `agy mcp add hub`; it leaves an entry `hub` that leads to another hub which is still there | The same binary |
| MCP servers of your own | Where `mcp.local.json` says | `cortex setup` puts them into the three configs |
| Zotero, paper search, a browser and library docs, once for every session | `http://127.0.0.1:8941` to `8944`, the services `cortex-mcp-<name>` | `cortex servers install <name>` (`servers/README.md`) |
| The whole workspace on another device | One file: `cortex pack` | `cortex setup` there puts right the links, git's worktrees and the paths that named the old place |

## How work flows

1. Master types `/cortex-develop <project>` in a session at the workspace's top. That session is the coordinator.
2. The coordinator makes a worktree through Orca, links it with `cortex link`, and starts an agent of the type master wants in it. The agent takes the worktree in the hub.
3. Every changed file of the worktree waits for master: documents on the page, code in VS Code. Code needs a clean check by an agent of another type first.
4. Master comments or approves, and presses Send. The hub keeps what was sent until the holder read it, and wakes the holder through Orca.
5. When everything in the worktree is approved and sent, the coordinator merges it into the main checkout and removes the worktree.

A paper goes the same way, with `/cortex-write <paper>`: its project lies in `03-present/`, master copies the LaTeX template into its `openspec/paper/` by hand, and the hub builds the paper's PDF with `latexmk` whenever one of its files changes (`harness/write/README.md`).

Progress pages go the same way, with `/cortex-write progress <project>`: all of them lie in the one project `03-present/progress`, a page at `openspec/progress/<project>/<yy-mm-dd>.md` and its media in `media/<project>/`, outside git. A page is reviewed on the page like any document, with its charts, comparisons, videos and 3D scenes drawn in place by the components of `present/`; the merged pages are read in the page's Progress view. On master's word the coordinator runs `present/scripts/export <project>`, which writes a site of that project's merged pages with their media into `04-release/<project>-progress/` and pushes nothing (`harness/write/README.md`).

Reading goes the same way too, with `/cortex-read`: the project is `01-projects/library`, with a paper's read at `openspec/papers/<citekey>.md`, the math chapters under `openspec/math/` and the lessons under `openspec/learn/`. Nothing of it reaches the vault by itself: on master's word the coordinator runs the merge to the vault, which writes the finished reads into their notes and copies the chapters and the lessons, and never writes over what master edited there (`harness/read/README.md`).

Master reads on the page's Read views: the Library (Zotero joined with the project's reads), Math, Learn, the Console and Candidates. What master asks for there (a read, a chapter, a lesson's next level, a task of the Console, an import of candidates) reaches the coordinator as one line in its terminal, sent by the hub through Orca, and the coordinator starts the agent. The coordinator names its terminal with `hub coordinator --project library`; while none is named nothing is lost: a task stays asked and the page says that the coordinator is not told yet.

## Build and test

| Part | Build | Test |
|---|---|---|
| Everything | `.dev/service/build.sh`; one part with `go`, `page` or `extension` | `.github/workflows/ci.yml` runs every test, on Linux, macOS and Windows |
| `engine/` | `GOFLAGS=-mod=mod GOPROXY=off go build -buildvcs=false -o ../bin/hub ./cmd/hub` | `GOFLAGS=-mod=mod GOPROXY=off go test ./...` |
| The papers service | `.dev/service/build.sh go` | `go test ./...` in `papers/`; with `HUB_BIN=<a built hub>` also against the hub |
| `ui/` | `npm ci && npm run build`, after `vendor/pele.sh` and `present/part.sh` | `npm test` |
| `present/` | `part.sh` for the hub's page (a small install of its own); `install.sh` for the export, the check and the tests | `npx vitest run` in `present/`, after `install.sh`; it needs Chrome |
| `vscode/` | `pnpm install && pnpm run build` | `pnpm test` |
| `project/` | The standard format of a project: what a new one is filled with, and `new.sh`, `link.sh` and `unlink.sh`, the earlier names of `cortex new`, `cortex link` and `cortex unlink`. `cortex new` makes a research project in `01-projects`, with `--paper` a paper in `03-present`, and with `--progress` the project of the progress pages there; `cortex link` links a checkout or a worktree to the workspace, and a worktree of the progress pages to their media folder |
| `harness/write/` | | `bats tests/` in `harness/write/skill/paper-build/scripts/` |
| `harness/read/` | | `python -s -m pytest tests -q` in `harness/read/skill/read-tools/` and `python -s -m pytest -q` in `harness/read/skill/console/`, with the Python of `.uv/envs/read` |

After a new build: `cortex service restart`. The services are systemd user units on Linux, LaunchAgents on macOS, and on Windows one program started at sign-in; `cortex service show` prints them.
