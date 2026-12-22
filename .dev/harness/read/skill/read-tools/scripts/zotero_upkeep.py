"""Upkeep of master's Zotero library: a plan of numbered rows, written only for the rows master
approved, with a record an undo reads.

    zotero_upkeep.py plan duplicates|reading-times --out <plan.json>
    zotero_upkeep.py apply --plan <plan.json> --rows 1,2,5 | --rows all
    zotero_upkeep.py undo --record <record.json> [--rows 1,2]

A row is a list of changes to single items. It is written only while every item it touches, and
everything under it, is still what the plan saw. Nothing is ever deleted: an item leaves through
Zotero's trash (`deleted`), from which the undo takes it back until Zotero empties it. Zotero's
local API erases an item for good on DELETE, so this script never sends one.
"""

from __future__ import annotations

import argparse
import datetime
import html
import json
import os
import re
from collections import defaultdict
from pathlib import Path
from typing import TYPE_CHECKING, Any

if __package__:
    from . import import_candidates as importer, locks, paths, survey_add as survey, zotero_local
else:
    import import_candidates as importer
    import locks
    import paths
    import survey_add as survey
    import zotero_local

if TYPE_CHECKING:
    from pyzotero.zotero import Zotero

PLAN, RECORD = "cortex.zotero-upkeep-plan/1", "cortex.zotero-upkeep-record/1"
NO_PAPER = survey.NO_ITEMS
VENUE_FIELDS = ("publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle")
# What changes by itself: a sync, a look at a PDF. No change of master's.
PASSING = {"version", "dateModified", "lastRead"}
READING = re.compile(r"^([A-Z0-9]{8}) (\{.*\})$")
REPLACES = "dc:replaces"


def now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def count(n: int, what: str) -> str:
    return f"{n} {what}" + ("" if n == 1 else "s")


def words(note: dict) -> str:
    # A note's text without its markup.
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", note.get("note") or "")).split())


# ---- the library ----

class Library:
    """Every item of the library as it was read once, trash left out: its data, and what lies under it."""

    def __init__(self, items: list[dict], version: int = 0):
        self.version = version
        self.data = {i["key"]: i["data"] for i in items}
        self.owner = next((i["library"]["id"] for i in items if i.get("library")), None)
        self.under: dict[str, list[str]] = defaultdict(list)
        for key, data in self.data.items():
            if data.get("parentItem"):
                self.under[data["parentItem"]].append(key)

    def papers(self) -> list[str]:
        return [k for k, d in self.data.items() if d["itemType"] not in NO_PAPER]

    def kids(self, key: str, kind: str) -> list[dict]:
        return [self.data[k] for k in self.under.get(key, ()) if self.data[k]["itemType"] == kind]

    def pdfs(self, key: str) -> list[dict]:
        return [a for a in self.kids(key, "attachment") if a.get("contentType") == "application/pdf"]

    def marks_on(self, key: str) -> int:
        # How many annotations lie on the paper's PDFs.
        return sum(len(self.kids(a["key"], "annotation")) for a in self.kids(key, "attachment"))

    def whole(self, key: str) -> list[str]:
        # The item and everything under it.
        return [key] + [k for child in self.under.get(key, ()) for k in self.whole(child)]


def ask(zot: Zotero, since: int = 0) -> tuple[list[dict], int]:
    # The items that came or changed after that version of the library, annotations with them, and
    # the version now. All in one answer: Zotero's app pages only when asked to, and slowly.
    answer = zot.client.get(f"{zot.endpoint}/users/0/items", params={"since": since}, timeout=300)
    if answer.status_code != 200:
        raise ValueError(f"Zotero answered {answer.status_code}: {' '.join(answer.text.split())}")
    return answer.json(), int(answer.headers["Last-Modified-Version"])


def read(zot: Zotero) -> Library:
    return Library(*ask(zot))


def settled(data: dict | None) -> dict | None:
    # An item's data as it is compared: without what changes by itself, and in one order.
    if data is None:
        return None
    out = {k: v for k, v in data.items() if k not in PASSING and v not in ("", None, [], {}, False, 0)}
    if out.get("collections"):
        out["collections"] = sorted(out["collections"])
    if out.get("tags"):
        out["tags"] = sorted(([t["tag"], t.get("type") or 0] for t in out["tags"]))
    if out.get("relations"):
        out["relations"] = {k: sorted([v] if isinstance(v, str) else v) for k, v in out["relations"].items()}
    return out


# ---- rows ----

