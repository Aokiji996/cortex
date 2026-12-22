"""Preview, apply and undo publication venue lines in Zotero Extra."""

from __future__ import annotations

if __package__:
    from . import paths
else:
    import paths

import argparse
import datetime
import difflib
import html
import importlib.util
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
CODE_ROOT = SCRIPTS.parent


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


render = _load("render_note_path_template", "render-note-path-template.py")
s2_limiter = _load("s2_limiter", "s2_limiter.py")

PLAN_SCHEMA = "paper-hub.venue-plan/1"
RESULT_SCHEMA = "paper-hub.venue-result/1"
UNDO_PREVIEW_SCHEMA = "paper-hub.venue-undo-preview/1"
CLASSES = ("published", "unmapped", "title_only", "ambiguous", "preprint", "unchanged")
# The classes whose rows may be written; the first is ticked by default.
WRITABLE = ("published", "unmapped", "title_only")
S2_FIELDS = (
    "title,venue,publicationVenue,year,publicationDate,publicationTypes,journal,externalIds,authors"
)
S2_BATCH = 500
TITLE_RATIO = 0.9
# The farthest S2's year may be from the item's arXiv year before the row is ambiguous.
YEAR_SPAN = 2
DEFAULT_ZOTERO = "http://127.0.0.1:23119"
DEFAULT_S2 = "https://api.semanticscholar.org"
DEFAULT_WEB = "https://api.zotero.org"
WEB_PAUSE_S = 0.2

ARXIV_ID = re.compile(r"(\d{4}\.\d{4,5}|[a-z][a-z.-]*/\d{7})(?:v\d+)?", re.IGNORECASE)
HUB_LINE = re.compile(r"^Venue: (.+) ([0-9]{4})$")
BLOCK_BEGIN = re.compile(r"^%% begin (\S+) %%$")
# An S2 venue that is the preprint server itself, not a publication.
PREPRINT_VENUE = re.compile(r"\b(arxiv|corr)\b", re.IGNORECASE)
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class Failure(RuntimeError):
    """A source did not answer as it must; the run stops with its message."""


class S2Error(Failure):
    """Semantic Scholar did not answer with a success after the retries."""


S2_KEY_NAME = "SEMANTIC_SCHOLAR_API_KEY"
S2_RETRIES = 3


def s2_key() -> str | None:
    # Read SEMANTIC_SCHOLAR_API_KEY from the shared settings.
    try:
        return paths.setting("SEMANTIC_SCHOLAR_API_KEY")
    except (KeyError, FileNotFoundError):
        return None


def s2_request(
    method: str,
    url: str,
    body: Any = None,
    *,
    key: str | None,
    interval: float,
) -> Any:
    # Take a shared limiter slot before each attempt. Send the method, body and optional key.
    # Respect Retry-After on a rate limit and the existing bounded retry policy.
    data = None if body is None else json.dumps(body).encode()
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    if key:
        headers["x-api-key"] = key
    last = ""
    for attempt in range(S2_RETRIES):
        s2_limiter.wait_for_slot(interval)
        request = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with _OPENER.open(request, timeout=60) as response:
                return json.loads(response.read() or b"null")
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code != 429 and e.code < 500:
                raise S2Error(f"{method} {url.split('?')[0]}: {last}") from None
            delay = s2_limiter.retry_delay(e)
        except (OSError, ValueError) as e:
            last = f"{type(e).__name__}: {e}"
            delay = s2_limiter.RETRY_FALLBACK_S
        if attempt + 1 < S2_RETRIES:
            time.sleep(delay)
    raise S2Error(f"{method} {url.split('?')[0]}: {last} after {S2_RETRIES} tries")


def arxiv_id(data: dict) -> str | None:
    # Extract a bare arXiv identifier from Zotero metadata, URL, DOI or Extra.
    sources = [
        (data.get("archiveID") or "", r"^arxiv:\s*(.+)$"),
        (data.get("DOI") or "", r"^10\.48550/arxiv\.(.+)$"),
    ]
    sources += [(line, r"^arxiv:\s*(.+)$") for line in (data.get("extra") or "").splitlines()]
    sources.append((data.get("url") or "", r"arxiv\.org/(?:abs|pdf)/(.+?)(?:\.pdf)?$"))
    for text, pattern in sources:
        found = re.search(pattern, text.strip(), re.IGNORECASE)
        if found:
            ident = ARXIV_ID.match(found.group(1).strip())
            if ident:
                return ident.group(1)
    return None


