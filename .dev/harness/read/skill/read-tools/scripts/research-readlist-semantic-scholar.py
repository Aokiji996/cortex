"""Crawl Semantic Scholar from the known papers in a search anchor."""

from __future__ import annotations

import argparse
import difflib
import json
import re
import time
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

if __package__:
    from . import candidates, paths, s2_limiter
else:
    import candidates
    import paths
    import s2_limiter

from argparse import Namespace
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from scripts.candidates import Candidate


BASE_URL = "https://api.semanticscholar.org/graph/v1"
RECOMMENDATIONS_URL = "https://api.semanticscholar.org/recommendations/v1"
PAPER_FIELDS = ",".join(
    [
        "paperId",
        "title",
        "abstract",
        "authors",
        "year",
        "publicationDate",
        "url",
        "externalIds",
        "openAccessPdf",
        "citationCount",
        "fieldsOfStudy",
        "venue",
        "isOpenAccess",
        "publicationTypes",
        "referenceCount",
        "influentialCitationCount",
    ]
)
CITATION_FIELDS = ",".join(
    [
        "contexts",
        "intents",
        "isInfluential",
        "citingPaper.paperId",
        "citingPaper.title",
        "citingPaper.abstract",
        "citingPaper.authors",
        "citingPaper.year",
        "citingPaper.publicationDate",
        "citingPaper.url",
        "citingPaper.externalIds",
        "citingPaper.openAccessPdf",
        "citingPaper.citationCount",
        "citingPaper.fieldsOfStudy",
        "citingPaper.venue",
        "citingPaper.isOpenAccess",
        "citingPaper.publicationTypes",
        "citingPaper.referenceCount",
        "citingPaper.influentialCitationCount",
    ]
)
REFERENCE_FIELDS = CITATION_FIELDS.replace("citingPaper.", "citedPaper.")


def normalize_title(title):
    return re.sub(r"[^a-z0-9]+", " ", (title or "").lower()).strip()


def title_similarity(left, right):
    left_norm = normalize_title(left)
    right_norm = normalize_title(right)
    if not left_norm or not right_norm:
        return 0.0
    if left_norm == right_norm:
        return 1.0
    if left_norm in right_norm or right_norm in left_norm:
        return 0.96
    return difflib.SequenceMatcher(None, left_norm, right_norm).ratio()


def title_query_variants(title):
    variants = [title]
    if ":" in title:
        prefix, suffix = title.split(":", 1)
        suffix = suffix.strip()
        if suffix:
            variants.append(suffix)
            variants.append(f"{prefix.strip()} {suffix}")
    variants.append(re.sub(r"^[A-Z0-9+-]{2,}:\s*", "", title).strip())

    unique = []
    seen = set()
    for variant in variants:
        normalized = normalize_title(variant)
        if variant and normalized and normalized not in seen:
            unique.append(variant)
            seen.add(normalized)
    return unique


def _identifier(value):
    for prefix, pattern in [
        ("DOI:", r"(?:https?://(?:dx\.)?doi\.org/|doi:\s*)?(10\.\d{4,9}/[^\s]+)"),
        ("ARXIV:", r"(?:arxiv:\s*|https?://arxiv.org/(?:abs|pdf)/)?((?:\d{4}\.\d{4,5}|[a-z.-]+/\d{7})(?:v\d+)?)(?:\.pdf)?"),
        ("", r"(?:S2:)?([a-f0-9]{40})"),
        ("CorpusID:", r"CorpusID:(\d+)"),
    ]:
        found = re.fullmatch(pattern, value, re.I)
        if found:
            return prefix + found[1]
    return None


def _in_window(paper, since, until):
    published = paper.get("publicationDate")
    if published:
        day = date.fromisoformat(published[:10])
        return (since is None or since <= day) and day <= until
    year = paper.get("year")
    if year and (year > until.year or (since and year < since.year)):
        return False
    if since is None and until >= date.today():
        return True
    if year and (not since or since <= date(year, 1, 1)) and until >= date(year, 12, 31):
        return True
    raise ValueError(f"Publication date unresolved: {paper.get('title')}")