def row(library: Library, number: int, text: str, steps: list[tuple[str, dict]], ticked: bool = True) -> dict:
    # A row with what it writes and all it saw: each item it touches, and everything under it.
    seen = {k: library.data[k] for key, _ in steps for k in library.whole(key)}
    return {"id": str(number), "text": text, "ticked": ticked,
            "steps": [{"key": key, "set": change} for key, change in steps], "seen": seen}


TRASH = {"deleted": 1}


# ---- duplicates ----

def groups(library: Library) -> list[list[str]]:
    # The papers that are one work, by the rule an add uses (survey_add.same).
    marks = {k: survey.marks(library.data[k]) for k in library.papers()}
    top = {k: k for k in marks}

    def head(key: str) -> str:
        while top[key] != key:
            key = top[key]
        return key

    for name in ("doi", "arxiv", "title"):
        alike = defaultdict(list)
        for key, mark in marks.items():
            if getattr(mark, name):
                alike[getattr(mark, name)].append(key)
        for keys in alike.values():
            for n, a in enumerate(keys):
                for b in keys[n + 1:]:
                    if survey.same(marks[a], marks[b]):
                        top[head(b)] = head(a)
    found = defaultdict(list)
    for key in marks:
        found[head(key)].append(key)
    return [keys for keys in found.values() if len(keys) > 1]


def by_number(library: Library, keys: list[str]) -> bool:
    # Whether a DOI or an arXiv number they share makes all of these one work.
    marks = [survey.marks(library.data[k]) for k in keys]
    reached, rest = [marks[0]], marks[1:]
    while found := next((m for m in rest if any(survey.same(m, r) in ("doi", "arxiv") for r in reached)), None):
        reached.append(found)
        rest.remove(found)
    return not rest


def venue(data: dict) -> str:
    return next((data[f] for f in VENUE_FIELDS if data.get(f)), "")


def published(data: dict) -> bool:
    # A paper of a conference, a journal or a book that says where or by what DOI. An article
    # with neither says nothing of a publication.
    doi = importer._identifiers(data)[1]
    return (data["itemType"] not in {"preprint", "webpage", "document", "manuscript"}
            and bool(venue(data) or (doi and not doi.startswith("10.48550/"))))


def keeper(library: Library, keys: list[str]) -> str:
    # The copy that stays: the published one; else the one that holds annotations, a PDF, the
    # newest version, notes, more collections. A web page never stays before a paper.
    def rank(key: str) -> tuple:
        d = library.data[key]
        return (d["itemType"] != "webpage", published(d), library.marks_on(key), bool(library.pdfs(key)),
                d.get("date") or "", len(library.kids(key, "note")), len(d.get("collections") or []), d["dateAdded"])
    return max(keys, key=rank)


KINDS = {"preprint": "preprint", "conferencePaper": "conference paper", "journalArticle": "journal article",
         "bookSection": "book section", "webpage": "web page"}


def called(library: Library, key: str) -> str:
    # A copy in a few words: its kind, where and when, what master did on it, its key.
    d, marked = library.data[key], library.marks_on(key)
    parts = [KINDS.get(d["itemType"], d["itemType"]), venue(d), d.get("date") or "no date",
             count(marked, "annotation") if marked else "", "" if library.pdfs(key) else "no PDF",
             f"added {d['dateAdded'][:10]}"]
    return ", ".join(p for p in parts if p) + f" [{key}]"