def other_doi(data: dict) -> str | None:
    # Return a DOI suitable for lookup when the item has no arXiv identifier.
    doi = (data.get("DOI") or "").strip()
    return doi if doi and not doi.lower().startswith("10.48550/") else None


def _lines(extra: str) -> list[str]:
    return extra.split("\n")


def _outside(lines: list[str]) -> list[int]:
    """Returns the indexes of the lines outside every `%% begin X %%` … `%% end X %%` block."""
    out, block = [], None
    for i, line in enumerate(lines):
        bare = line.rstrip("\r")
        if block is not None:
            if bare == f"%% end {block} %%":
                block = None
            continue
        begin = BLOCK_BEGIN.match(bare)
        if begin:
            block = begin.group(1)
            continue
        out.append(i)
    return out


def hub_lines(extra: str) -> list[int]:
    """Returns the indexes of the lines that are the hub's Venue line: outside every block,
    matching ^Venue: (.+) ([0-9]{4})$."""
    lines = _lines(extra)
    return [i for i in _outside(lines) if HUB_LINE.match(lines[i])]


def hub_line(extra: str | None) -> str | None:
    # Read a single dated Venue line outside protected %% blocks.
    extra = extra or ""
    found = hub_lines(extra)
    return _lines(extra)[found[0]] if found else None


def dated_line_in_block(extra: str) -> bool:
    """Whether a block holds a line the template would read as a Venue line (it reads any)."""
    lines = _lines(extra)
    outside = set(_outside(lines))
    return any(HUB_LINE.match(l) for i, l in enumerate(lines) if i not in outside)


def with_line(extra: str, line: str) -> str:
    # Replace the dated line outside blocks or append one. Preserve unrelated Extra text.
    if not extra:
        return line
    lines = _lines(extra)
    found = hub_lines(extra)
    if found:
        lines[found[0]] = line
        return "\n".join(lines)
    if extra.endswith("\n"):
        return extra + line + "\n"
    return extra + "\n" + line


def _norm_title(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text.lower()).split())


def title_ratio(a: str, b: str) -> float:
    """The similarity of two titles after normalization, 0..1."""
    return difflib.SequenceMatcher(None, _norm_title(a), _norm_title(b)).ratio()


def _last_name(name: str) -> str:
    parts = _norm_title(name).split()
    return parts[-1] if parts else ""


def first_author(data: dict) -> str:
    """The item's first author's last name, normalized."""
    for c in data.get("creators") or []:
        if c.get("creatorType", "author") == "author":
            return _last_name(c.get("lastName") or c.get("name") or "")
    return ""


def s2_venues(paper: dict) -> list[tuple[str, str | None]]:
    """Returns S2's venue names of a paper (publicationVenue, venue, journal), each with its
    type, leaving out the preprint server itself."""
    out: list[tuple[str, str | None]] = []
    pv = paper.get("publicationVenue") or {}
    for name, kind in (
        (pv.get("name"), pv.get("type")),
        (paper.get("venue"), None),
        ((paper.get("journal") or {}).get("name"), "journal"),
    ):
        # S2 passes some names through with HTML entities ("&amp;").
        name = html.unescape(name or "").strip()
        if name and not PREPRINT_VENUE.search(name) and name not in [n for n, _ in out]:
            out.append((name, kind))
    return out


