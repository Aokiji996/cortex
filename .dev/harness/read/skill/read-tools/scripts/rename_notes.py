"""Preview and apply paper-note renames through Obsidian."""

from __future__ import annotations

from collections import Counter
if __package__:
    from . import paths
else:
    import paths

import argparse
import datetime
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent


def _load(name: str, file: str) -> Any:
    """Loads a sibling script as a module (its file name is not importable)."""
    if __package__:
        name = f"{__package__}.{name}"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / file)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


render = _load("render_note_path_template", "render-note-path-template.py")
sync = _load("sync_zotero_collections", "sync-zotero-collections-to-obsidian.py")

PLAN_SCHEMA = "paper-hub.rename-plan/1"
RESULT_SCHEMA = "paper-hub.rename-result/1"
DEFAULT_ZOTERO = "http://127.0.0.1:23119"
DEFAULT_OBSIDIAN = "obsidian"
PLUGIN_DATA = Path(".obsidian/plugins/obsidian-zotero-desktop-connector/data.json")
MOVE_TIMEOUT_S = 30.0
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class Failure(RuntimeError):
    """A source did not answer, or the mirror disagrees with the plugin; the run stops."""




def noted_papers(items: list[dict], papers: Path) -> dict[str, list[Path]]:
    # Join Zotero paper keys to zotero_item_key in note frontmatter, preserving every matching path.
    keys = {item["key"] for item in items}
    notes = {}
    for path in sorted(papers.glob("*.md")):
        key = sync.parse_frontmatter_value(path.read_text(encoding="utf-8"), "zotero_item_key")
        if key in keys:
            notes.setdefault(key, []).append(path)
    return notes


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def preview(args: argparse.Namespace) -> dict:
    # Fetch all papers through the template script's local Zotero reader and find their notes.
    # Compare actual paths with the plugin mirror. Block ambiguous notes and target collisions,
    # including two planned moves to one path. Save source hashes with the proposed moves.
    vault = Path(args.vault)
    papers = render.fetch_library(args.zotero)
    notes = noted_papers(papers, vault / paths.in_vault(paths.PAPERS))
    table = render.load_table(Path(args.table))
    rows = []
    for paper in papers:
        sources = notes.get(paper["key"], [])
        target = render.plugin_path(render.mirror_render(paper, table, "outputPathTemplate"))
        for source in sources:
            old = source.relative_to(vault).as_posix()
            if old == target:
                continue
            reason = ""
            if len(sources) > 1:
                reason = "multiple notes carry this item key"
            elif (vault / target).exists():
                reason = "destination already exists"
            rows.append({"item_key": paper["key"], "title": paper.get("title"), "path": old,
                         "to": target, "sha": _sha(source), "class": "blocked" if reason else "rename",
                         "reason": reason})
    destinations = Counter(row["to"] for row in rows)
    for row in rows:
        if destinations[row["to"]] > 1:
            row.update({"class": "blocked", "reason": "multiple notes share the destination"})
    if selected := getattr(args, "item", None):
        rows = [row for row in rows if row["item_key"] in selected]
    counts = {c: sum(row["class"] == c for row in rows) for c in ("rename", "blocked")}
    return {"schema": PLAN_SCHEMA, "created_at": _now(), "counts": counts, "rows": rows}


def move(cli: str, vault_name: str, old: str, new: str) -> str | None:
    # Invoke Obsidian's move command for the named vault and report errors or timeouts.
    argv = [cli, f"vault={vault_name}", "move", f"path={old}", f"to={new}"]
    try:
        done = subprocess.run(
            argv,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            encoding="utf-8",
            timeout=MOVE_TIMEOUT_S,
            start_new_session=True,
        )
    except subprocess.TimeoutExpired:
        return f"obsidian move gave no answer in {MOVE_TIMEOUT_S:g} s"
    except OSError as e:
        return f"{type(e).__name__}: {e}"
    if done.returncode != 0 or (done.stdout or "").startswith("Error"):
        return ((done.stderr or done.stdout).strip() or f"exit {done.returncode}")[-300:]
    return None


