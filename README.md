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
| Reading papers with Zotero (`cortex setup --read`) | yes | with Apple silicon; the PDF library is not made for Intel Macs | not tried yet |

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

## The page on your phone

Orca's app shows your phone a picture of a tab of your computer. This opens the page in a tab made for it, in
your phone's shape and as sharp as Orca allows:

```sh
cortex phone --learn                   # reads the shape from the phone: it says what to press there
cortex phone                           # from then on
cortex phone --width 380 --height 674  # or say it yourself, in the phone's px
cortex phone --sharp 1.5               # less to send, over a slow connection
```

On the phone, open that tab and turn **Desktop site** on, under More. With it off the page fits too, but is
coarse while it moves.

| In `phone.local.json` | What |
|---|---|
| `width`, `height` | The room Orca's app has for a page on your phone, held upright: 390 and 664 until you say |
| `sharp` | How many times the phone's px the picture may have across and down, 1 to 3: 2.5 until you say |

The tab must fit into Orca's browser area on your computer, or the phone shows it squeezed. So a picture sharper
than that area allows is not made: `cortex phone` says so, and gives more in a larger Orca window. Run it again
after you change the window's size. On its side the phone shows the upright page between empty bars.

## The page in your phone's or tablet's own browser

Sharper and quicker than Orca's picture: the device draws the page itself. Any phone or tablet with a
current browser will do, and Cortex on Linux, macOS or Windows.

1. Install [Tailscale](https://tailscale.com/download) on this computer and on the device, and sign in to both
   as the same user. Turn it on.
2. Say which devices may open the page, and serve it:

   ```sh
   cortex direct --list               # your devices, by the names Tailscale gives them
   cortex direct my-phone my-tablet   # let these two in, for as long as it runs; Ctrl-C ends it
   cortex direct                      # from then on: those the config names
   ```

3. Type the address it prints into the device's own browser. A link tapped in Orca opens on this computer,
   which is refused.

The devices stand in `direct.local.json`, which stays on this computer. Write it by hand if you like, as
`direct.local.example.json` shows; a change counts within seconds, while it runs:

```json
{
  "port": 46700,
  "always": false,
  "devices": ["my-phone", "my-tablet"]
}
```

To have the page open whenever this computer runs, set `always` to `true` and run `cortex service install` once.
A service of its own, `cortex-direct`, then opens it, also after a restart or a crash, and waits until Tailscale
and the hub are there. Set `always` to `false` and the page closes within seconds and stays closed. `cortex check`
says whether it is open and to whom. On Linux a user's services start when you log in; `loginctl enable-linger`
has them start with the computer.

Cortex puts Tailscale's `id` beside each name when it first sees the device, so that no other device gets in by
taking the name. A device you signed in anew has a new one: take the old `id` out. While the file does not
read, nobody is let in.

| What it opens | |
|---|---|
| To whom | The devices named, and no one else: Tailscale proves which device it is. Not your other devices, not this network, not the internet |
| What | The whole page, as you have it here: every project's docs, reading and approving, and sending to your agents. There is no password: whoever holds the unlocked device has it all, and so has any app on it |
| How long | While the command runs, or with `always` whenever this computer does. A device you take out of the file loses the page within seconds; one you remove from Tailscale, or whose sign-in ran out, within a minute |

A phone gets the phone's layout. A tablet gets the layout of its window's width, with larger buttons: upright one
column with Approve at the foot, on its side two panes beside a rail of the page's places.

A lost phone or tablet: take it out of `direct.local.json`, or, away from this computer, out of your
[Tailscale machines](https://login.tailscale.com/admin/machines).

Tailscale asks each computer and device to sign in again after some months. From two weeks before, the inbox on the
device says so, and so do `cortex check` and `cortex direct --list`. In the same list of machines the end of a
sign-in can be turned off ("Disable key expiry").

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
Claude Code and Codex, and Orca's settings.

Your Zotero library goes along when Zotero keeps it in `~/cortex/.zotero`: in Zotero, Settings → Advanced →
Files and Folders → Data Directory Location. Close Zotero before you pack.

## More

- [How it is built, and how work flows](.dev/README.md)
- [What the hub does, exactly](.dev/contract/README.md)
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md)
- [Work of others in it](THIRD_PARTY_NOTICES.md)
