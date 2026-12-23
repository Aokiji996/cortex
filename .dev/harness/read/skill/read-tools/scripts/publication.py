"""Where a preprint was published: what four sources say, and what they prove together.

Semantic Scholar names a venue for nearly every published paper, but its year is often the
preprint's: it is asked for the venue and the DOI alone. The year and the rest come from Crossref
(by the DOI, or by the title), from OpenReview (ICLR, NeurIPS, ICML, CoRL, TMLR), or from the
authors' own comment on arXiv, which Zotero keeps as a note "Comment: …" of the paper.
"""

from __future__ import annotations

import html
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Iterator

if __package__:
    from . import import_candidates as importer, survey_add as survey, venue_watch as watch
else:
    import import_candidates as importer
    import survey_add as survey
    import venue_watch as watch

resolver = watch.rv
CROSSREF = "https://api.crossref.org/works"
OPENREVIEW = ("https://api2.openreview.net/notes/search", "https://api.openreview.net/notes/search")
OPEN = {"ICLR", "NeurIPS", "ICML", "CoRL", "TMLR"}
CROSSREF_FIELDS = "DOI,title,container-title,type,published,page,volume,issue,publisher,ISBN,ISSN,event,author"
CROSSREF_BATCH = 40
PAUSE_S = 1.0
TITLE_PAUSE_S = 6.0         # Semantic Scholar takes few searches by title
TITLE_RATIO = resolver.TITLE_RATIO
# The full names of the venues that give no DOI, and so no name of their proceedings.
NAMES = {"ICLR": "International Conference on Learning Representations (ICLR)",
         "NeurIPS": "Advances in Neural Information Processing Systems (NeurIPS)",
         "ICML": "International Conference on Machine Learning (ICML)",
         "CoRL": "Conference on Robot Learning (CoRL)",
         "TMLR": "Transactions on Machine Learning Research"}
JOURNALS = {"TMLR", "RA-L", "T-RO", "TPAMI", "TOG", "IJCV", "IJRR", "TIP", "TVCG", "TGRS", "ESWA", "SPL",
            "JSTARS", "SIIMS", "CACM"}
SERIES = re.compile(r"^(lecture notes in|proceedings of machine learning research|communications in computer)", re.I)
NOT_IN = re.compile(r"submi|reject|withdraw|under review|corr\b|arxiv", re.I)
# The fields of a preprint, an article or a talk that another kind of item has no place for:
# Zotero would write them into Extra.
KIND_FIELDS = {"repository", "archiveID", "genre", "seriesNumber", "publicationTitle", "volume", "issue", "pages", "ISSN",
               "journalAbbreviation", "series", "seriesTitle", "seriesText", "proceedingsTitle", "conferenceName",
               "publisher", "ISBN", "bookTitle", "edition", "websiteTitle", "websiteType"}


def fetch(url: str, timeout: float = 40) -> Any:
    # One answer. A source that asks to wait is waited for, twice, and then left for another run.
    request = urllib.request.Request(url, headers={"User-Agent": "library-upkeep/1", "Accept": "application/json"})
    for wait in (5, 20, None):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            if exc.code != 429 or wait is None:
                raise
            asked = exc.headers.get("Retry-After") or ""
            time.sleep(min(int(asked), 60) if asked.isdigit() else wait)


# ---- the sources ----

def same_work(paper: dict, title: str, authors: list[str]) -> bool:
    # A source's record is this paper: nearly the same title, and the first author by the family name.
    first = survey._plain((authors or [""])[0]).split(" ")
    mine = paper["author"].split(" ")[-1:] or [""]
    return resolver.title_ratio(title or "", paper["title"]) >= TITLE_RATIO and (not mine[0] or mine[0] in first)


