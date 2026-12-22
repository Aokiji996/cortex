"""Candidate result shared by the search worker and the Gmail check."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Required, TypedDict


class Candidate(TypedDict, total=False):
    title: Required[str]
    authors: list[str]
    year: int | None
    venue: str
    doi: str
    arxiv_id: str
    url: str
    pdf_url: str
    abstract: str
    relevance: float
    why: str
    sources: list[str]


class CandidateBatch(TypedDict):
    queries: list[str]
    candidates: list[Candidate]


def batch(queries: list[str], rows: Iterable[Candidate]) -> CandidateBatch:
    # Collect every titled row in the old result shape, preserving identifiers, origins,
    # anchor/query or subscription and message attribution. Check optional relevance in 0..1.
    # Do not discard mail mentions without a DOI or URL; a title is also a deduplication key.
    # Return one untruncated result for the Console job/run. The papers service handles DOI, arXiv and
    # normalized title matches across batches (including dropped rows) and the Zotero index,
    # marks papers already held and owns the candidate states. An empty run has no rows.
    if not isinstance(queries, list) or not all(isinstance(q, str) for q in queries):
        raise ValueError("queries must be a list of strings")
    candidates = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("title"), str) or not row["title"].strip():
            raise ValueError("candidate needs a title")
        score = row.get("relevance")
        if score is not None and (type(score) not in (int, float) or not 0 <= score <= 1):
            raise ValueError("candidate relevance must be a number from zero to one")
        candidates.append(dict(row))
    return {"queries": list(queries), "candidates": candidates}
