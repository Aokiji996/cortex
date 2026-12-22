"""Check publication venues on demand and keep the watch record in the vault."""

from __future__ import annotations

import tempfile
from typing import Literal, TypedDict
if __package__:
    from . import locks, paths
else:
    import locks
    import paths

State = Literal["watching", "published", "report", "ignored"]

import argparse
import os
import importlib.util
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Iterator

SCRIPTS = Path(__file__).resolve().parent


def _load(name: str, file: str) -> Any:
    """Loads a sibling script as a module (their file names are not importable)."""
    if __package__:
        name = f"{__package__}.{name}"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / file)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


rv = _load("resolve_arxiv_venues", "resolve_arxiv_venues.py")
render = rv.render

S2_BATCH = 500
S2_FIELDS = (
    "title,venue,publicationVenue,year,publicationDate,publicationTypes,journal,externalIds,"
    "authors"
)
ARXIV_BATCH = 100
# arXiv's rule: at least 3 s between calls to its API.
ARXIV_PAUSE_S = 5.0
ARXIV_TRIES = 3
ARXIV_BACKOFF_S = (60.0, 180.0)
ARXIV_TIMEOUT_S = 60
REPORT_AUTHORS = 50
ATOM = "{http://www.w3.org/2005/Atom}"
ARXIV = "{http://arxiv.org/schemas/atom}"
ID_RE = re.compile(r"abs/(.+?)(v\d+)?$")
YEAR_RE = re.compile(r"(?<![\d.])((?:19|20)\d{2})(?![\d.])")
ACCEPT_RE = re.compile(
    r"\b(accepted|to appear|published|camera[- ]ready|oral|spotlight|highlight|appears in"
    r"|presented at|in proceedings)\b",
    re.IGNORECASE,
)
REJECT_RE = re.compile(
    r"\b(submitted|under review|in submission|in review|rejected)\b", re.IGNORECASE
)
TITLE_REPORT_RE = re.compile(
    r"\b(technical report|tech report|system card|model card|white ?paper)\b", re.IGNORECASE
)
COMMENT_REPORT_RE = re.compile(r"\btech(?:nical)? report\b", re.IGNORECASE)
WORKSHOP_RE = re.compile(r"\bworkshops?\b", re.IGNORECASE)
BARE_WORDS = 10
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def batches(items: list, n: int) -> Iterator[list]:
    # Yield consecutive groups of at most n items in their original order.
    for i in range(0, len(items), n):
        yield items[i : i + n]


def parse_atom(text: str) -> dict[str, dict]:
    # Index Atom entries by bare arXiv ID with version, date, journal reference, comment and author count.
    out: dict[str, dict] = {}
    for entry in ET.fromstring(text).iter(f"{ATOM}entry"):
        found = ID_RE.search((entry.findtext(f"{ATOM}id") or "").strip())
        if found is None:
            continue
        updated = (entry.findtext(f"{ATOM}updated") or "")[:10] or None
        out[found.group(1)] = {
            "version": found.group(2),
            "date": updated,
            "title": " ".join((entry.findtext(f"{ATOM}title") or "").split()) or None,
            "authors": len(entry.findall(f"{ATOM}author")),
            "journal_ref": _text(entry.findtext(f"{ARXIV}journal_ref")),
            "comment": _text(entry.findtext(f"{ARXIV}comment")),
        }
    return out


def _text(value: str | None) -> str | None:
    value = " ".join((value or "").split())
    return value or None


def map_venue(raw: str | None, table: Any) -> str | None:
    """The table's abbreviation of a raw venue, or None for an unknown one (arXiv is none)."""
    if not raw:
        return None
    abbrev = render.abbreviate(raw, table.rules)
    return None if abbrev in (None, "arXiv") else abbrev