def from_crossref(work: dict) -> dict:
    # What Crossref holds of one work, in the few fields used here.
    date = ((work.get("published") or {}).get("date-parts") or [[]])[0]
    names = [html.unescape(" ".join(n.split())) for n in work.get("container-title") or []]
    return {"doi": work["DOI"], "title": html.unescape((work.get("title") or [""])[0]), "type": work["type"],
            "container": next((n for n in names if not SERIES.match(n)), names[0] if names else ""),
            "event": html.unescape((work.get("event") or {}).get("name") or ""),
            "date": "-".join(f"{n:02d}" for n in date if n), "pages": work.get("page") or "",
            "volume": work.get("volume") or "", "issue": work.get("issue") or "", "publisher": work.get("publisher") or "",
            "isbn": " ".join(work.get("ISBN") or []), "issn": ", ".join(work.get("ISSN") or []),
            "authors": [a.get("family") or a.get("name") or "" for a in work.get("author") or []]}


def crossref_by_doi(dois: list[str], get: Callable = fetch) -> dict[str, dict]:
    # Many DOIs in one question. A DOI Crossref does not know is not in the answer.
    query = ",".join("doi:" + urllib.parse.quote(d, safe="/") for d in dois)
    answer = get(f"{CROSSREF}?rows={len(dois)}&select={CROSSREF_FIELDS}&filter={query}")
    return {w["DOI"].casefold(): from_crossref(w) for w in answer["message"]["items"]}


def crossref_by_title(paper: dict, get: Callable = fetch) -> dict | None:
    query = urllib.parse.quote(f"{paper['title']} {paper['author']}")
    answer = get(f"{CROSSREF}?rows=5&select={CROSSREF_FIELDS}&query.bibliographic={query}")
    found = [from_crossref(w) for w in answer["message"]["items"] if w["type"] != "posted-content"]
    return next((w for w in found if same_work(paper, w["title"], w["authors"])), None)


def openreview(paper: dict, get: Callable = fetch) -> list[dict]:
    # The records OpenReview holds of the paper as accepted somewhere: its own venues, and what it
    # took over from DBLP. The second address holds the years before 2023.
    out = []
    for address in OPENREVIEW:
        answer = get(f"{address}?term={urllib.parse.quote(paper['title'])}&type=terms&content=all&source=forum&limit=10")
        for note in answer.get("notes") or []:
            value = {k: v.get("value") if isinstance(v, dict) else v for k, v in (note.get("content") or {}).items()}
            venue, where = str(value.get("venue") or ""), str(value.get("venueid") or "")
            found = re.search(r"(?:\.\w+/|/)((?:19|20)\d\d)(?:/|$)", where) or re.search(r"\b((?:19|20)\d\d)\b", venue)
            if (venue and found and not NOT_IN.search(venue) and not NOT_IN.search(where)
                    and same_work(paper, str(value.get("title") or ""), [str(a) for a in value.get("authors") or []])):
                out.append({"venue": venue, "venueid": where, "year": int(found[1]), "forum": note.get("forum") or note["id"]})
        if out:
            break
        time.sleep(0.5)
    return out


def semantic_scholar(papers: list[dict], key: str | None) -> Iterator[dict[str, dict | None]]:
    # By arXiv number or DOI, many at a time; then a paper with neither by its title, slowly.
    # Each answer is given as it comes, so that a refusal later loses none.
    url, fields = f"{resolver.DEFAULT_S2}/graph/v1/paper", resolver.S2_FIELDS
    for some in watch.batches([p for p in papers if p["arxiv"] or p["doi"]], resolver.S2_BATCH):
        ids = [f"ARXIV:{p['arxiv']}" if p["arxiv"] else f"DOI:{p['doi']}" for p in some]
        answer = resolver.s2_request("POST", f"{url}/batch?fields={fields}", {"ids": ids}, key=key, interval=1.0)
        yield {p["key"]: found for p, found in zip(some, answer)}
    for paper in (p for p in papers if not (p["arxiv"] or p["doi"])):
        found = []
        if paper["author"]:
            try:
                found = resolver.s2_request("GET", f"{url}/search/match?query={urllib.parse.quote(paper['title'])}&fields={fields}",
                                            key=key, interval=TITLE_PAUSE_S).get("data") or []
            except resolver.S2Error as exc:
                if "HTTP 404" not in str(exc):          # which is its word for no such title
                    raise
        yield {paper["key"]: next((f for f in found if same_work(paper, f.get("title"), [a["name"] for a in f.get("authors") or []])), None)}