def classify(item: dict, found: dict | None, basis: str | None, table: Any) -> dict:
    # Verify title similarity, publication year and venue evidence against the table.
    # Flag conflicting venues, protected or ambiguous lines and implausible years.
    # Produce the existing preprint, ambiguous, unchanged, published, unmapped or title_only row.
    row = {"class": "preprint", "reason": "", "mapped_venue": None, "year": None, "line": None}
    row["evidence"] = None
    extra = item.get("extra") or ""
    if found is None:
        row["reason"] = "not found on Semantic Scholar" if basis else "no id, and no title match"
        return row
    venues = s2_venues(found)
    year = found.get("year") or (
        int(found["publicationDate"][:4]) if found.get("publicationDate") else None
    )
    pv = found.get("publicationVenue") or {}
    row["evidence"] = {
        "basis": basis,
        "s2_id": found.get("paperId"),
        "s2_title": found.get("title"),
        "raw_venue": venues[0][0] if venues else (found.get("venue") or None),
        "type": pv.get("type") or (venues[0][1] if venues else None),
        "year": year,
    }
    ratio = title_ratio(item.get("title") or "", found.get("title") or "")
    if ratio < TITLE_RATIO:
        row.update({"class": "ambiguous", "reason": f"titles disagree (ratio {ratio:.2f})"})
        return row
    if not venues:
        row["reason"] = "Semantic Scholar shows no venue beyond arXiv"
        return row
    if len(hub_lines(extra)) > 1:
        row.update({"class": "ambiguous", "reason": "two Venue lines in Extra"})
        return row
    if dated_line_in_block(extra):
        row.update({"class": "ambiguous", "reason": "a dated Venue line inside a %% block"})
        return row
    mapped = []
    for name, _kind in venues:
        abbrev = render.abbreviate(name, table.rules)
        if abbrev and abbrev != "arXiv" and abbrev not in mapped:
            mapped.append(abbrev)
    if len(mapped) > 1:
        row.update({"class": "ambiguous", "reason": f"several venues: {', '.join(mapped)}"})
        return row
    if not year:
        row.update({"class": "ambiguous", "reason": "no publication year"})
        return row
    date = item.get("date")
    if date and str(date[0]).isdigit() and abs(int(date[0]) - int(year)) > YEAR_SPAN:
        row.update({"class": "ambiguous", "reason": f"year {year} is far from {date[0]}"})
        return row
    venue = mapped[0] if mapped else " ".join(venues[0][0].split())
    line = f"Venue: {venue} {year}"
    if not HUB_LINE.match(line):
        row.update(
            {"class": "ambiguous", "reason": f"the venue cannot make a Venue line: {venue!r}"}
        )
        return row
    row.update({"mapped_venue": venue, "year": int(year), "line": line})
    if hub_line(extra) == line:
        row.update({"class": "unchanged", "reason": "the Venue line already says so"})
    elif basis == "title":
        row.update({"class": "title_only", "reason": "matched by title, year and first author"})
    elif mapped:
        row.update({"class": "published", "reason": ""})
    else:
        row.update({"class": "unmapped", "reason": "the venue is not in structure/venues.json"})
    return row


class Http:
    """JSON over HTTP with the stdlib; no proxy (every endpoint but S2 and Zotero is local)."""

    def call(self, method: str, url: str, body: Any = None, headers: dict | None = None) -> tuple:
        # Send the request and return status, decoded response and headers, including conflicts.
        data = None if body is None else json.dumps(body).encode()
        hdrs = dict(headers or {})
        if data is not None:
            hdrs["Content-Type"] = "application/json"
        request = urllib.request.Request(url, data=data, method=method, headers=hdrs)
        try:
            with _OPENER.open(request, timeout=60) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else None, dict(response.headers)
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                payload = json.loads(raw) if raw else None
            except ValueError:
                payload = None
            return e.code, payload, dict(e.headers)
        except (OSError, ValueError) as e:
            raise Failure(f"{method} {url.split('?')[0]}: {type(e).__name__}: {e}") from None

    def get(self, url: str, headers: dict | None = None) -> tuple[Any, dict]:
        status, payload, hdrs = self.call("GET", url, headers=headers)
        if status != 200:
            raise Failure(f"GET {url.split('?')[0]}: HTTP {status}")
        return payload, hdrs