def is_workshop(abbrev: str | None, table: Any) -> bool:
    # Identify workshop abbreviations through the venue table's workshop rules.
    for rule in table.rules:
        if rule.abbrev == abbrev:
            return any(
                phrase.startswith("workshop") for alt in rule.alternatives for phrase in alt
            )
    return False


def journal_ref_venue(ref: str | None, table: Any) -> tuple[str, int] | None:
    # Match the journal reference against the venue table and extract its year.
    if not ref:
        return None
    abbrev = map_venue(ref, table)
    years = YEAR_RE.findall(ref)
    if abbrev is None or not years:
        return None
    return abbrev, int(years[-1])


def comment_acceptance(comment: str | None, table: Any) -> tuple[str, int, str] | None:
    # Find an affirmative acceptance clause that identifies a venue and year.
    if not comment or REJECT_RE.search(comment):
        return None
    for clause in re.split(r"[.;:]\s+|\s+-\s+|\n", comment):
        years = YEAR_RE.findall(clause)
        if not years:
            continue
        abbrev = map_venue(clause, table)
        if abbrev is None:
            continue
        bare = re.sub(r"\(.*?\)", " ", clause)
        if ACCEPT_RE.search(clause) or len(bare.split()) <= BARE_WORDS:
            return abbrev, int(years[0]), clause
    return None


def workshop_label(abbrev: str, venue_year: int, evidence: str, table: Any) -> str | None:
    """The workshop a find is, or None for a main venue: a workshop row of the table
    ("CVPRW 2025"), or a main venue whose evidence names a workshop ("ICRA workshop 2026").
    S2's names come as no evidence: the table has mapped them, and an official name may say
    workshop for a main venue ("IEEE Workshop/Winter Conference on Applications of Computer
    Vision" is WACV)."""
    if is_workshop(abbrev, table):
        return f"{abbrev} {venue_year}"
    if WORKSHOP_RE.search(evidence):
        return f"{abbrev} workshop {venue_year}"
    return None


def report_reason(
    item_type: str | None,
    title: str | None,
    comment: str | None,
    authors: int,
) -> str | None:
    # Check Zotero item type, report wording in the title or comment, then at least 50 authors.
    if item_type == "report":
        return "item type report"
    found = TITLE_REPORT_RE.search(title or "")
    if found:
        return f"the title says {found.group(1).lower()}"
    if COMMENT_REPORT_RE.search(comment or ""):
        return "the comment says technical report"
    if authors >= REPORT_AUTHORS:
        return f"{authors} authors"
    return None