def published_doi(paper: dict, found: dict | None) -> str:
    # The DOI of a publisher: Semantic Scholar's, else the item's own; never arXiv's.
    for doi in (((found or {}).get("externalIds") or {}).get("DOI") or "", paper["doi"]):
        if doi and not doi.casefold().startswith("10.48550/"):
            return doi.casefold()
    return ""


def claimed(found: dict | None, table: Any) -> tuple[str, str]:
    # The venue Semantic Scholar names: the table's short name, or none, and the name as it is.
    names = [n for n, _ in resolver.s2_venues(found or {})]
    return next((m for n in names if (m := watch.map_venue(n, table))), ""), names[0] if names else ""


def accepted(paper: dict, table: Any) -> tuple[str, int] | None:
    # The venue and year the authors name in their comment on arXiv, a workshop by that word.
    for text in paper["comments"]:
        if said := watch.comment_acceptance(re.sub(r"^Comment:\s*", "", text), table):
            return said[0] + (" workshop" if watch.WORKSHOP_RE.search(said[2]) else ""), said[1]
    return None


def gather(papers: list[dict], evidence: dict, table: Any, key: str | None, save: Callable[[], None],
           say: Callable[[str], None] = print, get: Callable = fetch) -> None:
    # Ask the sources about every paper, and keep each answer as it comes, so that a run that
    # stops goes on where it was. A source that fails leaves the paper unasked, for the next run,
    # and is left alone once it failed five times on end. Each source is asked one thing at a time.
    lock = threading.Lock()

    def ask(name: str, todo: list[dict], one: Callable, field: str) -> None:
        missed = 0
        for paper in todo:
            try:
                answer = one(paper)
            except (OSError, ValueError, KeyError) as exc:
                missed += 1
                if missed == 5:
                    say(f"{name} stopped answering ({type(exc).__name__}: {exc}): run this again later for the rest")
                    return
                continue
            missed = 0
            with lock:
                evidence[paper["key"]][field] = answer
                save()
            time.sleep(PAUSE_S)

    try:
        for answer in semantic_scholar([p for p in papers if p["key"] not in evidence], key):
            evidence.update({k: {"s2": found} for k, found in answer.items()})
            save()
    except resolver.S2Error as exc:
        say(f"Semantic Scholar stopped answering ({exc}): run this again later for the rest")
    papers = [p for p in papers if p["key"] in evidence]
    say(f"Semantic Scholar: {sum(bool(evidence[p['key']]['s2']) for p in papers)} of {len(papers)} papers asked")
    by_doi = [(p, d) for p in papers if "crossref" not in evidence[p["key"]] and (d := published_doi(p, evidence[p["key"]]["s2"]))]
    for some in watch.batches(by_doi, CROSSREF_BATCH):
        try:
            answer = crossref_by_doi([d for _, d in some], get)
        except (OSError, ValueError, KeyError) as exc:
            say(f"Crossref: {type(exc).__name__}: {exc}")
            continue
        for paper, doi in some:
            evidence[paper["key"]]["crossref"] = answer.get(doi)
        save()
    # Where to look for the rest: the venue Semantic Scholar names, else the authors' own word.
    says = {}
    for paper in papers:
        short, raw = claimed(evidence[paper["key"]]["s2"], table)
        said = accepted(paper, table) if not raw else None
        says[paper["key"]] = (said[0], said[0]) if said else (short, raw)
    titles = [p for p in papers if "crossref" not in evidence[p["key"]] and says[p["key"]][1] and says[p["key"]][0] not in OPEN]
    opened = [p for p in papers if "openreview" not in evidence[p["key"]] and says[p["key"]][0] in OPEN
              and not evidence[p["key"]].get("crossref")]
    with ThreadPoolExecutor(2) as pool:
        for run in [pool.submit(ask, "Crossref", titles, lambda p: crossref_by_title(p, get), "crossref"),
                    pool.submit(ask, "OpenReview", opened, lambda p: openreview(p, get), "openreview")]:
            run.result()
    for name, field, todo in (("Crossref", "crossref", titles), ("OpenReview", "openreview", opened)):
        say(f"{name}: {sum(bool(evidence[p['key']].get(field)) for p in papers)} papers"
            + (f", {left} still to ask" if (left := sum(field not in evidence[p["key"]] for p in todo)) else ""))