def fetch_library(
    http: Http, zotero: str, collection: str | None, items: list[str], vault: Path
) -> list[dict]:
    papers = render.fetch_library(zotero)
    if collection:
        children = {}
        start = 0
        while True:
            page, _ = http.get(f"{zotero}/api/users/0/collections?limit=100&start={start}")
            for raw in page:
                children.setdefault(raw["data"].get("parentCollection"), []).append(raw["key"])
            start += len(page)
            if len(page) < 100:
                break
        included = set()
        pending = [collection]
        while pending:
            key = pending.pop()
            if key not in included:
                included.add(key)
                pending.extend(children.get(key, ()))
        papers = [paper for paper in papers if included.intersection(paper.get("collections", []))]
    if items:
        wanted = set(items)
        papers = [paper for paper in papers if paper["key"] in wanted]
    rename = _load("rename_notes", "rename_notes.py")
    notes = rename.noted_papers(papers, vault / paths.in_vault(paths.PAPERS))
    for paper in papers:
        paper["_notes"] = [path.relative_to(vault).as_posix() for path in notes.get(paper["key"], [])]
    return papers


def look_up(http: Http, items: list[dict], s2: str, key: str | None, interval: float) -> dict:
    # Batch an item's arXiv ID if present, else its DOI. Use a title query only without either.
    # For title matches require equal normalized title and first author, and year within one.
    found: dict[str, tuple[dict | None, str | None]] = {}
    ids: list[tuple[str, str, str]] = []
    for it in items:
        arxiv, doi = arxiv_id(it), other_doi(it)
        if arxiv:
            ids.append((it["key"], f"ARXIV:{arxiv}", "arxiv"))
        elif doi:
            ids.append((it["key"], f"DOI:{doi}", "doi"))
        else:
            found[it["key"]] = _title_match(it, s2, key, interval)
    for i in range(0, len(ids), S2_BATCH):
        chunk = ids[i : i + S2_BATCH]
        answer = s2_request(
            "POST",
            f"{s2}/graph/v1/paper/batch?fields={S2_FIELDS}",
            {"ids": [c[1] for c in chunk]},
            key=key,
            interval=interval,
        )
        if not isinstance(answer, list) or len(answer) != len(chunk):
            raise Failure("Semantic Scholar's batch answer does not match its ids")
        for (item_key, _id, basis), paper in zip(chunk, answer):
            found[item_key] = (paper, basis)
    return found


def _title_match(
    it: dict, s2: str, key: str | None, interval: float
) -> tuple[dict | None, str | None]:
    """S2's best title match for an item without ids, kept only with the same normalized title,
    a year within one of the item's, and the same first author."""
    url = f"{s2}/graph/v1/paper/search/match?query={urllib.parse.quote(it.get('title') or '')}&fields={S2_FIELDS}"
    try:
        answer = s2_request("GET", url, key=key, interval=interval)
    except S2Error as e:
        if "HTTP 404" in str(e):
            return None, None
        raise
    for paper in (answer or {}).get("data") or []:
        same_title = _norm_title(paper.get("title") or "") == _norm_title(it.get("title") or "")
        date = it.get("date")
        year_ok = bool(date and paper.get("year") and abs(int(date[0]) - int(paper["year"])) <= 1)
        authors = paper.get("authors") or []
        author_ok = bool(authors) and _last_name(authors[0].get("name") or "") == first_author(it)
        if same_title and year_ok and author_ok:
            return paper, "title"
    return None, None


def note_paths(it: dict, table: Any, after_extra: str | None) -> dict | None:
    """The paper's note: its path, the path the template gives it now (expected), and after the
    row is written; None for a paper without a note."""
    if not it["_notes"]:
        return None
    expected = render.plugin_path(render.mirror_render(it, table, "outputPathTemplate"))
    after = expected
    if after_extra is not None:
        after = render.plugin_path(
            render.mirror_render({**it, "extra": after_extra}, table, "outputPathTemplate")
        )
    path = it["_notes"][0]
    return {
        "path": path,
        "expected": expected,
        "after": after,
        **({"mismatch": True} if path != expected else {}),
    }