def decide(
    item: dict,
    found: dict | None,
    atom: dict | None,
    table: Any,
    *,
    first: bool,
) -> dict:
    # Consider mapped Semantic Scholar venue, arXiv journal reference, then acceptance comment.
    # Retain workshop evidence and continue looking for a main venue. Next try raw Semantic Scholar venue.
    # If only a workshop is found, record it and keep watching. On the first check apply report_reason.
    # Otherwise keep watching. Retain the matched rule, source, newest version and any missing arXiv answer.
    year = item.get("year")
    row = rv.classify(
        {"title": item.get("title") or "", "extra": "", "date": (str(year),) if year else None},
        found,
        "arxiv" if found is not None else None,
        table,
    )
    out = {
        "state": "watching",
        "rule": None,
        "venue": None,
        "venue_year": None,
        "mapped": None,
        "source": None,
        "workshop": None,
        "arxiv_version": atom["version"] if atom else None,
        "arxiv_version_date": atom["date"] if atom else None,
        # The row says when arXiv gave nothing, whatever S2 gave.
        "detail": "arxiv: unavailable" if atom is None else None,
        "s2": row.get("evidence"),
        "journal_ref": atom["journal_ref"] if atom else None,
        "comment": atom["comment"] if atom else None,
    }
    # Each find with the text it came from: a workshop is told by its table row or by that
    # text naming a workshop.
    candidates = []
    if row["class"] == "published":
        candidates.append((row["mapped_venue"], row["year"], "s2", "s2", ""))
    if atom:
        ref = journal_ref_venue(atom["journal_ref"], table)
        if ref:
            candidates.append((*ref, "arxiv-journal-ref", "journal_ref", atom["journal_ref"]))
        said = comment_acceptance(atom["comment"], table)
        if said:
            abbrev, venue_year, clause = said
            candidates.append((abbrev, venue_year, "arxiv-comment", "comment", clause))
    for abbrev, venue_year, source, rule, evidence in candidates:
        workshop = workshop_label(abbrev, venue_year, evidence, table)
        if workshop:
            out["workshop"] = out["workshop"] or workshop
            continue
        out.update(
            {"state": "published", "rule": rule, "venue": abbrev, "venue_year": venue_year,
             "mapped": True, "source": source}
        )
        return out
    if row["class"] == "unmapped" and WORKSHOP_RE.search(row["mapped_venue"] or ""):
        out["workshop"] = out["workshop"] or f"{row['mapped_venue']} {row['year']}"
    elif row["class"] == "unmapped":
        out.update(
            {"state": "published", "rule": "unmapped", "venue": row["mapped_venue"],
             "venue_year": row["year"], "mapped": False, "source": "s2"}
        )
        return out
    if out["workshop"]:
        out["rule"] = "workshop"
    authors = max(len((found or {}).get("authors") or []), (atom or {}).get("authors") or 0)
    if first:
        why = report_reason(
            item.get("item_type"), item.get("title"), atom["comment"] if atom else None, authors
        )
        if why:
            out.update({"state": "report", "rule": "report", "detail": why})
            return out
    if atom is not None and row["reason"]:
        out["detail"] = row["reason"]
    out["rule"] = out["rule"] or "none"
    return out


class ArxivDown(Exception):
    """arXiv did not answer a batch after the retries."""


def s2_lookup(
    papers: list[dict],
    s2: str,
    key: str | None,
    interval: float,
) -> dict[str, dict | None]:
    # Batch only the watched arXiv IDs through the resolver's rate-limited Semantic Scholar request.
    found: dict[str, dict | None] = {}
    url = f"{s2}/graph/v1/paper/batch?fields={S2_FIELDS}"
    for batch in batches([p["arxiv_id"] for p in papers], S2_BATCH):
        answers = rv.s2_request(
            "POST", url, {"ids": [f"ARXIV:{a}" for a in batch]}, key=key, interval=interval
        )
        if not isinstance(answers, list) or len(answers) != len(batch):
            raise rv.S2Error("Semantic Scholar returned an incomplete batch")
        for arxiv, answer in zip(batch, answers):
            found[arxiv] = answer if isinstance(answer, dict) else None
    return found


def arxiv_lookup(
    ids: list[str],
    arxiv: str,
    *,
    pause: float,
    timeout: float,
    backoff: tuple[float, ...],
) -> tuple[dict[str, dict], str]:
    # Fetch Atom batches by arXiv ID with pauses and bounded retries. Keep successful batches.
    # If arXiv stays unavailable, mark the missing evidence and continue with Semantic Scholar alone.
    out: dict[str, dict] = {}
    state = "ok"
    first = True
    for batch in batches(ids, ARXIV_BATCH):
        url = f"{arxiv}/api/query?id_list={','.join(batch)}&max_results={len(batch)}"
        for attempt in range(ARXIV_TRIES):
            if not first:
                time.sleep(pause)
            first = False
            try:
                request = urllib.request.Request(url, headers={"Accept": "application/atom+xml"})
                with _OPENER.open(request, timeout=timeout) as response:
                    out.update(parse_atom(response.read().decode("utf-8", "replace")))
                break
            except urllib.error.HTTPError as e:
                retry = e.code == 429 or e.code >= 500
                print(f"arxiv: HTTP {e.code} on try {attempt + 1}", file=sys.stderr)
            except (OSError, ValueError, ET.ParseError) as e:
                retry = True
                print(f"arxiv: {type(e).__name__}: {e} on try {attempt + 1}", file=sys.stderr)
            if not retry or attempt + 1 >= ARXIV_TRIES:
                state = "unavailable"
                break
            time.sleep(backoff[min(attempt, len(backoff) - 1)])
        if state == "unavailable":
            break
    return out, state