# ---- what they prove ----

def year_in(*texts: str) -> int | None:
    return next((int(y[-1]) for t in texts if (y := re.findall(r"(?<!\d)((?:19|20)\d\d)(?!\d)", t or ""))), None)


def alike(a: str, b: str) -> bool:
    # Two names of one venue that the table does not know: every word of one stands in the other,
    # whole or cut short ("Sci. Robotics"). A workshop is never its conference.
    if bool(watch.WORKSHOP_RE.search(a)) != bool(watch.WORKSHOP_RE.search(b)):
        return False
    small, large = sorted((set(survey._plain(re.sub(r"\(print\)|\b(19|20)\d\d\b", " ", n, flags=re.I)).split()) - {"the", "of", "on", "and", "in"}
                           for n in (a, b)), key=len)
    return bool(small) and all(any(w == v or (min(len(w), len(v)) > 2 and (w.startswith(v) or v.startswith(w))) for v in large) for w in small)


def fields_of(kind: str, venue: str, year: int, record: dict | None, forum: str = "") -> dict:
    # The fields that say where the paper was published. The date is the source's own only where
    # its year is the venue's: a volume can appear the year after its conference.
    date = record["date"] if record and record["date"].startswith(str(year)) else str(year)
    name = (record["container"] or record["event"]) if record else NAMES.get(venue, venue)
    out = {"itemType": kind, "date": date, "DOI": record["doi"] if record else "",
           "pages": record["pages"] if record else "", "volume": record["volume"] if record else ""}
    if record or forum:
        out["url"] = f"https://doi.org/{record['doi']}" if record else f"https://openreview.net/forum?id={forum}"
    if kind == "journalArticle":
        out.update(publicationTitle=name, issue=record["issue"] if record else "", ISSN=record["issn"] if record else "")
    else:
        out.update(proceedingsTitle=name, conferenceName=(record["event"] or name) if record else name,
                   publisher=record["publisher"] if record else "", ISBN=record["isbn"] if record else "")
    return out


