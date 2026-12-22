# Cortex

One person, many coding agents, and every change waits for the person's review.

Cortex runs Claude Code, Codex and Antigravity side by side on your projects. You talk to one session, the
coordinator. It gives each piece of work a git worktree of its own and an agent of the type you want. Every
file an agent changes waits for you: documents, papers and pictures on a page in your browser, code in
VS Code. An agent of another type checks code before you see it. You comment or approve, press Send, and the
agent goes on from there.

## Install

You need [git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.20 or later. To start and wake agents
you also need [Orca](https://onorca.dev), and at least one of Claude Code, Codex and Antigravity.

**macOS and Linux**

```sh
curl -fsSL https://github.com/Aokiji996/cortex/releases/latest/download/install.sh | sh
```

**Windows** (PowerShell; first turn on Developer Mode in Settings, since Cortex makes symbolic links)

```powershell
irm https://github.com/Aokiji996/cortex/releases/latest/download/install.ps1 | iex
```

This clones Cortex into `~/cortex`, checks the release's programs against their SHA-256 and unpacks them,
starts the hub in the background and installs the VS Code extension. It needs no administrator. Run the same
line again to update.

Then:

```sh
cortex check          # what is there, what is missing, and whether it runs
cortex new my-project # a project in ~/cortex/01-projects
```

Open <http://127.0.0.1:46600> for the page. Start Claude Code in `~/cortex` inside an Orca terminal and type
`/cortex-develop my-project`.

## What runs where

| | Linux | macOS | Windows |
|---|---|---|---|
| The hub, its page, projects, worktrees, review | yes | yes | yes |
| Runs in the background as | systemd user units | LaunchAgents | a program started at sign-in |
| The VS Code extension | yes | yes | yes |
| Papers in LaTeX | with `latexmk` | with `latexmk` | with `latexmk` |
| Reading papers with Zotero (`cortex setup --read`) | yes | yes | not tried yet |

On a machine without systemd, such as a container, keep `cortex run` running instead of the service.

## What it touches on your machine

| Place | What |
|---|---|
| `~/cortex` | Everything of Cortex and your projects, and all they keep. `CORTEX_DIR` names another folder |
| `~/.cortex` | A link to it, by which the skills name their files |
| `~/.local/bin` (on Windows your PATH) | The commands `cortex` and `openspec` |
| `~/.codex/config.toml` | One entry for each checkout, so that Codex reads its settings |
| The background services | `cortex service remove` takes them away |

The hub listens on this machine only and has no password: every program you run as yourself can reach it,
your agents too. That you review is a rule the agents follow, not a lock.

Your own MCP servers go into `mcp.local.json` (see `mcp.local.example.json`); then run `cortex setup`.

Four servers Cortex can run itself, once for all sessions: your Zotero library, paper search, a browser and
the documentation of libraries.

```sh
cortex servers                             # which there are, and which run
cortex servers install zotero paper-search # both need uv, https://docs.astral.sh/uv/
```

[More about them](.dev/servers/README.md)

## Moving to another device

Everything Cortex and your projects keep lies in the one folder `~/cortex`: the projects with their git
history, the vault, your keys, the data and the hub's reviews. One command writes it into one file:

```sh
cortex pack --list                    # what goes along and what does not; writes nothing
cortex pack /media/disk/cortex.tar.gz # without a name: cortex-<date>.tar.gz in your home folder
```

It takes along what lies outside too, the worktrees Orca made, with their work that is not committed. It
runs while you work. `--no-data` leaves out `.data` and `.ckpts`. The file holds your keys: only you can
read it, and it is not encrypted.

On the new device, in your home folder:

```sh
tar -xzf cortex.tar.gz
cortex/.dev/bin/cortex setup
```

On another system than the old one, run the install line above instead of the second. `cortex setup` puts
right every link and path that named the old place, so copying the folder yourself, or renaming it, works
as well: run it once afterwards.

Not in the file: what is downloaded or built again (`node_modules`, conda and uv environments, whose
packages it lists), and what other programs keep of their own, such as the logins and past sessions of
Claude Code and Codex, Orca's settings and Zotero's library.

## More

- [How it is built, and how work flows](.dev/README.md)
- [What the hub does, exactly](.dev/contract/README.md)
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md)
- [Work of others in it](THIRD_PARTY_NOTICES.md)
