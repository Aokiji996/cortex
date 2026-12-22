# Servers

The MCP servers Cortex can run itself: one of each on this machine, for every session, instead of one
per session. A session finds a server by its address, which `cortex setup` writes into the three CLIs'
configs.

| Server | What it gives | Address | Needs |
|---|---|---|---|
| `zotero` | Your Zotero library | `http://127.0.0.1:8943/mcp` | uv; Zotero running, with Settings → Advanced → allow other applications on this computer to communicate with Zotero |
| `paper-search` | Searching and downloading papers | `http://127.0.0.1:8944/mcp` | uv |
| `playwright` | A browser | `http://127.0.0.1:8941/mcp` | Node with npm; Google Chrome |
| `context7` | The documentation of libraries | `http://127.0.0.1:8942/mcp` | Node with npm |

| Need | Command |
|---|---|
| See which run | `cortex servers` |
| Have Cortex run some | `cortex servers install zotero paper-search` |
| Look whether they answer | `cortex servers check` |
| Read a changed key | `cortex servers restart paper-search` |
| Stop running one | `cortex servers remove context7` |

- **What runs is written in `mcp.local.json`:** `"run": true` beside a server's address. The file goes
  along in `cortex pack`, so `cortex setup` on another device gets the same servers and starts them.
  Another port: write it into the address there, then install the server again.
- **In the background** each is a service of its own, `cortex-mcp-<name>` (on Windows `cortex run` runs
  them beside the hub). `cortex setup` leaves one that runs as it should alone.
- **This machine alone.** They listen on 127.0.0.1 and refuse a request with another site's `Host` or
  `Origin`, so no page open in a browser reaches them; `check` tries both. The two Python servers refuse
  by themselves, the two on Node through `loopback.cjs`. They have no password: every program you run as
  yourself can use them.
- **Relative paths** a session gives them start at the workspace's top: a downloaded paper lies in
  `downloads/`, the browser's own files in `.playwright-mcp/`.

## Keys

`paper-search` runs without any. It reads these from `.settings/env`, one `NAME=value` a line, and no
other line of that file is handed to it: `PAPER_SEARCH_MCP_UNPAYWALL_EMAIL` (an address; Unpaywall is off
without it), `SEMANTIC_SCHOLAR_API_KEY`, `IEEE_API_KEY`, `ACM_API_KEY`, `CORE_API_KEY`, `DOAJ_API_KEY`,
`CITESEERX_API_KEY`, `OPENAIRE_API_KEY`, `OPENALEX_API_KEY`, `OPENALEX_EMAIL`, `ZENODO_ACCESS_TOKEN`,
`GOOGLE_SCHOLAR_PROXY_URL`.

`zotero` needs none to read. Before it writes for the first time, Zotero asks you, and what you allow lies
in `~/.config/zotero-mcp`: on another device it asks again.

## Files

| File | Holds |
|---|---|
| `package.json`, `package-lock.json` | The two servers on Node, at exact versions |
| `zotero.txt`, `paper-search.txt` | The two in Python, at exact versions, for Linux, macOS and Windows. Their environments are `.uv/envs/mcp-<name>` |
| `paper_search.py` | Starts paper-search: its keys, and the rate limit of Semantic Scholar that all of Cortex shares |
| `paper-search-mcp/` | A source of paper-search of your own, taken instead of its publisher's where it is there |
| `loopback.cjs` | The guard of the two servers on Node |
| `test_paper_search.py`, `loopback.test.cjs` | `python -m pytest test_paper_search.py`, `node --test loopback.test.cjs` |

How they are run is `../engine/internal/workspace/servers.go`.