def decide(paper: dict, evidence: dict, table: Any) -> dict:
    # What the sources prove of one paper. `confirmed`: two name the same venue, one of them with
    # the year, and none names another. `unsure`: a venue with its year that only one names, or
    # that another contradicts, or a workshop. `waiting`: Semantic Scholar alone names a venue.
    # `arxiv`: an item that says nothing of where it is, found on arXiv by its title and first
    # author. `preprint`: nobody names a venue.
    found, record = evidence.get("s2"), evidence.get("crossref")
    short, raw = claimed(found, table)
    votes: list[tuple[str, str, int | None]] = []           # who, the venue, its year
    if raw:
        votes.append(("Semantic Scholar", short or raw, None))
    if record and record["type"] != "posted-content" and same_work(paper, record["title"], record["authors"]):
        name = record["container"] or record["event"]
        year = year_in(record["container"], record["event"]) or year_in(record["date"])
        mapped = watch.map_venue(record["container"], table) or watch.map_venue(record["event"], table)
        if name and year:
            votes.append(("Crossref", mapped or name, year))
    else:
        record = None
    # Of OpenReview's records the main venue's counts before a workshop's, and the one Semantic
    # Scholar names before another.
    notes = []
    for note in evidence.get("openreview") or []:
        name = f"{note['venue']} {note['venueid'].replace('/', ' ').replace('.', ' ')}"
        if at := (watch.map_venue(note["venue"], table) or watch.map_venue(name, table)):
            shop = bool(watch.WORKSHOP_RE.search(name)) or watch.is_workshop(at, table)
            notes.append((shop, at != short, len(notes), at + (" workshop" if shop and not watch.is_workshop(at, table) else ""), note))
    note = min(notes)[4] if notes else None
    if note:
        votes.append(("OpenReview", min(notes)[3], note["year"]))
    if said := accepted(paper, table):
        votes.append(("the authors' comment", *said))
    # A venue the table does not know, on a record both give: Semantic Scholar's DOI is Crossref's.
    if raw and not short and record and published_doi({"doi": ""}, found) == record["doi"].casefold() and votes[1][0] == "Crossref":
        votes[0] = (votes[0][0], votes[1][1], None)
    dated = [v for v in votes if v[2]]
    out = {"state": "preprint", "venue": "", "year": None, "sources": [v[0] for v in votes], "why": "", "set": {}}
    if not dated:
        if raw:
            return {**out, "state": "waiting", "venue": short or raw, "why": "only Semantic Scholar names a venue, and its year is not sure"}
        number = ((found or {}).get("externalIds") or {}).get("ArXiv")
        if paper["hollow"] and number:
            return {**out, "state": "arxiv", "venue": "arXiv", "why": "found by its title and first author", "set": {
                "itemType": "preprint", "repository": "arXiv", "archiveID": f"arXiv:{number}", "DOI": f"10.48550/arXiv.{number}",
                "url": f"https://arxiv.org/abs/{number}", "date": found.get("publicationDate") or str(found.get("year") or "")}}
        return out
    who, venue, year = dated[0]
    agree = [v for v in votes if v[1] == venue or alike(v[1], venue)]
    other = [v for v in votes if v not in agree]
    years = {v[2] for v in agree if v[2]}
    workshop = watch.is_workshop(venue, table) or any(watch.WORKSHOP_RE.search(v[1]) for v in agree) or bool(
        watch.WORKSHOP_RE.search((record or {}).get("container") or "") and not watch.map_venue(record["container"], table))
    why = ("; ".join(f"{v[0]} says {v[1]}" + (f" {v[2]}" if v[2] else "") for v in other)
           or (f"the years differ: {', '.join(str(y) for y in sorted(years))}" if len(years) > 1 else "")
           or ("a workshop" if workshop else "") or (f"only {who} says so" if len({v[0] for v in agree}) < 2 else ""))
    kind = ("journalArticle" if record["type"] == "journal-article" else "conferencePaper") if record and who == "Crossref" else (
        "journalArticle" if venue in JOURNALS else "conferencePaper")
    forum = note["forum"] if who == "OpenReview" else ""
    return {**out, "state": "unsure" if why else "confirmed", "venue": venue, "year": year, "why": why,
            "sources": list(dict.fromkeys(v[0] for v in agree)),
            "set": fields_of(kind, venue, year, record if who == "Crossref" else None, forum)}


def change_of(data: dict, wanted: dict) -> dict:
    # The change that makes this item what the sources prove: the new fields, none that the new
    # kind has no place for (None takes a field away), and the arXiv number kept in Extra.
    change = {f: None for f in KIND_FIELDS if f in data and f not in wanted}
    change.update({f: v for f, v in wanted.items() if v or f in data or f == "DOI"})
    number = importer._identifiers(data)[0]
    if number and wanted["itemType"] != "preprint" and importer._identifiers({"extra": data.get("extra") or ""})[0] != number:
        change["extra"] = "\n".join(filter(None, [(data.get("extra") or "").rstrip("\n"), f"arXiv: {number}"]))
    return {f: v for f, v in change.items() if v != data.get(f, None if v is None else "\0")}