def main(argv: list[str] | None = None) -> int:
    # For master's console run take the writer lock, load paths.VENUE_WATCH and fetch all Zotero papers.
    # Reconcile the record, then run the selected check or manual state change. Save once and report.
    # Use the same locked update for state changes requested in chat.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--record", type=Path, default=paths.VENUE_WATCH)
    parser.add_argument("--zotero", default=rv.DEFAULT_ZOTERO)
    parser.add_argument("--items", help="comma-separated Zotero item keys")
    parser.add_argument("--set-state", choices=("watch", "watching", "ignored", "report"))
    args = parser.parse_args(argv)
    keys = {k.strip() for k in args.items.split(",") if k.strip()} if args.items is not None else None
    if args.set_state and not keys:
        parser.error("--set-state requires --items")
    path = args.record
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_suffix(path.suffix + ".lock").open("a+b") as lock:
        locks.take(lock)
        entries = load_record(path)
        papers = render.fetch_library(args.zotero)
        reconcile(entries, papers)
        if args.set_state:
            for key in sorted(keys):
                if key not in entries:
                    parser.error(f"unknown watch item: {key}")
                set_state(entries[key], "watching" if args.set_state == "watch" else args.set_state)
            report = {"updated": sorted(keys), "state": args.set_state}
        else:
            report = check(entries, papers, keys)
        save_record(path, entries)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


class WatchEntry(TypedDict):
    arxiv_id: str | None
    state: State
    venue: str | None
    venue_year: int | None
    source: str | None
    mapped: bool | None
    found_at: str | None
    workshop: str | None
    arxiv_version: str | None
    arxiv_version_date: str | None
    set_by: Literal["master", "check"]
    gone: bool
    first_checked: str | None
    last_checked: str | None
    history: list[dict]


def load_record(path: Path) -> dict[str, WatchEntry]:
    # Read the JSON keyed by Zotero item key. Start empty only when the file is missing.
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    if not isinstance(record, dict) or any(
        not isinstance(entry, dict) or entry.get("state") not in {"watching", "published", "report", "ignored"}
        or not isinstance(entry.get("history"), list) for entry in record.values()
    ):
        raise ValueError("Invalid venue watch record")
    return record


def save_record(path: Path, entries: dict[str, WatchEntry]) -> None:
    # Stage complete JSON beside the record. Preserve the previous bytes in a sibling backup,
    # then atomically replace the record while the caller holds the writer lock.
    def replace(target: Path, data: bytes) -> None:
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as output:
            temp = Path(output.name)
            try:
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
                if target.exists():
                    temp.chmod(target.stat().st_mode & 0o777)
                output.close()
                os.replace(temp, target)
            finally:
                output.close()  # Windows removes no open file
                temp.unlink(missing_ok=True)

    path.parent.mkdir(parents=True, exist_ok=True)
    data = (json.dumps(entries, indent=2, ensure_ascii=False) + "\n").encode()
    if path.exists():
        previous = path.read_bytes()
        if previous == data:
            return
        replace(path.with_suffix(path.suffix + ".bak"), previous)
    replace(path, data)