def apply(args: argparse.Namespace) -> dict:
    # Read the preview and master's selected keys. Recheck source hash and vacant target.
    # Move eligible notes through Obsidian and verify their bytes at the new paths.
    plan = json.loads(Path(args.apply_plan).read_text(encoding="utf-8"))
    if plan.get("schema") != PLAN_SCHEMA:
        raise Failure(f"{args.apply_plan} is not a rename plan")
    ticked = None
    if args.selected:
        ticked = set(json.loads(Path(args.selected).read_text(encoding="utf-8")))
    vault = Path(args.vault)
    out = []
    for row in plan["rows"]:
        if row["class"] != "rename" or (ticked is not None and row["item_key"] not in ticked):
            continue
        old, new = vault / row["path"], vault / row["to"]
        res = {**row, "state": "", "reason": ""}
        if not old.exists() or _sha(old) != row["sha"]:
            res.update(state="skipped_changed", reason="the note changed since the preview")
        elif new.exists():
            res.update(state="skipped_conflict", reason="a file is already at the new path")
        else:
            why = move(os.path.expanduser(args.obsidian), args.vault_name or paths.vault_id(vault),
                       row["path"], row["to"])
            if why is None and (old.exists() or not new.exists() or _sha(new) != row["sha"]):
                why = "Obsidian answered, but the note is not at its new path with its bytes"
            res.update(state="failed" if why else "moved", reason=why or "")
        out.append(res)
    counts: dict[str, int] = {}
    for r in out:
        counts[r["state"]] = counts.get(r["state"], 0) + 1
    return {"schema": RESULT_SCHEMA, "created_at": _now(), "counts": counts, "rows": out}


def page_rows(plan: dict) -> list[dict]:
    # Return each proposed or blocked move with its item key, reason and before/after paths.
    return [
        {
            "id": r["item_key"],
            "title": r["title"],
            "class": r["class"],
            "change": f"{r['path']} → {r['to']}" if r["class"] == "rename" else r["reason"],
            "selected": r["class"] == "rename",
        }
        for r in plan["rows"]
    ]


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def _write_json(path: str, doc: Any) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, target)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="rename_notes.py",
        description="Move library notes whose file name the note-path template no longer "
        "gives, through Obsidian (which updates their links). --plan-out previews; "
        "--apply-plan moves the ticked rows.",
        epilog="Exit status: 0 done (skipped rows are listed in the result); 1 a source did "
        "not answer, or the template mirror disagrees with the plugin; 2 usage.",
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--plan-out", metavar="PLAN", help="preview into this JSON plan")
    mode.add_argument("--apply-plan", metavar="PLAN", help="move this plan's ticked rows")
    parser.add_argument("--result-out", metavar="FILE", help="the apply's result (JSON)")
    parser.add_argument("--rows-out", metavar="FILE", help="the rows the command panel ticks")
    parser.add_argument("--report-out", metavar="FILE", help="the summary the panel shows")
    parser.add_argument("--selected", metavar="FILE", help="a JSON list of the ticked keys")
    parser.add_argument("--vault", default=paths.VAULT, help="the vault folder")
    parser.add_argument("--vault-name", help="Obsidian's vault name or id (default: the id of --vault)")
    parser.add_argument("--obsidian", default=DEFAULT_OBSIDIAN, help="the obsidian CLI")
    parser.add_argument("--item", action="append", help="preview this item (repeatable)")
    parser.add_argument("--zotero", default=DEFAULT_ZOTERO, help="Zotero's local API")
    parser.add_argument("--table", default=str(render.TABLE_PATH), help="the venue table")
    return parser


def main(argv: list[str] | None = None) -> int:
    # Accept preview and apply modes, an optional selection and result, rows or report output.
    # Default the vault from paths. Preview before moving any selected paper notes.
    args = build_parser().parse_args(argv)
    if args.apply_plan and not args.result_out:
        build_parser().error("--apply-plan needs --result-out")
    try:
        if args.plan_out:
            doc = preview(args)
            _write_json(args.plan_out, doc)
            if args.rows_out:
                _write_json(args.rows_out, page_rows(doc))
        else:
            doc = apply(args)
            _write_json(args.result_out, doc)
        if args.report_out:
            _write_json(args.report_out, {"summary": doc["counts"]})
    except (Failure, OSError, ValueError, KeyError) as e:
        print(f"rename_notes: {type(e).__name__}: {e}", file=sys.stderr)
        return 1
    print(", ".join(f"{k} {v}" for k, v in doc["counts"].items()) or "nothing to rename")
    for r in doc["rows"]:
        print(
            f"  {r.get('state') or r['class']:16} {r['item_key']}  {r['path']} → {r['to']}"
            + (f"  ({r['reason']})" if r.get("reason") else "")
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