def anchor_seeds(anchor: Path) -> list[str]:
    # Read known papers from the anchor body, including the first anchor's Recently Read
    # entries. Extract their titles or identifiers, preserving order and dropping duplicates.
    seeds = []
    active = False
    for line in anchor.read_text(encoding="utf-8").splitlines():
        heading = re.match(r"^#{1,6}\s+(.+?)\s*$", line)
        if heading:
            active = heading[1].casefold() in {"known papers", "recently read"}
        elif active and (item := re.match(r"^\s*[-*+]\s+(.+)", line)):
            value = re.sub(r"^\d{4}-\d{2}-\d{2}:\s*", "", item[1])
            quoted = re.match(r'["“](.+?)["”](?:\s|$)', value)
            link = re.match(r"\[([^\]]+)\]\(([^)]+)\)", value)
            if quoted:
                value = quoted[1]
            elif link:
                value = link[2] if _identifier(link[2]) else link[1]
            else:
                value = re.split(r"\s+(?:--|—)\s+", value)[0].strip("* ")
            if value and value.casefold() not in {s.casefold() for s in seeds}:
                seeds.append(value)
    return seeds


def resolve_seed(title: str) -> dict | None:
    # Prefer an exact identifier. Otherwise query title variants and compare normalized
    # titles before choosing a match; keep an unresolved seed visible in the run result.
    identifier = _identifier(title)
    if identifier:
        try:
            return request_json(f"{BASE_URL}/paper/{quote(identifier, safe=':')}", {"fields": PAPER_FIELDS})
        except HTTPError as exc:
            if exc.code == 404:
                return None
            raise
    best = None
    score = 0
    for query in title_query_variants(title):
        result = request_json(f"{BASE_URL}/paper/search", {"query": query, "limit": 5, "fields": PAPER_FIELDS})
        for hit in result["data"]:
            similarity = title_similarity(title, hit.get("title"))
            if similarity > score:
                best, score = hit, similarity
            if score == 1:
                return best
    return best if score >= 0.85 else None


def request_json(url: str, params: dict | None = None) -> dict:
    # Use the configured Semantic Scholar key when available. Take a shared s2_limiter slot
    # for every request and retry, respecting Retry-After and bounded retries on rate limits.
    try:
        headers = {"x-api-key": paths.setting("SEMANTIC_SCHOLAR_API_KEY")}
    except (KeyError, FileNotFoundError):
        headers = {}
    request = Request(url + ("?" + urlencode(params) if params else ""), headers=headers)
    for attempt in range(4):
        s2_limiter.wait_for_slot()
        try:
            with urlopen(request, timeout=30) as response:
                return json.load(response)
        except HTTPError as exc:
            exc.close()
            if exc.code != 429 or attempt == 3:
                raise
            time.sleep(s2_limiter.retry_delay(exc))


class PartialCrawl(ValueError):
    def __init__(self, rows, errors):
        super().__init__("; ".join(errors))
        self.rows = rows