def preview(args: argparse.Namespace, http: Http) -> dict:
    # Fetch the requested papers directly from Zotero, obtain evidence and classify each.
    # Show the proposed Extra line, before/after contents and note path changes for each row.
    table = render.load_table(Path(args.table))
    items = fetch_library(http, args.zotero, args.collection, args.item, Path(args.vault))
    arxiv = [it for it in items if render.venue_text(it, table, hook=False) == "arXiv"]
    key = s2_key()
    found = look_up(http, arxiv, args.s2, key, args.s2_interval)
    rows = []
    for it in arxiv:
        paper, basis = found.get(it["key"], (None, None))
        got = classify(it, paper, basis, table)
        extra = it.get("extra") or ""
        writable = got["class"] in WRITABLE
        after = with_line(extra, got["line"]) if writable else None
        current = {f: it[f] for f in table.fields if it.get(f)}
        if hub_line(extra):
            current["Venue line"] = hub_line(extra)
        rows.append(
            {
                "item_key": it["key"],
                "title": it.get("title"),
                "class": got["class"],
                "reason": got["reason"],
                "selected": got["class"] == "published",
                "current": current,
                "evidence": got["evidence"],
                "mapped_venue": got["mapped_venue"],
                "line": got["line"],
                "before": {"extra": extra, "version": it.get("version")},
                "after": {"extra": after} if writable else None,
                "note": note_paths(it, table, after),
            }
        )
    counts = {c: sum(1 for r in rows if r["class"] == c) for c in CLASSES}
    return {
        "schema": PLAN_SCHEMA,
        "created_at": _now(),
        "scope": {"collection": args.collection, "items": args.item or None},
        "counts": counts,
        "rows": rows,
    }


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


class Web:
    """The Zotero web API for one user, with the credentials file the import scripts use."""

    def __init__(self, http: Http, base: str) -> None:
        # Bind the web API to the library and credentials in the shared settings.
        self.http = http
        kind = paths.setting("ZOTERO_LIBRARY_TYPE")
        if kind not in {"user", "group"}:
            raise Failure("Invalid ZOTERO_LIBRARY_TYPE")
        library_id = paths.setting("ZOTERO_LIBRARY_ID")
        self.base = f"{base.rstrip('/')}/{kind}s/{library_id}/items"
        self.headers = {"Zotero-API-Key": paths.setting("ZOTERO_API_KEY"), "Zotero-API-Version": "3"}

    def item(self, key: str) -> tuple[dict, int]:
        # Read current item data and the version needed for a conditional update.
        payload, headers = self.http.get(f"{self.base}/{key}", self.headers)
        self._pace(headers)
        return payload["data"], int(payload.get("version") or headers.get("Last-Modified-Version"))

    def set_extra(self, key: str, extra: str, version: int) -> tuple[int, int | None]:
        # PATCH Extra alone with If-Unmodified-Since-Version. Respect Zotero backoff.
        status, _payload, headers = self.http.call(
            "PATCH",
            f"{self.base}/{key}",
            {"extra": extra},
            {**self.headers, "If-Unmodified-Since-Version": str(version)},
        )
        self._pace(headers)
        new = headers.get("Last-Modified-Version")
        return status, int(new) if new else None

    @staticmethod
    def _pace(headers: dict) -> None:
        # The web API asks a client to slow down with Backoff (or Retry-After on a 429).
        wait = headers.get("Backoff") or headers.get("Retry-After")
        try:
            time.sleep(float(wait) if wait else WEB_PAUSE_S)
        except ValueError:
            time.sleep(WEB_PAUSE_S)


def write_rows(web: Web, rows: list[dict], *, undo: bool) -> list[dict]:
    # Fetch the current Extra and version per selected row. Skip if its expected text changed.
    # Patch only Extra conditionally. Record before, after, versions and status per item.
    out = []
    for row in rows:
        res = {
            "item_key": row["item_key"],
            "title": row.get("title"),
            "class": row.get("class"),
            "line": row.get("line"),
            "before": {"extra": row["before"]},
            "after": {"extra": row["after"]},
            "version_before": None,
            "version_after": None,
            "state": "",
            "reason": "",
            "applied_at": None,
        }
        try:
            data, version = web.item(row["item_key"])
        except Failure as e:
            res.update({"state": "failed", "reason": str(e)})
            out.append(res)
            continue
        res["version_before"] = version
        if (data.get("extra") or "") != row["expect"]:
            reason = "edited since the apply" if undo else "changed since preview"
            res.update({"state": "skipped_changed", "reason": reason})
        else:
            try:
                status, new = web.set_extra(row["item_key"], row["target"], version)
            except Failure as exc:
                res.update(state="unconfirmed", reason=str(exc))
                out.append(res)
                continue
            if status == 204:
                res.update(
                    {
                        "state": "undone" if undo else "applied",
                        "version_after": new,
                        "applied_at": _now(),
                    }
                )
            elif status == 412:
                res.update({"state": "skipped_conflict", "reason": "changed in Zotero"})
            else:
                res.update({"state": "failed", "reason": f"HTTP {status}"})
        out.append(res)
    return out