def reconcile(entries: dict[str, WatchEntry], papers: list[dict]) -> None:
    # Enroll new arXiv-press papers and refresh identifiers. Compare existing keys against the
    # complete Zotero snapshot to mark deleted papers gone or clear that flag on return.
    live = {paper["key"] for paper in papers}
    for key, entry in entries.items():
        entry["gone"] = key not in live
    table = render.load_table(paths.VENUE_TABLE)
    for paper in papers:
        if render.venue_text(paper, table, hook=False) != "arXiv":
            continue
        key = paper["key"]
        if key not in entries:
            entries[key] = WatchEntry(arxiv_id=None, state="watching", venue=None, venue_year=None,
                                      source=None, mapped=None, found_at=None, workshop=None,
                                      arxiv_version=None, arxiv_version_date=None, set_by="check",
                                      gone=False, first_checked=None, last_checked=None, history=[])
        entries[key]["arxiv_id"] = rv.arxiv_id(paper)


def set_state(entry: WatchEntry, state: Literal['watching', 'ignored', 'report']) -> None:
    # Keep manual ignored and report states until master changes them. A return to watching
    # clears publication fields and returns the entry to automatic checks, retaining history.
    if state not in {"watching", "ignored", "report"}:
        raise ValueError(f"Unknown manual state: {state}")
    entry["state"] = state
    entry["set_by"] = "check" if state == "watching" else "master"
    if state == "watching":
        entry.update(venue=None, venue_year=None, source=None, mapped=None, found_at=None)


def check(entries: dict[str, WatchEntry], papers: list[dict], keys: set[str] | None) -> dict:
    # Select live watching arXiv papers, narrowed to the named keys when given.
    # Look up IDs in both services, decide once per checked paper, and append its timestamp and evidence.
    # Update first/last check, workshop, latest version and newly found publication fields.
    # List newly published items with venue, year, source and table match, and count papers
    # watching, classified as reports, or without an answer.
    table = render.load_table(paths.VENUE_TABLE)
    watched = []
    for paper in papers:
        key = paper["key"]
        entry = entries.get(key)
        if not entry or entry["gone"] or entry["state"] != "watching" or (keys is not None and key not in keys):
            continue
        if render.venue_text(paper, table, hook=False) != "arXiv":
            continue
        date = paper.get("date")
        watched.append({"item_key": key, "arxiv_id": entry["arxiv_id"], "title": paper.get("title"),
                        "item_type": paper.get("itemType"), "year": date[0] if date else None})
    identified = [paper for paper in watched if paper["arxiv_id"]]
    scholar, atoms, arxiv = {}, {}, "ok"
    if identified:
        scholar = s2_lookup(identified, rv.DEFAULT_S2, rv.s2_key(), rv.s2_limiter.MIN_INTERVAL_S)
        ids = sorted({paper["arxiv_id"] for paper in identified})
        atoms, arxiv = arxiv_lookup(ids, "https://export.arxiv.org", pause=ARXIV_PAUSE_S,
                                    timeout=ARXIV_TIMEOUT_S, backoff=ARXIV_BACKOFF_S)
    report = {"published": [], "watching": 0, "reports": 0, "unanswered": 0, "arxiv": arxiv}
    now = rv._now()
    for paper in watched:
        key, ident = paper["item_key"], paper["arxiv_id"]
        entry = entries[key]
        atom, found = atoms.get(ident), scholar.get(ident)
        decision = decide(paper, found, atom, table, first=entry["first_checked"] is None)
        entry["history"].append({"checked_at": now, **decision})
        entry["first_checked"] = entry["first_checked"] or now
        entry["last_checked"] = now
        entry["state"] = decision["state"]
        for field in ("workshop", "arxiv_version", "arxiv_version_date"):
            if decision[field] is not None:
                entry[field] = decision[field]
        if not atom and not found:
            report["unanswered"] += 1
        if decision["state"] == "published":
            publication = {f: decision[f] for f in ("venue", "venue_year", "mapped", "source")}
            entry.update(publication, found_at=now)
            report["published"].append({"item_key": key, "title": paper["title"], **publication})
        else:
            report["reports" if decision["state"] == "report" else "watching"] += 1
    return report


if __name__ == "__main__":
    sys.exit(main())
