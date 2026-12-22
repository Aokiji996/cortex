"""Extract every paper named in a fetched Scholar alert manifest."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from email import policy
from email.parser import BytesParser
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

if __package__:
    from . import candidates, utf8
else:
    import candidates
    import utf8

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from scripts.candidates import Candidate, CandidateBatch


@dataclass
class ExtractedPaperMention:
    title: str
    citation: str
    snippet: str
    scholar_url: str
    direct_url: str


@dataclass
class ParsedScholarEmail:
    subject: str
    subscription_label: str
    message_id: str
    sent_at: str
    papers: list[ExtractedPaperMention]


def normalize_whitespace(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def normalize_title_key(text: str) -> str:
    text = normalize_whitespace(unescape(text))
    text = text.casefold()
    text = text.replace("’", "'")
    text = text.replace("–", "-")
    text = text.replace("—", "-")
    return text


def unwrap_scholar_url(url: str) -> str:
    clean = unescape(url).strip()
    if not clean:
        return ""
    parsed = urlparse(clean)
    query = parse_qs(parsed.query)
    target = query.get("url")
    if target:
        return unquote(target[0])
    return clean


def parse_email_datetime(raw: str | None) -> str:
    if not raw:
        return ""
    try:
        return parsedate_to_datetime(raw).isoformat()
    except Exception:
        return raw


def infer_alert_metadata(subject: str) -> tuple[str, str]:
    compact = normalize_whitespace(subject)
    lower = compact.casefold()

    match = re.match(r"^(?P<name>.+?)\s*-\s*(new articles|新文章)$", compact, flags=re.IGNORECASE)
    if match:
        return "new_articles", match.group("name").strip()

    if lower == "recommended articles":
        return "recommended_articles", "Recommended articles"

    if re.match(r"^\d+\s+new citations?\s+to\s+your\s+articles$", lower):
        return "citation_alert", compact

    return "other", compact


class GoogleScholarEmailHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.in_h3 = False
        self.capture: str | None = None
        self.current: dict[str, Any] | None = None
        self.entries: list[ExtractedPaperMention] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = {key: (value or "") for key, value in attrs}

        if tag == "h3":
            self.in_h3 = True
            return

        if tag == "a":
            classes = attr_map.get("class", "")
            if self.in_h3 and "gse_alrt_title" in classes.split():
                if self.current:
                    self._finalize_current()
                self.current = {
                    "scholar_url": attr_map.get("href", ""),
                    "title_parts": [],
                    "citation_parts": [],
                    "snippet_parts": [],
                }
                self.capture = "title"
            return

        if tag == "div" and self.current:
            classes = attr_map.get("class", "")
            style = attr_map.get("style", "")
            if "gse_alrt_sni" in classes.split() and not self.current["snippet_parts"]:
                self.capture = "snippet"
            elif "color:#006621" in style and not self.current["citation_parts"]:
                self.capture = "citation"
            return

        if tag == "br" and self.capture and self.current:
            self.current[f"{self.capture}_parts"].append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag == "h3":
            self.in_h3 = False
            return

        if tag == "a" and self.capture == "title":
            self.capture = None
            return

        if tag == "div" and self.capture in {"citation", "snippet"}:
            ended = self.capture
            self.capture = None
            if ended == "snippet" and self.current:
                self._finalize_current()

    def handle_data(self, data: str) -> None:
        if self.capture and self.current:
            self.current[f"{self.capture}_parts"].append(data)

    def close(self) -> None:
        super().close()
        if self.current:
            self._finalize_current()

    def _finalize_current(self) -> None:
        assert self.current is not None
        title = normalize_whitespace("".join(self.current["title_parts"]))
        citation = normalize_whitespace("".join(self.current["citation_parts"]))
        snippet = normalize_whitespace("".join(self.current["snippet_parts"]))
        scholar_url = self.current["scholar_url"].strip()

        if title and not title.casefold().startswith("see all "):
            self.entries.append(
                ExtractedPaperMention(
                    title=title,
                    citation=citation,
                    snippet=snippet,
                    scholar_url=scholar_url,
                    direct_url=unwrap_scholar_url(scholar_url),
                )
            )

        self.current = None
        self.capture = None


def _plain_mentions(text):
    """Scholar's plain-text messages list a title, paper link and optional citation/snippet."""
    entries = []
    for block in re.split(r"\n\s*\n", text.strip()):
        lines = [line.strip() for line in block.splitlines() if line.strip()]
        if not lines:
            continue
        link = next((i for i, line in enumerate(lines) if re.fullmatch(r"<?https?://\S+>?", line)), None)
        if link is None or link == 0:
            continue
        title = lines[0]
        url = lines[link].strip("<>")
        if re.search(r"unsubscribe|manage.?alerts|scholar_alerts", url, re.I):
            continue
        details = lines[1:link] + lines[link+1:]
        entries.append(ExtractedPaperMention(title, details[0] if details else "",
                                             " ".join(details[1:]), url, unwrap_scholar_url(url)))
    return entries