def apply(args: argparse.Namespace, http: Http) -> dict:
    # Use master's ticked writable preview rows. Write Venue: <venue> <year> via write_rows.
    # Reread each changed item and report verification and the receipt for undo.
    plan = json.loads(Path(args.apply_plan).read_text(encoding="utf-8"))
    if plan.get("schema") != PLAN_SCHEMA:
        raise Failure(f"{args.apply_plan} is not a venue plan")
    chosen = set(args.item or [])
    ticked = _ticked(args.selected)
    todo = [
        {
            **r,
            "expect": r["before"]["extra"],
            "target": r["after"]["extra"],
            "before": r["before"]["extra"],
            "after": r["after"]["extra"],
        }
        for r in plan["rows"]
        if (r["item_key"] in ticked if ticked is not None else r.get("selected"))
        and r["class"] in WRITABLE
        and r.get("after")
        and (not chosen or r["item_key"] in chosen)
    ]
    web = Web(http, args.zotero_web)
    rows = write_rows(web, todo, undo=False)
    # The check: each written item now carries exactly its line, outside every block.
    verify: dict[str, int] = {}
    for res in rows:
        if res["state"] != "applied":
            continue
        try:
            data, _version = web.item(res["item_key"])
            state = "unchanged" if hub_line(data.get("extra")) == res["line"] else "changed"
        except Failure:
            state = "unreadable"
        verify[state] = verify.get(state, 0) + 1
    return {
        "schema": RESULT_SCHEMA,
        "mode": "apply",
        "plan": str(args.apply_plan),
        "created_at": _now(),
        "counts": _states(rows),
        "verify": verify,
        "rows": rows,
    }


def undo(args: argparse.Namespace, http: Http) -> dict:
    # For selected applied rows restore before only over the exact after value via write_rows.
    result = json.loads(Path(args.undo_plan).read_text(encoding="utf-8"))
    if result.get("schema") != RESULT_SCHEMA or result.get("mode") != "apply":
        raise Failure(f"{args.undo_plan} is not an apply result")
    chosen = set(args.item or [])
    ticked = _ticked(args.selected)
    if ticked is not None:
        chosen = ticked
    todo = [
        {
            **r,
            "expect": r["after"]["extra"],
            "target": r["before"]["extra"],
            "before": r["after"]["extra"],
            "after": r["before"]["extra"],
        }
        for r in result["rows"]
        if r["state"] == "applied" and ((ticked is None and not chosen) or r["item_key"] in chosen)
    ]
    rows = write_rows(Web(http, args.zotero_web), todo, undo=True)
    return {
        "schema": RESULT_SCHEMA,
        "mode": "undo",
        "plan": str(args.undo_plan),
        "created_at": _now(),
        "counts": _states(rows),
        "rows": rows,
    }


def undo_preview(args: argparse.Namespace, http: Http) -> dict:
    # For applied receipt rows compare current Extra with the after value and show undoable rows.
    result = json.loads(Path(args.undo_preview).read_text(encoding="utf-8"))
    if result.get("schema") != RESULT_SCHEMA or result.get("mode") != "apply":
        raise Failure(f"{args.undo_preview} is not an apply result")
    web = Web(http, args.zotero_web)
    rows = []
    for r in result["rows"]:
        if r["state"] != "applied":
            continue
        data, _version = web.item(r["item_key"])
        same = (data.get("extra") or "") == r["after"]["extra"]
        rows.append(
            {
                "item_key": r["item_key"],
                "title": r.get("title"),
                "line": r.get("line"),
                "class": "undoable" if same else "edited",
                "reason": "" if same else "edited since the apply",
            }
        )
    return {
        "schema": UNDO_PREVIEW_SCHEMA,
        "result": str(args.undo_preview),
        "created_at": _now(),
        "counts": {c: sum(1 for r in rows if r["class"] == c) for c in ("undoable", "edited")},
        "rows": rows,
    }