def related_papers(seed: dict, since: date | None, until: date) -> list[Candidate]:
    # Page references, citations and recommendations. Apply the date window to candidate
    # papers, not the seed. Retain relation, influential citations and seed attribution.
    paper_id = quote(seed["paperId"], safe="")
    rows, errors = [], []

    def collect(paper, relation, influential=False):
        if not paper or not paper.get("title"):
            return
        try:
            try:
                include = _in_window(paper, since, until)
            except ValueError:
                if not paper.get("paperId"):
                    raise
                details = request_json(f"{BASE_URL}/paper/{quote(paper['paperId'], safe='')}",
                                       {"fields": "title,publicationDate,year"})
                include = _in_window({**paper, **details}, since, until)
        except (OSError, KeyError, ValueError) as exc:
            errors.append(f"{relation} {paper['title']}: {exc}")
            return
        if not include:
            return
        ids = paper.get("externalIds") or {}
        source = f"{relation} of {seed['title']}"
        if influential:
            source += " (influential)"
        rows.append({"title": paper["title"], "authors": [a["name"] for a in paper.get("authors") or [] if a.get("name")],
                     "doi": ids.get("DOI") or "", "arxiv_id": ids.get("ArXiv") or "",
                     "url": paper.get("url") or "", "pdf_url": (paper.get("openAccessPdf") or {}).get("url") or "",
                     "abstract": paper.get("abstract") or "", "year": paper.get("year"),
                     "venue": paper.get("venue") or "", "sources": [source]})
    for endpoint, field, relation, fields in [("references", "citedPaper", "reference", REFERENCE_FIELDS),
                                              ("citations", "citingPaper", "citation", CITATION_FIELDS)]:
        offset = 0
        while True:
            try:
                edges = request_json(f"{BASE_URL}/paper/{paper_id}/{endpoint}",
                                     {"offset": offset, "limit": 100, "fields": fields})
                page = edges["data"]
            except (OSError, ValueError, KeyError) as exc:
                errors.append(f"{endpoint}, offset {offset}: {exc}")
                break
            for edge in page:
                collect(edge.get(field), relation, edge.get("isInfluential"))
            if edges.get("next") is None:
                break
            if edges["next"] <= offset:
                errors.append(f"Non-advancing {endpoint} cursor")
                break
            offset = edges["next"]
    try:
        recs = request_json(f"{RECOMMENDATIONS_URL}/papers/forpaper/{paper_id}", {"limit": 100, "fields": PAPER_FIELDS})
        for paper in recs["recommendedPapers"]:
            collect(paper, "recommendation")
    except (OSError, ValueError, KeyError) as exc:
        errors.append(f"recommendations: {exc}")
    if errors:
        raise PartialCrawl(rows, errors)
    return rows


def run(args: Namespace) -> dict:
    # Crawl the named anchor's seeds, exclude the seeds themselves, merge duplicate hits
    # and rank using the old relation/seed evidence. Preserve metadata, unresolved seeds
    # and request errors. Return rows to the search worker for its single combined batch.
    seeds = anchor_seeds(args.anchor)
    excluded = {normalize_title(seed) for seed in seeds}
    unresolved, errors, found = [], [], {}
    for title in seeds:
        try:
            seed = resolve_seed(title)
            if not seed:
                unresolved.append(title)
                continue
            excluded.add(normalize_title(seed["title"]))
            papers = related_papers(seed, args.since, args.until)
        except PartialCrawl as exc:
            papers = exc.rows
            errors.append({"seed": title, "error": str(exc)})
        except (OSError, KeyError, ValueError) as exc:
            errors.append({"seed": title, "error": str(exc)})
            continue
        for paper in papers:
            key = normalize_title(paper["title"])
            row = found.setdefault(key, {**paper, "sources": []})
            row["sources"].extend(source for source in paper["sources"] if source not in row["sources"])
            row.update({k: v for k, v in paper.items() if v and not row.get(k)})
    rows = []
    for key, row in found.items():
        if key in excluded:
            continue
        sources = row["sources"]
        relations = {s.partition(" of ")[0] for s in sources}
        hits = {s.partition(" of ")[2].removesuffix(" (influential)") for s in sources}
        score = sum(weight for kind, weight in (("recommendation", 4), ("citation", 3), ("reference", 1.5)) if kind in relations)
        score += min(16, 2.5 * len(hits)) + min(4, sum(s.endswith(" (influential)") for s in sources))
        row["relevance"] = round(score / 28.5, 4)
        row["why"] = f"{args.anchor.stem}: " + "; ".join(sources)
        rows.append(row)
    rows.sort(key=lambda row: (-row["relevance"], row["title"].casefold()))
    return {**candidates.batch(seeds, rows), "unresolved": unresolved, "errors": errors,
            "complete": not errors and not unresolved}


def main(argv: list[str] | None = None) -> int:
    # Accept anchor and date window, emit crawl results as JSON and identify partial runs.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("anchor", type=Path)
    parser.add_argument("--since", type=date.fromisoformat)
    parser.add_argument("--until", type=date.fromisoformat, default=date.today())
    args = parser.parse_args(argv)
    if args.since and args.since > args.until:
        parser.error("--since is later than --until")
    result = run(args)
    print(json.dumps(result, ensure_ascii=False))
    return int(not result["complete"])


if __name__ == "__main__":
    raise SystemExit(main())