def parse_google_scholar_email(message_path: Path) -> ParsedScholarEmail:
    # Decode MIME headers, subject and body. Parse every paper block in the alert and
    # unwrap Scholar redirect links; keep citation, snippet and message/subscription identity.
    # Distinguish an empty alert from unreadable input so a parse failure can be retried.
    message = BytesParser(policy=policy.default).parsebytes(message_path.read_bytes())
    subject = str(message.get("Subject", ""))
    _, label = infer_alert_metadata(subject)
    parser = GoogleScholarEmailHTMLParser()
    parts = [p for p in message.walk() if p.get_content_type() == "text/html"]
    if message.defects:
        raise ValueError(f"{message_path.name}: unreadable Scholar alert")
    if parts:
        body = "\n".join(part.get_content() for part in parts)
        parser.feed(body)
        parser.close()
        entries = parser.entries
    else:
        body = "\n".join(p.get_content() for p in message.walk() if p.get_content_type() == "text/plain")
        entries = _plain_mentions(body)
    if not entries and not re.search(r"\bno (?:new |matching )?(?:articles|results|papers)\b", body, re.I):
        raise ValueError(f"{message_path.name}: unrecognized alert layout")
    return ParsedScholarEmail(subject, label, str(message.get("Message-ID") or message_path.name),
                             parse_email_datetime(message.get("Date")), entries)


def aggregate_emails(emails: list[ParsedScholarEmail]) -> list[Candidate]:
    # Merge repeated mentions by normalized title while retaining all mail origins.
    # Prefer the direct paper URL, recover DOI/arXiv and bibliographic fields when present.
    # Include every named paper, regardless of the number of messages or rows.
    grouped = {}
    for message in emails:
        source = f"{message.subscription_label} ({message.message_id})"
        for paper in message.papers:
            key = normalize_title_key(paper.title)
            row = grouped.setdefault(key, {"title": paper.title, "sources": []})
            if source not in row["sources"]:
                row["sources"].append(source)
            url = paper.direct_url or paper.scholar_url
            if url:
                row.setdefault("url", url)
                doi = re.search(r"10\.\d{4,9}/[^\s?#]+", unquote(url), re.I)
                arxiv = re.search(r"arxiv\.org/(?:abs|pdf)/([^?#]+)", url, re.I)
                if doi:
                    row.setdefault("doi", doi[0])
                if arxiv:
                    row.setdefault("arxiv_id", re.sub(r"v\d+$", "", arxiv[1].removesuffix(".pdf")))
            if paper.snippet:
                row.setdefault("abstract", paper.snippet)
            if paper.citation:
                authors, _, details = paper.citation.partition(" - ")
                if details:
                    row.setdefault("authors", [a.strip() for a in authors.split(",") if a.strip()])
                    year = re.search(r"\b(19|20)\d{2}\b", details)
                    if year:
                        row.setdefault("year", int(year[0]))
                    venue = re.split(r",?\s*\b(?:19|20)\d{2}\b| - ", details)[0].strip()
                    if venue:
                        row.setdefault("venue", venue)
            row["why"] = "Subscription: " + ", ".join(row["sources"])
    return list(grouped.values())


def extract_from_manifest(manifest_path: Path) -> CandidateBatch:
    # Resolve each listed message relative to its manifest and parse the complete set.
    # Use candidates.batch to produce one result for filing with the originating Console job.
    # If any input is missing or malformed, identify the message and leave the cursor pending.
    manifest = json.loads(manifest_path.read_bytes())
    if not isinstance(manifest.get("messages"), list):
        raise ValueError("Manifest needs a message list")
    emails = []
    for entry in manifest["messages"]:
        path = manifest_path.parent / entry["file"]
        if entry.get("sha256") and hashlib.sha256(path.read_bytes()).hexdigest() != entry["sha256"]:
            raise ValueError(f"{path.name}: staged message changed")
        emails.append(parse_google_scholar_email(path))
    return candidates.batch(list(dict.fromkeys(m.subscription_label for m in emails)), aggregate_emails(emails))


def main(argv: list[str] | None = None) -> int:
    # Read the fetch manifest and emit one batch as JSON; signal incomplete extraction.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        print(json.dumps(extract_from_manifest(args.manifest), ensure_ascii=False))
    except (OSError, KeyError, ValueError, TypeError) as exc:
        parser.exit(1, f"{exc}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