def _ticked(path: str | None) -> set[str] | None:
    """The row ids ticked on the page (a JSON list), or None when no file is given."""
    if not path:
        return None
    got = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(got, list) or not all(isinstance(x, str) for x in got):
        raise Failure(f"{path} is not a list of row ids")
    return set(got)


def page_rows(doc: dict) -> list[dict]:
    """The rows the command panel shows and ticks: {id, title, class, change, selected}.

    A preview shows the rows that would write and the ambiguous ones (never written); an
    undo preview, every row the apply wrote.
    """
    if doc["schema"] == UNDO_PREVIEW_SCHEMA:
        return [
            {
                "id": r["item_key"],
                "title": r["title"],
                "class": r["class"],
                "change": f"remove {r['line']}" if r["class"] == "undoable" else r["reason"],
                "selected": r["class"] == "undoable",
            }
            for r in doc["rows"]
        ]
    out = []
    for r in doc["rows"]:
        if r["class"] not in (*WRITABLE, "ambiguous"):
            continue
        change = r["line"] if r["class"] in WRITABLE else r["reason"]
        if r["note"] and r["note"]["after"] != r["note"]["path"]:
            change += f"; note → {r['note']['after']}"
        out.append(
            {
                "id": r["item_key"],
                "title": r["title"],
                "class": r["class"],
                "change": change,
                "detail": (r["evidence"] or {}).get("raw_venue"),
                "selected": bool(r["selected"]),
            }
        )
    return out


def report(doc: dict) -> dict:
    """The job's report.json: {summary}, the counts the command panel shows."""
    if doc["schema"] in (PLAN_SCHEMA, UNDO_PREVIEW_SCHEMA):
        return {"summary": {"papers": len(doc["rows"]), **doc["counts"]}}
    summary = dict(doc["counts"])
    if doc.get("verify") is not None:
        summary.update({f"recheck_{k}": v for k, v in doc["verify"].items()})
    return {"summary": summary}


def _states(rows: list[dict]) -> dict:
    counts: dict[str, int] = {}
    for r in rows:
        counts[r["state"]] = counts.get(r["state"], 0) + 1
    return counts


def summary(doc: dict) -> str:
    """The run's counts as text, one line each, then up to 8 rows per class."""
    lines = []
    if doc["schema"] == PLAN_SCHEMA:
        lines.append(
            f"preview of {len(doc['rows'])} arXiv papers: "
            + ", ".join(f"{c} {n}" for c, n in doc["counts"].items())
        )
        for cls in CLASSES:
            shown = [r for r in doc["rows"] if r["class"] == cls][:8]
            for r in shown:
                ev = r["evidence"] or {}
                what = r["line"] or r["reason"]
                lines.append(
                    f"  {cls:10} {r['item_key']}  {what}  [{ev.get('raw_venue') or '-'}] {(r['title'] or '')[:70]}"
                )
    elif doc["schema"] == UNDO_PREVIEW_SCHEMA:
        lines.append("undo preview: " + ", ".join(f"{c} {n}" for c, n in doc["counts"].items()))
    else:
        lines.append(f"{doc['mode']}: " + ", ".join(f"{s} {n}" for s, n in doc["counts"].items()))
        if doc.get("verify") is not None:
            lines.append(
                "re-check of the written rows: "
                + ", ".join(f"{s} {n}" for s, n in doc["verify"].items())
            )
        for r in doc["rows"]:
            if r["state"] not in ("applied", "undone"):
                lines.append(f"  {r['state']:16} {r['item_key']}  {r['reason']}")
    return "\n".join(lines)


