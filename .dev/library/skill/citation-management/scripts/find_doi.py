#!/usr/bin/env python3
"""
Title/Author → DOI Resolver using CrossRef and Semantic Scholar APIs.
Resolves paper titles (with optional author and year) to DOIs.
Precision-first: no match is always preferable to a wrong match.
"""

import argparse
import difflib
import html
import json
import os
import re
import sys
import time
import unicodedata
from typing import Optional, List, Dict, Any

import requests


class DOIFinder:
    """Resolve paper titles to DOIs via CrossRef and Semantic Scholar APIs."""

    CROSSREF_API = "https://api.crossref.org/works"
    S2_API = "https://api.semanticscholar.org/graph/v1/paper/search/match"
    S2_FIELDS = "paperId,externalIds,title,authors,year,citationCount"
    SELECT_FIELDS = (
        "DOI,title,author,score,issued,type,"
        "container-title,is-referenced-by-count"
    )
    PREFERRED_TYPES = {"journal-article", "proceedings-article"}

    def __init__(self, s2_api_key: Optional[str] = None):
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": (
                "DOIFinder/1.0 "
                "(Citation Management Tool; mailto:support@example.com)"
            )
        })
        self.s2_api_key = s2_api_key or os.environ.get("S2_API_KEY")
        if not self.s2_api_key:
            print(
                "Warning: No S2 API key provided. Semantic Scholar queries "
                "will use unauthenticated access (unreliable, shared rate limit).",
                file=sys.stderr,
            )

    # ------------------------------------------------------------------
    # Title normalization (6-step pipeline)
    # ------------------------------------------------------------------

    def _normalize_title(self, title: str) -> str:
        """Normalize a title through 6-step pipeline for comparison."""
        # 1. NFKC unicode normalization
        title = unicodedata.normalize("NFKC", title)
        # 2. Strip LaTeX commands
        title = re.sub(r"\\textbf\{([^}]*)\}", r"\1", title)
        title = re.sub(r"\\emph\{([^}]*)\}", r"\1", title)
        title = re.sub(r"\\textit\{([^}]*)\}", r"\1", title)
        title = re.sub(r"\\text\{([^}]*)\}", r"\1", title)
        title = re.sub(r"\\[a-zA-Z]+\{([^}]*)\}", r"\1", title)
        # Strip math mode: $...$ -> content without backslashes
        title = re.sub(r"\$([^$]*)\$", lambda m: re.sub(r"[\\{}^_]", "", m.group(1)), title)
        # 3. HTML unescape
        title = html.unescape(title)
        # 4. Lowercase
        title = title.lower()
        # 5. Strip punctuation (keep hyphens and spaces)
        title = re.sub(r"[^\w\s-]", " ", title)
        # 6. Normalize whitespace
        title = re.sub(r"\s+", " ", title).strip()
        return title

    # ------------------------------------------------------------------
    # Title similarity with subtitle handling
    # ------------------------------------------------------------------

    def _compute_title_similarity(self, query: str, candidate: str) -> float:
        """Compute title similarity with subtitle handling.

        Splits on colon/em-dash BEFORE normalization, then normalizes each
        part separately. Compares full and main title, takes max.
        """
        # Split on subtitle separators BEFORE normalization (normalization
        # strips colons, so splitting after would never find a separator).
        separators = re.compile(r"\s*[:\u2014]\s*")
        q_parts_raw = separators.split(query, maxsplit=1)
        c_parts_raw = separators.split(candidate, maxsplit=1)

        # Normalize each part separately
        q_norm = self._normalize_title(query)
        c_norm = self._normalize_title(candidate)
        q_main_norm = self._normalize_title(q_parts_raw[0])
        c_main_norm = self._normalize_title(c_parts_raw[0])

        # Full title comparison
        full_sim = difflib.SequenceMatcher(None, q_norm, c_norm).ratio()

        similarities = [full_sim]

        # Compare main titles (before colon/dash)
        main_sim = difflib.SequenceMatcher(
            None, q_main_norm, c_main_norm
        ).ratio()
        similarities.append(main_sim)

        # Compare query main title against full candidate (and vice versa)
        if len(q_parts_raw) > 1:
            sim = difflib.SequenceMatcher(None, q_main_norm, c_norm).ratio()
            similarities.append(sim)
        if len(c_parts_raw) > 1:
            sim = difflib.SequenceMatcher(None, q_norm, c_main_norm).ratio()
            similarities.append(sim)

        return max(similarities)

    # ------------------------------------------------------------------
    # Confidence scoring
    # ------------------------------------------------------------------

    @staticmethod
    def _compute_confidence(
        title_sim: float,
        author_match: float,
        year_match: float,
        has_author: bool,
        has_year: bool,
    ) -> float:
        """Compute weighted confidence with weight redistribution."""
        if has_author and has_year:
            return 0.7 * title_sim + 0.2 * author_match + 0.1 * year_match
        elif has_author:
            return 0.8 * title_sim + 0.2 * author_match
        elif has_year:
            return 0.9 * title_sim + 0.1 * year_match
        else:
            return title_sim

    @staticmethod
    def _compute_year_match(query_year: int, candidate_year: Optional[int]) -> float:
        """Year match: exact=1.0, off-by-1=0.5, else=0.0."""
        if candidate_year is None:
            return 0.0
        diff = abs(query_year - candidate_year)
        if diff == 0:
            return 1.0
        elif diff == 1:
            return 0.5
        return 0.0

    @staticmethod
    def _compute_author_match(
        query_author: str, candidate_authors: List[Dict[str, str]]
    ) -> float:
        """First author surname match (case-insensitive, normalize diacritics)."""
        if not query_author or not candidate_authors:
            return 0.0

        def normalize_name(name: str) -> str:
            name = unicodedata.normalize("NFKD", name)
            name = "".join(c for c in name if not unicodedata.combining(c))
            return name.lower().strip()

        q_normalized = normalize_name(query_author)


        # Compare against first author only
        first = candidate_authors[0]
        if not isinstance(first, dict) or "family" not in first:
            return 0.0
        return 1.0 if normalize_name(first["family"]) == q_normalized else 0.0

    # ------------------------------------------------------------------
    # Disambiguation
    # ------------------------------------------------------------------

    def _disambiguate(
        self, candidates: List[Dict[str, Any]]
    ) -> Optional[Dict[str, Any]]:
        """Tiebreaker for near-identical candidates.

        Priority order:
        1. Prefer journal-article/proceedings-article over posted-content
        2. Prefer earliest issued date
        3. Prefer highest is-referenced-by-count

        Returns None if the top two candidates are tied on all dimensions
        (precision-first: no match > wrong match).
        """
        def sort_key(c):
            type_score = 1 if c.get("type") in self.PREFERRED_TYPES else 0
            issued_year = c.get("issued_year") or 9999
            citation_count = c.get("citation_count", 0)
            return (-type_score, issued_year, -citation_count)

        candidates.sort(key=sort_key)

        # True tie: if top 2 have identical sort keys, return None
        if len(candidates) >= 2:
            if sort_key(candidates[0]) == sort_key(candidates[1]):
                return None

        return candidates[0]

    # ------------------------------------------------------------------
    # CrossRef query cascade
    # ------------------------------------------------------------------

    def _build_cascade_queries(
        self,
        title: str,
        authors: Optional[str] = None,
        year: Optional[int] = None,
    ) -> List[Dict[str, str]]:
        """Build the 4-priority cascade query parameter list.

        1. title+author+year
        2. title+author
        3. title+year
        4. title only
        """
        queries = []

        if authors and year:
            queries.append({
                "query.bibliographic": title,
                "query.author": authors,
                "filter": f"from-pub-date:{year - 1},until-pub-date:{year + 1}",
            })
        if authors:
            queries.append({
                "query.bibliographic": title,
                "query.author": authors,
            })
        if year:
            queries.append({
                "query.bibliographic": title,
                "filter": f"from-pub-date:{year - 1},until-pub-date:{year + 1}",
            })
        queries.append({
            "query.bibliographic": title,
        })

        return queries

    def _query_crossref_level(
        self, query_params: Dict[str, str]
    ) -> List[Dict[str, Any]]:
        """Execute a single CrossRef query level. Returns items or []."""
        base_params = {
            "rows": "5",
            "sort": "score",
            "order": "desc",
            "select": self.SELECT_FIELDS,
        }
        params = {**base_params, **query_params}
        try:
            response = self.session.get(
                self.CROSSREF_API, params=params, timeout=15
            )
            if response.status_code != 200:
                return []
            data = response.json()
            return data.get("message", {}).get("items", [])
        except (requests.exceptions.RequestException, ValueError, KeyError):
            return []

    # ------------------------------------------------------------------
    # Extract candidate info from CrossRef item
    # ------------------------------------------------------------------

    @staticmethod
    def _extract_candidate(item: Dict[str, Any]) -> Dict[str, Any]:
        """Extract normalized candidate info from a CrossRef item."""
        doi = item.get("DOI", "")
        titles = item.get("title", [])
        title = titles[0] if titles else ""
        authors = item.get("author", [])
        if not isinstance(authors, list):
            authors = []
        issued = item.get("issued")
        year = None
        if isinstance(issued, dict):
            date_parts = issued.get("date-parts") or [[]]
            if date_parts and date_parts[0]:
                year = date_parts[0][0]
        item_type = item.get("type", "")
        citation_count = item.get("is-referenced-by-count", 0)

        return {
            "doi": doi,
            "title": title,
            "authors": authors,
            "issued_year": year,
            "type": item_type,
            "citation_count": citation_count,
        }

    # ------------------------------------------------------------------
    # DBLP DOI lookup
    # ------------------------------------------------------------------

    DBLP_API = "https://dblp.org/search/publ/api"

    def _lookup_dblp_doi(self, title: str) -> Optional[str]:
        """Look up a DOI via DBLP title search.

        Checks result hits for a doi field first; if none, checks the ee
        field for an ArXiv URL and constructs a DOI from the ArXiv ID.

        Returns DOI string or None.
        """
        params = {"q": title, "format": "json", "h": "5"}
        try:
            response = self.session.get(
                self.DBLP_API, params=params, timeout=15
            )
            if response.status_code != 200:
                return None
            data = response.json()
        except (requests.exceptions.RequestException, ValueError, KeyError):
            return None

        hits = (
            data.get("result", {}).get("hits", {}).get("hit")
        )
        if not isinstance(hits, list):
            return None

        arxiv_pattern = re.compile(r"(\d{4}\.\d{4,5})")

        result = self._scan_dblp_hits(hits, arxiv_pattern)
        if result:
            return result

        # If exact title found nothing, retry with keyword search
        # to catch alternate versions (e.g., ArXiv preprint vs conference)
        # Extract significant words (4+ chars, skip common stop words)
        stop = {"with", "from", "that", "this", "have", "will", "been", "were",
                "their", "them", "than", "also", "into", "some", "only", "over"}
        keywords = [w for w in re.findall(r"[A-Za-z]{4,}", title)
                    if w.lower() not in stop][:6]
        if len(keywords) >= 3:
            kw_query = " ".join(keywords)
            try:
                params2 = {"q": kw_query, "format": "json", "h": "5"}
                resp2 = self.session.get(
                    self.DBLP_API, params=params2, timeout=15
                )
                if resp2.status_code == 200:
                    data2 = resp2.json()
                    hits2 = data2.get("result", {}).get("hits", {}).get("hit")
                    if isinstance(hits2, list):
                        result2 = self._scan_dblp_hits(hits2, arxiv_pattern)
                        if result2:
                            return result2
            except (requests.exceptions.RequestException, ValueError, KeyError):
                pass

        return None

    def _scan_dblp_hits(
        self, hits: list, arxiv_pattern: re.Pattern
    ) -> Optional[str]:
        """Scan DBLP hits for DOI or ArXiv URL."""
        for hit in hits:
            info = hit.get("info", {})
            if not isinstance(info, dict):
                continue

            # Priority 1: direct DOI field
            doi = info.get("doi")
            if doi:
                return doi

            # Priority 2: ArXiv URL in ee field
            ee = info.get("ee", "")
            if isinstance(ee, str) and "arxiv" in ee.lower():
                m = arxiv_pattern.search(ee)
                if m:
                    return f"10.48550/arXiv.{m.group(1)}"

        return None

    # ------------------------------------------------------------------
    # Semantic Scholar query
    # ------------------------------------------------------------------

    def _query_semantic_scholar(
        self,
        title: str,
        authors: Optional[str] = None,
        year: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """Query Semantic Scholar /paper/search/match as fallback.

        Returns dict with {doi, confidence, source, matched_title} or None.
        """
        # Hyphen caveat: S2 returns no results for hyphenated terms
        query_title = title.replace("-", " ")

        params = {
            "query": query_title,
            "fields": self.S2_FIELDS,
        }

        headers = {}
        if self.s2_api_key:
            headers["x-api-key"] = self.s2_api_key

        try:
            response = self.session.get(
                self.S2_API, params=params, headers=headers, timeout=15
            )
        except (requests.exceptions.RequestException, ValueError, KeyError):
            return None

        if response.status_code == 404:
            return None
        if response.status_code != 200:
            return None

        try:
            data = response.json()
        except (ValueError, KeyError):
            return None

        if not data or not isinstance(data, dict):
            return None

        # S2 /paper/search/match wraps results in {"data": [{paper}, ...]}
        papers = data.get("data")
        if not isinstance(papers, list) or len(papers) == 0:
            return None
        paper = papers[0]
        if not isinstance(paper, dict):
            return None

        # Extract DOI via the extraction chain:
        # externalIds.DOI → externalIds.ArXiv → DBLP title search → None
        external_ids = paper.get("externalIds", {}) or {}
        doi = external_ids.get("DOI")
        if not doi:
            arxiv_id = external_ids.get("ArXiv")
            if arxiv_id:
                doi = f"10.48550/arXiv.{arxiv_id}"

        if not doi:
            # DBLP fallback: if we have a title, try DBLP search
            fallback_title = paper.get("title", "")
            if fallback_title:
                try:
                    doi = self._lookup_dblp_doi(fallback_title)
                except (requests.exceptions.RequestException, ValueError,
                        KeyError, TypeError):
                    doi = None

        # Build fallback URL when no DOI available
        fallback_url = None
        if not doi:
            arxiv_id = external_ids.get("ArXiv")
            if arxiv_id:
                fallback_url = f"https://arxiv.org/abs/{arxiv_id}"
            elif paper.get("paperId"):
                fallback_url = f"https://www.semanticscholar.org/paper/{paper['paperId']}"

        if not doi and not fallback_url:
            return None

        matched_title = paper.get("title", "")
        if not matched_title:
            return None

        # Use same confidence scoring as CrossRef path
        has_author = authors is not None and authors != ""
        has_year = year is not None

        title_sim = self._compute_title_similarity(title, matched_title)

        # S2 author format: [{"name": "First Last"}] — extract surname
        s2_authors = paper.get("authors", []) or []
        author_match = 0.0
        if has_author and s2_authors:
            # Convert S2 author format to CrossRef-style for reuse
            cr_style_authors = []
            for a in s2_authors:
                name = a.get("name", "")
                parts = name.split()
                if parts:
                    cr_style_authors.append({"family": parts[-1]})
            author_match = self._compute_author_match(authors, cr_style_authors)

        year_match = 0.0
        if has_year:
            s2_year = paper.get("year")
            year_match = self._compute_year_match(year, s2_year)

        confidence = self._compute_confidence(
            title_sim=title_sim,
            author_match=author_match,
            year_match=year_match,
            has_author=has_author,
            has_year=has_year,
        )

        # Apply same threshold logic
        if has_author or has_year:
            threshold = 0.85
        else:
            threshold = 0.92

        if confidence < threshold:
            return None

        return {
            "doi": doi,
            "confidence": confidence,
            "source": "semantic_scholar",
            "matched_title": matched_title,
            "url": fallback_url,
        }

    # ------------------------------------------------------------------
    # Public method
    # ------------------------------------------------------------------

    def find_doi(
        self,
        title: str,
        authors: Optional[str] = None,
        year: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """Resolve a paper title to a DOI via CrossRef, then Semantic Scholar.

        Args:
            title: Paper title.
            authors: First author surname (optional).
            year: Publication year (optional).

        Returns:
            Dict with {doi, confidence, source, matched_title} or None.
        """
        # Try CrossRef first
        result = self._find_doi_crossref(title, authors=authors, year=year)
        if result:
            return result

        # Fallback to Semantic Scholar
        try:
            return self._query_semantic_scholar(title, authors=authors, year=year)
        except (requests.exceptions.RequestException, ValueError, KeyError,
                TypeError, IndexError, AttributeError):
            return None

    def _find_doi_crossref(
        self,
        title: str,
        authors: Optional[str] = None,
        year: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """Try to resolve via CrossRef. Returns result dict or None.

        Drives the cascade with confidence-gating: for each cascade level,
        query and score results. If any candidate passes the threshold,
        return it. Otherwise, continue to the next (broader) cascade level.
        """
        has_author = authors is not None and authors != ""
        has_year = year is not None

        # Determine threshold
        if has_author or has_year:
            threshold = 0.85
        else:
            threshold = 0.92

        try:
            cascade_queries = self._build_cascade_queries(
                title, authors=authors, year=year
            )
        except (requests.exceptions.RequestException, ValueError, KeyError,
                TypeError, IndexError, AttributeError):
            return None

        for query_params in cascade_queries:
            try:
                items = self._query_crossref_level(query_params)
            except (requests.exceptions.RequestException, ValueError, KeyError,
                    TypeError, IndexError, AttributeError):
                continue

            if not items:
                continue

            scored_candidates = []
            for item in items:
                try:
                    candidate = self._extract_candidate(item)
                    if not candidate["doi"] or not candidate["title"]:
                        continue

                    title_sim = self._compute_title_similarity(
                        title, candidate["title"]
                    )

                    # If query provides author but candidate has no author
                    # metadata, redistribute author weight to title.
                    candidate_has_authors = bool(candidate["authors"])
                    effective_has_author = has_author and candidate_has_authors

                    author_match = (
                        self._compute_author_match(authors, candidate["authors"])
                        if effective_has_author else 0.0
                    )
                    year_match = (
                        self._compute_year_match(year, candidate["issued_year"])
                        if has_year else 0.0
                    )

                    confidence = self._compute_confidence(
                        title_sim=title_sim,
                        author_match=author_match,
                        year_match=year_match,
                        has_author=effective_has_author,
                        has_year=has_year,
                    )

                    if confidence >= threshold:
                        scored_candidates.append({
                            "doi": candidate["doi"],
                            "confidence": confidence,
                            "matched_title": candidate["title"],
                            "type": candidate["type"],
                            "issued_year": candidate["issued_year"],
                            "citation_count": candidate["citation_count"],
                        })
                except (TypeError, KeyError, IndexError, AttributeError) as e:
                    print(
                        f"Warning: skipping malformed CrossRef item: {e}",
                        file=sys.stderr,
                    )
                    continue

            if not scored_candidates:
                # No confident match at this cascade level; try next
                continue

            # Sort by confidence descending, then disambiguate ties
            scored_candidates.sort(key=lambda c: -c["confidence"])

            top_conf = scored_candidates[0]["confidence"]
            top_group = [
                c for c in scored_candidates
                if abs(c["confidence"] - top_conf) < 0.01
            ]

            if len(top_group) > 1:
                best = self._disambiguate(top_group)
            else:
                best = top_group[0]

            if best is None:
                # Disambiguation returned None (true tie); try next level
                continue

            return {
                "doi": best["doi"],
                "confidence": best["confidence"],
                "source": "crossref",
                "matched_title": best["matched_title"],
                "url": None,
            }

        return None


# ------------------------------------------------------------------
# CLI
# ------------------------------------------------------------------

def main():
    """Command-line interface."""
    parser = argparse.ArgumentParser(
        description="Resolve paper titles to DOIs via CrossRef API",
        epilog='Example: python find_doi.py "Attention Is All You Need" --authors Vaswani --year 2017',
    )

    parser.add_argument(
        "titles",
        nargs="*",
        help="Paper title(s) to resolve",
    )
    parser.add_argument(
        "--authors",
        help="First author surname (used for scoring)",
    )
    parser.add_argument(
        "--year",
        type=int,
        help="Publication year (used for scoring and CrossRef date filter)",
    )
    parser.add_argument(
        "-i", "--input",
        help="Input file with titles (one per line)",
    )
    parser.add_argument(
        "-o", "--output",
        help="Output file (default: stdout)",
    )
    parser.add_argument(
        "--format",
        choices=["text", "json"],
        default="text",
        help="Output format (default: text)",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=1.0,
        help="Delay between API calls in seconds (default: 1.0)",
    )
    parser.add_argument(
        "--s2-api-key",
        help="Semantic Scholar API key (overrides S2_API_KEY env var)",
    )

    args = parser.parse_args()

    # Collect titles
    titles = []
    if args.titles:
        titles.extend(args.titles)
    if args.input:
        try:
            with open(args.input, "r", encoding="utf-8") as f:
                file_titles = [line.strip() for line in f if line.strip()]
                titles.extend(file_titles)
        except FileNotFoundError:
            print(f"Error: Input file not found: {args.input}", file=sys.stderr)
            sys.exit(1)
        except Exception as e:
            print(f"Error reading input file: {e}", file=sys.stderr)
            sys.exit(1)

    if not titles:
        parser.print_help()
        sys.exit(1)

    finder = DOIFinder(s2_api_key=args.s2_api_key)
    results = []

    for i, title in enumerate(titles):
        print(f"Resolving {i + 1}/{len(titles)}: {title}", file=sys.stderr)
        result = finder.find_doi(title, authors=args.authors, year=args.year)
        results.append({
            "query": title,
            "doi": result["doi"] if result else None,
            "confidence": result["confidence"] if result else None,
            "source": result["source"] if result else None,
            "matched_title": result["matched_title"] if result else None,
            "url": result.get("url") if result else None,
        })

        if i < len(titles) - 1:
            time.sleep(args.delay)

    # Format output
    if args.format == "json":
        output = json.dumps(results, indent=2)
    else:
        lines = []
        for r in results:
            lines.append(r["doi"] or r["url"] or "")
        output = "\n".join(lines)

    # Write output
    if args.output:
        try:
            with open(args.output, "w", encoding="utf-8") as f:
                f.write(output + "\n")
            print(
                f"Successfully wrote {len(results)} results to {args.output}",
                file=sys.stderr,
            )
        except Exception as e:
            print(f"Error writing output file: {e}", file=sys.stderr)
            sys.exit(1)
    else:
        print(output)

    # Collect unresolved papers and write to file
    unresolved = [r for r in results if not r["doi"] and not r["url"]]
    url_only = [r for r in results if not r["doi"] and r["url"]]

    if unresolved or url_only:
        # Write unresolved report next to output or in current dir
        report_path = args.output.rsplit(".", 1)[0] + "_unresolved.md" if args.output else "unresolved_citations.md"
        try:
            with open(report_path, "w", encoding="utf-8") as f:
                f.write("# Unresolved Citations\n\n")
                f.write(f"**Date:** {time.strftime('%Y-%m-%d %H:%M')}\n")
                f.write(f"**Total queried:** {len(results)}\n\n")

                if unresolved:
                    f.write(f"## No DOI Found ({len(unresolved)})\n\n")
                    f.write("These papers could not be resolved to a DOI or URL. Manual BibTeX entry required.\n\n")
                    for r in unresolved:
                        f.write(f"- **{r['query']}**\n")
                    f.write("\n")

                if url_only:
                    f.write(f"## URL Fallback Only ({len(url_only)})\n\n")
                    f.write("These papers have no DOI but were found via Semantic Scholar. URL provided as fallback.\n\n")
                    for r in url_only:
                        f.write(f"- **{r['query']}**\n  URL: {r['url']}\n")
                    f.write("\n")

            print(f"Unresolved report written to: {report_path}", file=sys.stderr)
        except Exception as e:
            print(f"Warning: Could not write unresolved report: {e}", file=sys.stderr)

    # Summary for batch
    if len(titles) > 1:
        found_doi = sum(1 for r in results if r["doi"])
        found_url = len(url_only)
        total_found = found_doi + found_url
        rate = total_found / len(titles) * 100
        print(
            f"\nResolved {total_found}/{len(titles)} titles ({rate:.1f}%) — {found_doi} DOI, {found_url} URL fallback",
            file=sys.stderr,
        )
        if unresolved:
            print(
                f"Unresolved: {len(unresolved)} papers (see {report_path})",
                file=sys.stderr,
            )


if __name__ == "__main__":
    main()