def merge(library: Library, number: int, keys: list[str]) -> dict:
    # One group as a row. The copy that stays keeps its own fields and its PDF; it gains the
    # collections, tags and notes of the others, their arXiv number where it has none, a web
    # page's address, and Zotero's own mark of a merge. A PDF moves over only when it holds
    # annotations or the copy that stays has none. The others go to the trash last.
    stays = keeper(library, keys)
    kept, gains, steps = library.data[stays], [], []
    change: dict[str, Any] = {}
    collections, tags = list(kept.get("collections") or []), {t["tag"]: t for t in kept.get("tags") or []}
    extra, notes = kept.get("extra") or "", {words(n) for n in library.kids(stays, "note")}
    arxiv, has_pdf = importer._identifiers(kept)[0], bool(library.pdfs(stays))
    replaced = kept.get("relations", {}).get(REPLACES) or []
    replaced = [replaced] if isinstance(replaced, str) else list(replaced)
    lines, moved = [], defaultdict(int)
    leave = [k for k in keys if k != stays]
    for key in leave:
        data = library.data[key]
        collections += [c for c in data.get("collections") or [] if c not in collections]
        for tag in data.get("tags") or []:
            tags.setdefault(tag["tag"], tag)
        number_of = importer._identifiers(data)[0]
        if number_of and not arxiv:
            arxiv = number_of
            lines.append(f"arXiv: {arxiv}")
        if data["itemType"] == "webpage" and data.get("url"):
            lines.append(f"Project page: {data['url']}")
        if library.owner:
            replaced.append(f"http://zotero.org/users/{library.owner}/items/{key}")
        for note in library.kids(key, "note"):
            if words(note) not in notes:
                notes.add(words(note))
                steps.append((note["key"], {"parentItem": stays}))
                moved["note"] += 1
        for item in library.kids(key, "attachment"):
            pdf, marked = item.get("contentType") == "application/pdf", library.kids(item["key"], "annotation")
            if (pdf and (marked or not has_pdf)) or (not pdf and item.get("contentType") != "text/html"):
                has_pdf = has_pdf or pdf
                steps.append((item["key"], {"parentItem": stays}))
                moved["annotated PDF" if marked else "PDF" if pdf else "attachment"] += 1
    if len(collections) > len(kept.get("collections") or []):
        change["collections"] = collections
        gains.append(count(len(collections) - len(kept.get("collections") or []), "collection"))
    if len(tags) > len(kept.get("tags") or []):
        change["tags"] = list(tags.values())
        gains.append(count(len(tags) - len(kept.get("tags") or []), "tag"))
    if lines:
        change["extra"] = "\n".join(filter(None, [extra.rstrip("\n"), *lines]))
        gains += [f"in Extra \"{line}\"" for line in lines]
    if library.owner:
        change["relations"] = {**kept.get("relations", {}), REPLACES: replaced}
    gains += [count(n, what) for what, n in moved.items()]
    text = "\n".join([kept["title"], f"  stays: {called(library, stays)}",
                      *(f"  goes:  {called(library, k)}" for k in leave),
                      *([f"  gains: {', '.join(gains)}"] if gains else [])])
    # The copy that stays is written first and the others leave last, so that a merge that stops
    # half way has lost nothing.
    return row(library, number, text, [*([(stays, change)] if change else []), *steps, *((k, TRASH) for k in leave)],
               ticked=by_number(library, keys))


def plan_duplicates(library: Library) -> dict:
    found = groups(library)
    found.sort(key=lambda keys: (not by_number(library, keys), library.data[keeper(library, keys)]["title"].casefold()))
    return {"rows": [merge(library, n, keys) for n, keys in enumerate(found, 1)]}


# ---- reading times ----

def plan_reading_times(library: Library) -> dict:
    # The notes an add-on that is gone kept its reading times in, `<KEY> {"readingTime": …}`, and
    # its own item with those under it: one row to the trash, and a table of the times saved
    # before. Where a paper has two logs, each page counts with its longer time.
    logs, notes = defaultdict(lambda: defaultdict(float)), []
    for key, data in library.data.items():
        found = READING.match(words(data)) if data["itemType"] == "note" else None
        if not found:
            continue
        try:
            times = json.loads(found[2])["readingTime"].get("data") or {}
        except (ValueError, KeyError, AttributeError):
            continue
        notes.append(key)
        for page, seconds in times.items():
            logs[found[1]][page] = max(logs[found[1]][page], float(seconds))
    if not notes:
        return {"rows": []}
    owners = {library.data[k].get("parentItem") for k in notes} - {None}
    # An item goes with its notes only when it is the add-on's own: no paper, nothing else in it.
    own = [k for k in owners if library.data[k]["itemType"] == "computerProgram" and set(library.under[k]) <= set(notes)]
    leave = own + [k for k in notes if library.data[k].get("parentItem") not in own]
    table = ["# Reading times", "",
             "How long each paper's PDF was open in Zotero, as an add-on that is gone logged it "
             f"({min(library.data[k]['dateAdded'][:10] for k in notes)} to {max(library.data[k]['dateModified'][:10] for k in notes)}). "
             "The log names no unit; the minutes take it as seconds. "
             "Where a paper had two logs, each page counts with its longer time.", "",
             "| Minutes | Pages | Paper | Zotero key |", "|---:|---:|---|---|"]
    for key, times in sorted(logs.items(), key=lambda entry: -sum(entry[1].values())):
        title = library.data.get(key, {}).get("title", "(no longer in the library)").replace("|", "\\|")
        table.append(f"| {sum(times.values()) / 60:.1f} | {len(times)} | {title} | {key} |")
    text = (f"Reading times of an add-on that is gone: {len(notes)} notes"
            + (f", and its own item \"{library.data[own[0]]['title']}\" [{own[0]}]" if own else "") + " to the trash")
    return {"rows": [row(library, 1, text, [(k, TRASH) for k in leave])],
            "save": {"reading-times.md": "\n".join(table) + "\n"}}