def _write_json(path: str, doc: dict) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, target)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="resolve_arxiv_venues.py",
        description="Resolve the published venue of the library's arXiv preprints on Semantic "
        "Scholar and record it as one `Venue: <venue> <year>` line in each item's Extra. "
        "--plan-out previews (no write); --apply-plan writes the plan's selected rows through "
        "the Zotero web API; --undo-preview lists what an apply wrote and --undo-plan restores "
        "it. --rows-out and --report-out write the command panel's rows and summary; "
        "--selected takes the rows ticked there.",
        epilog="Exit status: 0 done (skipped rows are listed in the result); 1 a source did not "
        "answer, or a plan or result is unreadable; 2 usage.",
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--plan-out", metavar="PLAN", help="preview into this JSON plan")
    mode.add_argument("--apply-plan", metavar="PLAN", help="apply this plan's selected rows")
    mode.add_argument("--undo-plan", metavar="RESULT", help="undo this apply result's rows")
    mode.add_argument(
        "--undo-preview", metavar="RESULT", help="list this apply result's rows an undo restores"
    )
    parser.add_argument("--result-out", metavar="FILE", help="the apply or undo result (JSON)")
    parser.add_argument("--rows-out", metavar="FILE", help="the rows the command panel ticks")
    parser.add_argument("--report-out", metavar="FILE", help="the summary the panel shows")
    parser.add_argument(
        "--selected", metavar="FILE", help="a JSON list of the ticked rows' item keys"
    )
    parser.add_argument("--vault", type=Path, default=paths.VAULT, help="vault containing the notes")
    parser.add_argument("--collection", help="preview one collection's subtree only")
    parser.add_argument(
        "--item",
        action="append",
        default=[],
        metavar="KEY",
        help="this paper only (repeatable); with an apply or undo, only these rows",
    )
    parser.add_argument(
        "--zotero", default=DEFAULT_ZOTERO, help=f"Zotero's local API (default {DEFAULT_ZOTERO})"
    )
    parser.add_argument("--s2", default=DEFAULT_S2, help=f"Semantic Scholar (default {DEFAULT_S2})")
    parser.add_argument(
        "--s2-state", default=None, help="the S2 limiter's state file (default: the shared one)"
    )
    parser.add_argument(
        "--s2-interval", type=float, default=s2_limiter.MIN_INTERVAL_S, help=argparse.SUPPRESS
    )
    parser.add_argument(
        "--zotero-web", default=DEFAULT_WEB, help=f"Zotero's web API (default {DEFAULT_WEB})"
    )
    parser.add_argument("--table", default=str(render.TABLE_PATH), help="the venue table")
    return parser


def main(argv: list[str] | None = None) -> int:
    # Dispatch preview, approved apply, undo preview or approved undo and emit rows and results.
    # After application hand the affected keys to the rename_notes.py preview.
    args = build_parser().parse_args(argv)
    if (args.apply_plan or args.undo_plan) and not args.result_out:
        build_parser().error("--apply-plan and --undo-plan need --result-out")
    http = Http()
    saved = os.environ.get(s2_limiter.STATE_ENV)
    if args.s2_state:
        # The shared limiter reads its state file from the environment.
        os.environ[s2_limiter.STATE_ENV] = args.s2_state
    try:
        if args.plan_out:
            doc = preview(args, http)
            _write_json(args.plan_out, doc)
        elif args.apply_plan:
            doc = apply(args, http)
            _write_json(args.result_out, doc)
            applied = [row["item_key"] for row in doc["rows"] if row["state"] == "applied"]
            if applied:
                rename = _load("rename_notes", "rename_notes.py")
                rename_args = argparse.Namespace(vault=args.vault, zotero=args.zotero,
                                                 table=args.table, item=applied)
                doc["rename_preview"] = rename.preview(rename_args)
                _write_json(args.result_out, doc)
                for row in doc["rename_preview"]["rows"]:
                    print(f"{row['item_key']}: {row['path']} → {row['to']} ({row['class']})")
        elif args.undo_preview:
            doc = undo_preview(args, http)
        else:
            doc = undo(args, http)
            _write_json(args.result_out, doc)
        if args.rows_out and doc["schema"] in (PLAN_SCHEMA, UNDO_PREVIEW_SCHEMA):
            _write_json(args.rows_out, page_rows(doc))
        if args.report_out:
            _write_json(args.report_out, report(doc))
    except (Failure, OSError, ValueError, KeyError) as e:
        print(f"resolve_arxiv_venues: {type(e).__name__}: {e}", file=sys.stderr)
        return 1
    finally:
        if saved is None:
            os.environ.pop(s2_limiter.STATE_ENV, None)
        else:
            os.environ[s2_limiter.STATE_ENV] = saved
    print(summary(doc))
    return 0


if __name__ == "__main__":
    sys.exit(main())
