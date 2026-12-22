"""The places the read scripts use: the vault's, a project checkout's, and the workspace's."""

from __future__ import annotations

import json
import os
from pathlib import Path

try:
    from . import utf8
except ImportError:
    import utf8

WORKSPACE = Path(__file__).resolve().parents[6]

# The vault holds what is finished. Only vault_merge.py writes these folders, on master's word.
VAULT = WORKSPACE / "00-brain"
PAPERS = Path(os.environ.get("CORTEX_READ_PAPERS") or VAULT / "02-papers")
LEARN = VAULT / "04-learn"
ARCHIVES = VAULT / "04-archives"
MATH = VAULT / "05-math"
TOPICS = MATH / "topics.md"
TRASH = VAULT / ".trash"

# The project holds the work. A checkout is its main checkout or one of its worktrees; the three
# folders and the record are named from a checkout's top.
PROJECT = WORKSPACE / "01-projects/library"
DOCS = "openspec"
READS = "openspec/papers"
CHAPTERS = "openspec/math"
LESSONS = "openspec/learn"
RECORD = "vault-merged.json"

# A PDF's text, page by page. It lies outside the vault and outside every project, and in the
# workspace, as all that Cortex keeps.
PARSE_CACHE = WORKSPACE / ".dev/var/read/parses"

ZOTERO_DATA = WORKSPACE / ".zotero"
# The Zotero app on this machine, through which the read scripts write: its local API, and the
# file where the workspace's Zotero MCP server keeps the key Zotero gave when master chose
# "Always Allow" (the section `local_api`). The key is read there, never copied or printed.
ZOTERO_APP = "http://127.0.0.1:23119/api"
ZOTERO_WRITE_KEY = Path.home() / ".config/zotero-mcp/config.json"
SETTINGS = WORKSPACE / ".settings/env"
OBSIDIAN = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "obsidian/obsidian.json"
RULE = Path(__file__).resolve().parents[3] / "rules/paper-note.md"

# Places of the library's upkeep, the jobs of the Console: its state lies in the vault.
COLLECTION_PAGES = PAPERS / "library"
VENUE_WATCH = COLLECTION_PAGES / "venue-watch.json"
# What each write of the Zotero upkeep changed, before and after: what its undo reads.
UPKEEP_RECORDS = COLLECTION_PAGES / "zotero-upkeep"
SCHOLAR_STATE = COLLECTION_PAGES / "scholar-alerts/state.json"
ANCHORS = PAPERS / "anchors"
PARSES = VAULT / "attachments/papers"
GMAIL = WORKSPACE / ".settings/gmail.json"
VENUE_TABLE = Path(__file__).resolve().parents[1] / "structure/venues.json"
S2_STATE = Path(os.environ.get("SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH") or "~/.cache/paper-search-mcp/s2.state")


def checkout(start: Path) -> Path | None:
    # The top of the project checkout that holds `start`: the nearest folder above it, or itself,
    # with an `openspec` folder inside. None when there is none.
    start = Path(start).absolute()
    for folder in (start, *start.parents):
        if (folder / DOCS).is_dir():
            return folder
    return None


def in_vault(path: Path) -> str:
    # A folder's place inside its vault, as the plugin and Obsidian name it. A papers folder
    # outside VAULT (CORTEX_READ_PAPERS) lies at the top of its own vault, the folder above it.
    root = VAULT if path.is_relative_to(VAULT) else PAPERS.parent
    return path.relative_to(root).as_posix()


def vault_id(vault: Path) -> str:
    # Obsidian's CLI takes a vault by its name, the folder's name, which two vaults can share
    # (the old workspace's vault and Cortex's are both "00-brain"). Its id is unique.
    vault = Path(vault).resolve()
    try:
        known = json.loads(OBSIDIAN.read_text(encoding="utf-8"))["vaults"]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ValueError(f"Obsidian's list of vaults cannot be read: {OBSIDIAN}") from exc
    ids = [vid for vid, entry in known.items()
           if isinstance(entry, dict) and entry.get("path") and Path(entry["path"]).resolve() == vault]
    if not ids:
        raise ValueError(f"Obsidian knows no vault at {vault}: open that folder as a vault in Obsidian once")
    return ids[0]


def setting(name: str) -> str:
    # Read the named value from SETTINGS. Identify a missing key by name alone.
    for line in SETTINGS.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.strip().removeprefix("export ").partition("=")
        if sep and key.strip() == name and value.strip():
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
                value = value[1:-1]
            if value:
                return value
    raise KeyError(name)