PLANS = {"duplicates": plan_duplicates, "reading-times": plan_reading_times}


# ---- writing ----

class Changed(ValueError):
    """An item is no longer what the plan, or the record, holds."""


def look(zot: Zotero, key: str) -> tuple[dict | None, str]:
    # One item as Zotero holds it now, in the trash or not, with the version a write must name.
    answer = zot.client.get(f"{zot.endpoint}/users/0/items/{key}")
    if answer.status_code == 404:
        return None, "0"
    if answer.status_code != 200:
        raise ValueError(f"Zotero answered {answer.status_code}: {' '.join(answer.text.split())}")
    item = answer.json()
    return item["data"], str(item["version"])


def patch(zot: Zotero, key: str, change: dict, version: str) -> None:
    # Change these fields of one item and nothing else, only while it is that version.
    answer = zot.client.patch(f"{zot.endpoint}/users/0/items/{key}", json=change, headers={
        "Zotero-API-Version": "3", "Zotero-Server-ID": zot.server_id, "Zotero-API-Key": zot.local_api_key,
        "If-Unmodified-Since-Version": version})
    if answer.status_code == 412:
        raise Changed(f"{key} changed in Zotero")
    if answer.status_code != 204:
        raise ValueError(f"Zotero answered {answer.status_code}: {' '.join(answer.text.split())}")


def keep(path: Path, doc: dict) -> None:
    # Write a file whole or not at all.
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".part")
    temp.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(temp, path)


def unchanged(zot: Zotero, planned: dict, version: int) -> None:
    # The items of a row, and all that lies under them, are what the plan saw, each looked at by
    # itself: the library's listing leaves out what master put in the trash meanwhile. What came
    # under one of them since is found in the listing of what is new, and an annotation only
    # there: Zotero does not list it under its PDF.
    seen = planned["seen"]
    for key, data in seen.items():
        if settled(look(zot, key)[0]) != settled(data):
            raise Changed(f"{key} changed since the plan")
    for item in ask(zot, version)[0]:
        if item["key"] not in seen and item["data"].get("parentItem") in seen:
            raise Changed(f"{item['key']} came under {item['data']['parentItem']} since the plan")


def apply(zot: Zotero, plan: dict, chosen: set[str], record_file: Path) -> dict:
    # Write the chosen rows, one item at a time. The record is saved before the first write and
    # after each, with every item before and after, so that a run that stops can be undone.
    if plan["server"] != zot.server_id:
        raise ValueError("The plan was made from another Zotero database")
    rows = [r for r in plan["rows"] if r["id"] in chosen]
    if missing := chosen - {r["id"] for r in rows}:
        raise ValueError(f"The plan has no row {', '.join(sorted(missing))}")
    record = {"schema": RECORD, "kind": plan["kind"], "planned_at": plan["created_at"], "applied_at": now(),
              "rows": [{"id": r["id"], "text": r["text"], "state": "waiting", "why": "", "steps": []} for r in rows]}
    for name, text in (plan.get("save") or {}).items():
        file = record_file.parent / name
        if file.exists() and file.read_text(encoding="utf-8") != text:
            raise ValueError(f"{file} is there already and holds something else")
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")
    keep(record_file, record)
    for planned, done in zip(rows, record["rows"]):
        try:
            unchanged(zot, planned, plan["version"])
            for step in planned["steps"]:
                before, version = look(zot, step["key"])
                if settled(before) != settled(planned["seen"][step["key"]]):
                    raise Changed(f"{step['key']} changed since the plan")
                entry = {"key": step["key"], "set": step["set"], "before": before, "after": None}
                done["steps"].append(entry)
                keep(record_file, record)
                patch(zot, step["key"], step["set"], version)
                entry["after"], _ = look(zot, step["key"])
                keep(record_file, record)
                if wrong := [f for f, v in step["set"].items()
                             if settled({f: v}) != settled({f: (entry["after"] or {}).get(f)})]:
                    raise ValueError(f"{step['key']}: Zotero did not take {', '.join(wrong)}")
            done["state"] = "written"
        except Exception as exc:
            written = any(s["after"] for s in done["steps"])
            done.update(state="part" if written else "skipped" if isinstance(exc, Changed) else "failed",
                        why=zotero_local.said(exc))
        keep(record_file, record)
    return record


def back(before: dict, after: dict) -> dict:
    # What takes an item from after to before again.
    blank = {list: [], dict: {}, int: 0, bool: 0}
    return {f: before[f] if f in before else False if f == "parentItem" else blank.get(type(after[f]), "")
            for f in {**before, **after} if f not in PASSING and before.get(f) != after.get(f)}


