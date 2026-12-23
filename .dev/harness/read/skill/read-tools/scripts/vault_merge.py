"""Merge what is finished in the project into the vault, on master's word.

    vault_merge.py plan   [<doc> ...]    the dry run: what a merge would write, and what it would stop on
    vault_merge.py merge  [<doc> ...]    write it, and record what was written
    vault_merge.py forget <doc> ...      drop the record of these docs: they count as never merged again

A <doc> is a path from the project's openspec folder: papers/<citekey>.md, math/<category>/<Chapter>.md,
learn/<topic>/<file>, or a folder, which stands for everything in it (learn/<topic>, math, papers).
With no <doc>, everything that is finished: every doc of the project's main checkout.

A paper's read goes into its note in the vault's papers folder, a math chapter and a lesson's docs
to the same place under the vault's math and learn folders. The script writes a file of the vault
only when the vault has none there and never had one from it, or when the one there is still what
the script last wrote. Anything else there is master's: the script stops on that file, says so,
and goes on with the others.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
import time
import uuid

if __package__:
    from . import check_read, locks, math_topics, paths
else:
    import check_read
    import locks
    import math_topics
    import paths

from pathlib import Path


PARTS = ("core_components", "contents", "ai_score", "code_url", "project_url")
STATE_DEFAULTS = {"ai_score": "0", "code_url": "None", "project_url": "None"}
PLACES = {"papers": paths.PAPERS.name, "math": paths.MATH.name, "learn": paths.LEARN.name}
WRITTEN = ("new", "changed")
GROUPS = (("Written", "Would be written", WRITTEN),
          ("Stopped, master's in the vault", "Would stop, master's in the vault", ("edited",)),
          ("Could not be merged", "Cannot be merged", ("failed",)),
          ("No longer in the project", "No longer in the project", ("gone",)))


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _git(project: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-c", "core.fsmonitor=false", "-C", str(project), *args],
                          capture_output=True, encoding="utf-8", timeout=60)


def main_checkout(project: Path) -> Path:
    # The merge reads what is finished: the project's main checkout, with nothing uncommitted
    # in its docs. A worktree holds work that master has not approved yet.
    project = Path(project).absolute()
    if not (project / paths.DOCS).is_dir():
        raise ValueError(f"{project} is no project: it holds no {paths.DOCS} folder")
    if not (project / ".git").is_dir():
        raise ValueError(f"{project} is a worktree, not the project's main checkout: run the merge "
                         "from the main checkout, which holds only what master approved")
    status = _git(project, "status", "--porcelain", "--", paths.DOCS)
    if status.returncode:
        raise ValueError(f"git cannot read {project}: {status.stderr.strip()}")
    if status.stdout.strip():
        raise ValueError(f"The main checkout holds uncommitted changes under {paths.DOCS}/, so it is not "
                         "what master approved:\n" + status.stdout.rstrip())
    return project


# --- The record: what the script last merged, kept in the main checkout and tracked by git.

def load_record(project: Path) -> dict:
    path = project / paths.RECORD
    if not path.exists():
        return {"version": 1, "docs": {}}
    record = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(record, dict) or not isinstance(record.get("docs"), dict):
        raise ValueError(f"{path} is not the record of a merge")
    return record


def _replace(path: Path, data: bytes) -> None:
    mode = stat.S_IMODE(path.stat().st_mode) if path.exists() else 0o644
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        tmp = Path(handle.name)
        try:
            os.chmod(tmp, mode)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            handle.close()
            os.replace(tmp, path)
        finally:
            handle.close()  # Windows removes no open file
            tmp.unlink(missing_ok=True)


def save_record(project: Path, record: dict) -> None:
    _replace(project / paths.RECORD, (json.dumps(record, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode())


def commit_record(project: Path, message: str) -> str:
    # The record is committed alone, at once: the next merge reads it from the main checkout.
    if not _git(project, "status", "--porcelain", "--", paths.RECORD).stdout.strip():
        return "unchanged"
    for step in (("add", "--", paths.RECORD), ("commit", "-q", "-m", message, "--", paths.RECORD)):
        done = _git(project, *step)
        if done.returncode:
            return "written, not committed: " + (done.stderr.strip() or done.stdout.strip())
    return "committed"


# --- The boxes of a lesson's index.md are master's.

BOX_RE = re.compile(rb"^([ \t]*[-*+][ \t]+\[)([ xX])(\][ \t]*)(.*?)(\r?)$", re.M)
LINK_RE = re.compile(rb"\]\(([^)]*)\)")


def has_boxes(doc: str) -> bool:
    return doc.startswith("learn/") and Path(doc).name == "index.md"


def unticked(data: bytes) -> bytes:
    return BOX_RE.sub(rb"\1 \3\4\5", data)


def _box_key(rest: bytes) -> bytes:
    # A line is known by what it links, so a reworded title keeps its box.
    link = LINK_RE.search(rest)
    return link.group(1).strip() if link else rest.strip()


def with_boxes(new: bytes, vault: bytes | None) -> bytes:
    # The new index with every box as the vault has it. A line the vault does not have is unticked.
    marks: dict[bytes, bytes] = {}
    for line in BOX_RE.finditer(vault or b""):
        marks.setdefault(_box_key(line.group(4)), line.group(2))
    return BOX_RE.sub(lambda line: line.group(1) + marks.get(_box_key(line.group(4)), b" ")
                      + line.group(3) + line.group(4) + line.group(5), new)


# --- A paper's note: made by the plugin, found by its zotero_item_key, written region by region.

def _regions(text: str) -> dict:
    marker = re.compile(r"^%% (begin|end) (core_components|contents|review|paper_state) %%[ \t]*\r?$", re.M)
    spans = {}
    opened = None
    for match in marker.finditer(text):
        side, name = match.groups()
        if side == "begin":
            if opened or name in spans or text[match.end():match.end() + 1] != "\n":
                raise ValueError(f"Invalid {name} region")
            opened = (name, match.end() + 1)
        elif opened and opened[0] == name:
            spans[name] = (opened[1], match.start())
            opened = None
        else:
            raise ValueError(f"Unmatched end of {name}")
    # The review region of the template is no longer used: a note with or without it is taken.
    if opened or not {"core_components", "contents", "paper_state"}.issubset(spans):
        raise ValueError("Missing or incomplete note regions")
    return spans


def _state_line(text: str, field: str):
    start, end = _regions(text)["paper_state"]
    found = list(re.finditer(r"^(> " + field + r"::[ \t]*)([^\r\n]*)", text[start:end], re.M))
    if len(found) != 1:
        raise ValueError(f"Expected one {field} line in paper_state")
    return start + found[0].start(2), start + found[0].end(2)


def _with_project_url(text: str, newline: str) -> tuple[str, bool]:
    # A note made before the template held project_url has five lines in its block: the line
    # `> project_url:: None` is added right after code_url, and the note is otherwise as it was.
    start, end = _regions(text)["paper_state"]
    if re.search(r"^> project_url::", text[start:end], re.M):
        return text, False
    code = list(re.finditer(r"^> code_url::[^\r\n]*", text[start:end], re.M))
    if len(code) != 1:
        return text, False  # the merge names the missing code_url line itself
    at = start + code[0].end()
    return text[:at] + newline + "> project_url:: None" + text[at:], True


def _span(text: str, field: str):
    return _state_line(text, field) if field in STATE_DEFAULTS else _regions(text)[field]


def _find_note(papers: Path, key: str) -> Path | None:
    matches = []
    for path in papers.glob("*.md"):
        with path.open(encoding="utf-8-sig") as handle:
            if handle.readline().strip() != "---":
                continue
            for line in handle:
                if line.strip() == "---":
                    break
                if line.startswith("zotero_item_key:") and line.partition(":")[2].strip().strip("'\"") == key:
                    matches.append(path)
                    break
    if len(matches) > 1:
        raise ValueError(f"Multiple notes for {key}")
    return next(iter(matches), None)


def _import_note(citekey: str, papers: Path) -> None:
    # Ask Obsidian Zotero Integration for the paper's note, with its format Aokiji.
    vault = papers.resolve().parent
    vault_id = paths.vault_id(vault)
    slot = json.dumps("cortexReadImport" + uuid.uuid4().hex)

    def evaluate(js):
        result = subprocess.run(["obsidian", f"vault={vault_id}", "eval", f"code={js}"],
                                capture_output=True, encoding="utf-8", timeout=10, check=True)
        values = [line[3:].strip().strip("'\"") for line in result.stdout.splitlines() if line.startswith("=> ")]
        if not values:
            raise ValueError("Obsidian returned no import status")
        return values[-1]

    # The import runs in no other vault than the one that holds the papers folder.
    where = evaluate("app.vault.adapter.basePath")
    if Path(where).resolve() != vault:
        raise ValueError(f"Obsidian answered from the vault {where}, not {vault}; nothing was imported")
    call = f'app.plugins.plugins["obsidian-zotero-desktop-connector"].runImport("Aokiji", {json.dumps(citekey)}, 1)'
    started = evaluate(f"(() => {{ if (app.vault.adapter.basePath !== {json.dumps(where)}) "
                       f"return 'wrong vault: ' + app.vault.adapter.basePath; "
                       f"globalThis[{slot}]='running'; {call}.then(()=>globalThis[{slot}]='done',"
                       f"e=>globalThis[{slot}]='error: '+String(e)); return 'started'; }})()")
    if started != "started":
        raise ValueError(f"Aokiji import not started: {started}")
    until = time.monotonic() + 60
    try:
        while time.monotonic() < until:
            status = evaluate(f"globalThis[{slot}] ?? 'lost'")
            if status == "done":
                return
            if status != "running":
                raise ValueError(f"Aokiji import: {status}")
            time.sleep(0.25)
        raise ValueError("Aokiji import timed out")
    finally:
        evaluate(f"delete globalThis[{slot}]")


def ensure_note(item_key: str, citekey: str, papers: Path) -> Path:
    # The paper's one note, found by its zotero_item_key. A missing one is made by the plugin.
    path = _find_note(papers, item_key)
    if path is not None:
        return path
    if not papers.is_dir():
        raise ValueError(f"The vault has no papers folder: {papers}")
    _import_note(citekey, papers)
    until = time.monotonic() + 10
    while not (path := _find_note(papers, item_key)) and time.monotonic() < until:
        time.sleep(0.2)
    if path is None:
        raise ValueError(f"The plugin made no note for {item_key}")
    return path


def _paper(doc: str, source: bytes, path: Path, project: Path, vault: Path, entry: dict | None, write: bool) -> dict:
    src = _sha(source)
    if entry is not None and entry.get("source") == src:
        return {"doc": doc, "state": "merged", "to": entry.get("note")}
    papers, math_dir = vault / PLACES["papers"], vault / PLACES["math"]
    read, report = check_read.check_file(path, math_dir=math_dir, project=project)
    if report.errors:
        raise ValueError("the read no longer passes its check: " + "; ".join(p.message for p in report.errors))
    topics = read.outputs["math_topics"]
    note = _find_note(papers, read.item_key) if papers.is_dir() else None
    page = read.outputs.get("project_page", "")
    if note is None and not write:
        return {"doc": doc, "state": "new" if entry is None else "changed", "to": None, "parts": list(PARTS),
                **({"project_page": page} if page else {}),
                "why": "no note yet: the plugin makes it at the merge",
                "topics": [topic["name"] for topic in topics]}
    if note is None:
        note = ensure_note(read.item_key, read.citekey, papers)
    before = note.read_bytes()
    text = before.decode("utf-8")
    newline = "\r\n" if "\r\n" in text else "\n"
    # The read's ai_score, code_url and project_url, from its paper state's block or, in a read
    # approved before it, from the old two lines and the project page's line. The note's status,
    # rate and interesting_rate are master's: no part of the merge.
    outputs = read.outputs
    text, added = _with_project_url(text, newline)
    # The note has no region for the project page: its line stands first in the region of the
    # core components, an empty line below it, so that it is read before them.
    values = {"core_components": (check_read.PAGE_LINE + page + newline * 2 if page else "")
              + newline.join(outputs["core_components"].splitlines()).rstrip() + newline,
              "contents": newline.join(outputs["text"].splitlines()).rstrip() + newline,
              "ai_score": check_read.score_text(outputs["ai_score"]), "code_url": outputs["code_url"],
              "project_url": outputs["project_url"]}
    record = entry or {}
    owners, written = dict(record.get("owners", {})), dict(record.get("written", {}))
    parts, kept = [], []
    for field in PARTS:
        start, end = _span(text, field)
        old, new = text[start:end], values[field]
        blank = old == STATE_DEFAULTS[field] if field in STATE_DEFAULTS else not old.strip()
        # A part is the read's while it is blank, or still what the script last wrote there.
        # Once master changed it, it is master's for good.
        if owners.get(field) != "master":
            mine = old == new or (_sha(old.encode()) == written[field] if field in written else blank)
            owners[field] = "read" if mine else "master"
        if owners[field] == "read":
            written[field] = _sha(new.encode())
        if old == new:
            if field == "project_url" and added:
                parts.append(field)
            continue
        if owners[field] == "master":
            kept.append(field)
            continue
        parts.append(field)
        text = text[:start] + new + text[end:]
    place = note.relative_to(vault).as_posix()
    result = {"doc": doc, "state": "new" if entry is None else "changed", "to": place, "parts": parts,
              "kept": kept, "topics": [topic["name"] for topic in topics]}
    if page and "core_components" in parts:
        result["project_page"] = page
    if not write:
        return result
    if text.encode("utf-8") != before:
        _replace(note, text.encode("utf-8"))
    filed = set(record.get("topics", []))
    result["topics"] = math_topics.file_topics(topics, math_dir, note=place, citekey=read.citekey,
                                               previously_filed=filed)
    result["record"] = {"source": src, "note": place, "owners": owners, "written": written,
                        "topics": sorted(filed | {topic["name"] for topic in topics})}
    return result


# --- A math chapter and a lesson's docs: whole files, at the same place under the vault's folders.

def _place(doc: str) -> str:
    kind, _, rest = doc.partition("/")
    return f"{PLACES[kind]}/{rest}"


def _mark(doc: str, data: bytes) -> str:
    return _sha(unticked(data) if has_boxes(doc) else data)


def _file(doc: str, source: bytes, vault: Path, entry: dict | None, write: bool, moving: set[Path]) -> dict:
    place = _place(doc)
    target = math_topics._inside(vault, vault / place)
    current = math_topics._snapshot(target)
    new = with_boxes(source, current) if has_boxes(doc) else source
    result = {"doc": doc, "to": place}
    record = {"source": _sha(source), "file": place, "written": _mark(doc, new)}
    if current is None and entry is not None:
        return {**result, "state": "edited", "why": "master removed or moved it in the vault since the last merge"}
    if current is None or (entry is None and not current.strip()):
        # No file there, or the empty one Obsidian makes when a link to it is clicked.
        result["state"] = "new"
    elif _mark(doc, current) == record["written"]:
        # The vault holds it already. A box master ticked is no change.
        return {**result, "state": "merged", **({"record": record} if write and entry != record else {})}
    elif entry is not None and _mark(doc, current) == entry.get("written"):
        result["state"] = "changed"
    elif entry is not None and entry.get("source") == record["source"]:
        # Master changed the vault's file, and the project holds nothing newer to bring.
        return {**result, "state": "merged"}
    else:
        return {**result, "state": "edited",
                "why": "master edited it in the vault since the last merge" if entry is not None
                else "a file stands there that this script did not write"}
    if doc.startswith("math/"):
        twins = [path for path in (vault / PLACES["math"]).rglob(target.name) if path != target and path not in moving]
        if twins:
            return {**result, "state": "edited", "why": "the vault holds a chapter of this name at "
                    + ", ".join(path.relative_to(vault).as_posix() for path in twins) + ", which is master's"}
    if write:
        if not math_topics._install(vault, target, current, new):
            raise ValueError("the vault's file changed while it was written; run the merge again")
        if current is None:
            os.chmod(target, 0o644)
        result["record"] = record
    return result


def _gone(doc: str, entry: dict, vault: Path, write: bool) -> dict | None:
    # A doc the record knows and the project no longer holds: it was removed or moved there, with
    # master's approval. The vault's file follows only while it is still what the script wrote:
    # it goes to the vault's .trash, never away for good. `trash` says that it does.
    if doc.startswith("papers/"):
        return {"doc": doc, "state": "gone", "to": entry.get("note"),
                "why": "its read is no longer in the project; the note stays as it is"}
    target = math_topics._inside(vault, vault / entry["file"])
    current = math_topics._snapshot(target)
    if current is None:
        return None
    result = {"doc": doc, "state": "gone", "to": entry["file"]}
    if _mark(doc, current) != entry.get("written"):
        return {**result, "why": "master edited the vault's file, so it stays"}
    if write:
        trash = vault / paths.TRASH.name / entry["file"]
        while trash.exists():
            trash = trash.with_name(f"{trash.stem}-{uuid.uuid4().hex[:6]}{trash.suffix}")
        trash.parent.mkdir(parents=True, exist_ok=True)
        os.replace(target, trash)
        root, folder = vault / Path(entry["file"]).parts[0], target.parent
        while folder != root and folder.is_relative_to(root) and not any(folder.iterdir()):
            folder.rmdir()
            folder = folder.parent
    return {**result, "trash": True, "why": ("moved" if write else "would be moved") + " to the vault's .trash"}


def _docs(project: Path) -> dict[str, Path]:
    # Every finished doc of the main checkout, named from its openspec folder.
    found = {}
    for path in sorted((project / paths.READS).glob("*.md")):
        if path.is_file() and not path.is_symlink():
            found[f"papers/{path.name}"] = path
    for kind, folder in (("math", project / paths.CHAPTERS), ("learn", project / paths.LESSONS)):
        for path in sorted(folder.rglob("*")):
            inside = path.relative_to(folder)
            if path.is_file() and not path.is_symlink() and not any(part.startswith(".") for part in inside.parts):
                found[f"{kind}/{inside.as_posix()}"] = path
    return found


def _named(names) -> list[str]:
    return [name.strip().removeprefix("./").removeprefix(paths.DOCS + "/").rstrip("/") for name in names]


def _selected(doc: str, names: list[str]) -> bool:
    return not names or any(doc == name or doc == name + ".md" or doc.startswith(name + "/") for name in names)


def run(project: Path, vault: Path, names=(), *, write: bool = False) -> list[dict]:
    # One result per doc: its state, the place in the vault, and why where it was not written.
    # States: new, changed (written), merged (nothing to do), edited (master's in the vault:
    # never written), gone (no longer in the project), failed.
    project = main_checkout(project)
    vault = Path(vault).resolve()
    if not vault.is_dir():
        raise ValueError(f"The vault is not there: {vault}")
    names = _named(names)
    with locks.folder(project):
        record = load_record(project)
        known = record["docs"]
        docs = _docs(project)
        for name in names:
            if not any(_selected(doc, [name]) for doc in (*docs, *known)):
                raise ValueError(f"Nothing finished under {name}: the main checkout holds no such doc. "
                                 "A doc of a worktree is finished once its worktree is merged")
        chosen = [doc for doc in docs if _selected(doc, names)]
        # A chapter that moved to another category takes its old place with it.
        moved = {Path(doc).name for doc in chosen if doc.startswith("math/")}
        gone = [doc for doc in known if doc not in docs
                and (_selected(doc, names) or (doc.startswith("math/") and Path(doc).name in moved))]
        moving = set()
        for doc in gone:
            try:
                if (_gone(doc, known[doc], vault, False) or {}).get("trash"):
                    moving.add(vault / known[doc]["file"])
            except (OSError, ValueError, KeyError):
                pass
        results, before = [], json.dumps(record, sort_keys=True)
        for doc in chosen:
            try:
                source = docs[doc].read_bytes()
                if doc.startswith("papers/"):
                    result = _paper(doc, source, docs[doc], project, vault, known.get(doc), write)
                else:
                    result = _file(doc, source, vault, known.get(doc), write, moving)
            except (OSError, ValueError, UnicodeError, KeyError, subprocess.SubprocessError) as exc:
                result = {"doc": doc, "state": "failed", "why": str(exc)}
            if "record" in result:
                known[doc] = result.pop("record")
            results.append(result)
        # The old place of a moved chapter stays while its new place could not be written.
        stuck = {Path(result["doc"]).name for result in results
                 if result["doc"].startswith("math/") and result["state"] in ("edited", "failed")}
        for doc in gone:
            if doc.startswith("math/") and Path(doc).name in stuck:
                results.append({"doc": doc, "state": "gone", "to": known[doc].get("file"),
                                "why": "the chapter's new place was not written, so this one stays"})
                continue
            try:
                result = _gone(doc, known[doc], vault, write)
            except (OSError, ValueError, KeyError) as exc:
                results.append({"doc": doc, "state": "failed", "why": str(exc)})
                continue
            if result is not None:
                result.pop("trash", None)
                results.append(result)
            if write:
                del known[doc]
        if write and json.dumps(record, sort_keys=True) != before:
            save_record(project, record)
    return results


def plan(project: Path, vault: Path, names=()) -> list[dict]:
    return run(project, vault, names, write=False)


def merge(project: Path, vault: Path, names=()) -> tuple[list[dict], str]:
    results = run(project, vault, names, write=True)
    return results, commit_record(Path(project).absolute(), "Record the merge to the vault")


def forget(project: Path, names) -> tuple[list[str], str]:
    # On master's word: these docs count as never merged. A file that stands in the vault at
    # their place is still never written over.
    project = main_checkout(project)
    names = _named(names)
    with locks.folder(project):
        record = load_record(project)
        dropped = [doc for doc in record["docs"] if _selected(doc, names)]
        if not names or not dropped:
            raise ValueError("The record knows no doc under " + (", ".join(names) or "(no name given)"))
        for doc in dropped:
            del record["docs"][doc]
        save_record(project, record)
    return dropped, commit_record(project, "Forget what was merged to the vault")


def report(results: list[dict], *, done: bool) -> str:
    lines = []
    for after, before, states in GROUPS:
        rows = [result for result in results if result["state"] in states]
        if not rows:
            continue
        lines.append(f"{after if done else before} ({len(rows)}):")
        for row in rows:
            line = f"  {row['state']:<8} {row['doc']}"
            if row.get("to"):
                line += f" -> {row['to']}"
            notes = []
            if "parts" in row:
                notes.append(", ".join(row["parts"]) or "nothing new for the note")
            if row.get("project_page"):
                notes.append("project page: " + row["project_page"])
            if row.get("kept"):
                notes.append("stayed master's: " + ", ".join(row["kept"]))
            if row.get("why"):
                notes.append(row["why"])
            if row.get("topics"):
                notes.append(("topics filed: " if done else "topics proposed: ") + ", ".join(row["topics"]))
            lines.append(line + (": " + "; ".join(notes) if notes else ""))
    lines.append(f"In the vault already: {sum(result['state'] == 'merged' for result in results)}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=("plan", "merge", "forget"))
    parser.add_argument("docs", nargs="*", help="paths from the project's openspec folder; none: everything finished")
    parser.add_argument("--project", type=Path, help="the project's main checkout; default: the one this is run from")
    parser.add_argument("--vault", type=Path, default=paths.VAULT)
    parser.add_argument("--json", action="store_true", help="print the results as JSON")
    args = parser.parse_args(argv)
    project = args.project or paths.checkout(Path.cwd()) or paths.PROJECT
    try:
        if args.action == "forget":
            dropped, state = forget(project, args.docs)
            print(json.dumps({"forgotten": dropped, "record": state}, ensure_ascii=False) if args.json
                  else "Forgotten: " + ", ".join(dropped) + f"\nThe record: {state}")
            return 0
        if args.action == "merge":
            results, state = merge(project, args.vault, args.docs)
        else:
            results, state = plan(project, args.vault, args.docs), None
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"{exc}\n")
    if args.json:
        print(json.dumps({"docs": results, **({"record": state} if state else {})}, ensure_ascii=False))
    else:
        print(report(results, done=args.action == "merge") + (f"\nThe record: {state}" if state else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