def undo(zot: Zotero, record: dict, chosen: set[str] | None, record_file: Path) -> list[dict]:
    # Take the chosen rows back, the last change first. All items of a row are looked at before
    # the first is written: taking an item out of the trash makes Zotero drop its mark of the merge.
    out = []
    for done in record["rows"]:
        steps = [s for s in done["steps"] if s["after"]]
        if not steps or done["state"] == "undone" or (chosen is not None and done["id"] not in chosen):
            continue
        answer = {"id": done["id"], "text": done["text"], "state": "undone", "why": ""}
        out.append(answer)
        try:
            for step in steps:
                data, _ = look(zot, step["key"])
                if data is None:
                    raise Changed(f"{step['key']} is gone from Zotero's trash")
                if settled(data) not in (settled(step["after"]), settled(step["before"])):
                    raise Changed(f"{step['key']} was changed since")
            for step in reversed(steps):
                data, version = look(zot, step["key"])
                if change := back(step["before"], data):
                    patch(zot, step["key"], change, version)
            if left := [s["key"] for s in steps if settled(look(zot, s["key"])[0]) != settled(s["before"])]:
                raise ValueError(f"not wholly as before: {', '.join(left)}")
            done["state"] = "undone"
        except Exception as exc:
            answer.update(state="skipped" if isinstance(exc, Changed) else "failed", why=zotero_local.said(exc))
        keep(record_file, record)
    return out


# ---- the command ----

def shown(rows: list[dict]) -> str:
    # The plan as master reads it: each row with its number, [x] where it is ticked at the start.
    return "\n".join(f"{r['id']:>3} [{'x' if r['ticked'] else ' '}] " + r["text"].replace("\n", "\n        ") for r in rows)


def picked(value: str, plan_rows: list[dict]) -> set[str]:
    return {r["id"] for r in plan_rows} if value == "all" else {v.strip() for v in value.split(",") if v.strip()}


def load(path: Path, schema: str) -> dict:
    doc = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(doc, dict) or doc.get("schema") != schema:
        raise ValueError(f"{path} is not {schema}")
    return doc


def main(argv: list[str] | None = None) -> int:
    # A plan writes nothing to Zotero. An apply and an undo stop before anything when Zotero
    # takes no writes; one of them runs at a time, and none while a survey adds its works.
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    make = commands.add_parser("plan")
    make.add_argument("kind", choices=PLANS)
    make.add_argument("--out", type=Path, required=True)
    write = commands.add_parser("apply")
    write.add_argument("--plan", type=Path, required=True)
    write.add_argument("--rows", required=True, help="the numbers master approved, or all")
    write.add_argument("--records", type=Path, default=paths.UPKEEP_RECORDS)
    take = commands.add_parser("undo")
    take.add_argument("--record", type=Path, required=True)
    take.add_argument("--rows")
    args = parser.parse_args(argv)
    try:
        zot, cannot = zotero_local.connect()
        if args.command == "plan":
            library = read(zot)
            plan = {"schema": PLAN, "kind": args.kind, "created_at": now(), "server": getattr(zot, "server_id", None),
                    "version": library.version, **PLANS[args.kind](library)}
            keep(args.out, plan)
            print(shown(plan["rows"]) or "Nothing to do.")
            if cannot:
                print(cannot)
            return 0
        if cannot:
            raise ValueError(cannot)
        survey.LOCK.parent.mkdir(parents=True, exist_ok=True)
        with survey.LOCK.open("wb") as lock:
            locks.take(lock)
            if args.command == "apply":
                plan = load(args.plan, PLAN)
                stamp = datetime.datetime.now().strftime("%y%m%d-%H%M%S")
                file = args.records / f"{stamp}-{plan['kind']}.json"
                rows = apply(zot, plan, picked(args.rows, plan["rows"]), file)["rows"]
                print(f"Record: {file}")
            else:
                record = load(args.record, RECORD)
                rows = undo(zot, record, picked(args.rows, record["rows"]) if args.rows else None, args.record)
    except (ValueError, KeyError, OSError) as exc:
        parser.exit(1, f"{exc}\n")
    except Exception as exc:  # Zotero's own refusals and the network's: said in one line.
        parser.exit(1, f"{zotero_local.said(exc)}\n")
    for r in rows:
        print(f"{r['id']:>3} {r['state']}: {r['text'].splitlines()[0]}" + (f" ({r['why']})" if r["why"] else ""))
    return int(any(r["state"] not in ("written", "undone") for r in rows))


if __name__ == "__main__":
    raise SystemExit(main())
