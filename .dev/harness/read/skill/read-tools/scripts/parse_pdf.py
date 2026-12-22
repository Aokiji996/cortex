"""Parse a PDF into page-addressable JSON."""

from __future__ import annotations
import tempfile

import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from . import utf8
except ImportError:
    import utf8

import fitz


SCHEMA_VERSION = 1
PARSER_NAME = "pymupdf"
PARSER_VERSION = "1.1.0"
MAX_PROMPT_CHARS = 50_000

SECTION_RE = re.compile(
    r"^(?:(?:\d+(?:\.\d+)*)\s+)?(?:[A-Z][A-Z0-9 &:/-]{3,}|[A-Z][^.!?]{2,80})$"
)


def sha256_file(path: Path) -> str:
    # Hash the PDF bytes in chunks and prefix the hex digest with sha256:.
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return f"sha256:{digest.hexdigest()}"


def extract_links(text: str) -> tuple[list[str], list[str]]:
    # Deduplicate URLs in reading order and separate GitHub from other code hosts.
    urls = [url.rstrip(".,;)") for url in re.findall(r"https?://[^\s<>()]+", text)]
    unique = list(dict.fromkeys(urls))
    github = [url for url in unique if "github.com/" in url.casefold()]
    code = [
        url
        for url in unique
        if url not in github
        and any(host in url.casefold() for host in ("gitlab.com/", "codeberg.org/", "paperswithcode.com/"))
    ]
    return github, code


def extract_abstract(text: str) -> str:
    # Extract the text between the Abstract and Introduction headings.
    match = re.search(
        r"(?is)(?:^|\n)\s*abstract\s*\n?(.{80,8000}?)(?=\n\s*(?:1\.?\s+)?introduction\b)",
        text,
    )
    return re.sub(r"\s+", " ", match.group(1)).strip() if match else ""


def title_from_document(doc: fitz.Document, first_page_text: str) -> str:
    # Prefer the metadata title, then the first plausible first-page title line.
    metadata_title = (doc.metadata or {}).get("title", "").strip()
    if metadata_title and metadata_title.casefold() not in {"untitled", "none"}:
        return metadata_title
    for line in first_page_text.splitlines():
        candidate = re.sub(r"\s+", " ", line).strip()
        if 8 <= len(candidate) <= 300 and not candidate.casefold().startswith("arxiv:"):
            return candidate
    return ""


def section_candidates(pages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # Identify headings and levels, then span each section to the next heading or EOF.
    sections: list[dict[str, Any]] = []
    for page in pages:
        page_start = page["start_char"]
        offset = 0
        for line in page["text"].splitlines(keepends=True):
            title = re.sub(r"\s+", " ", line).strip()
            if 3 <= len(title) <= 100 and SECTION_RE.match(title):
                numbered = re.match(r"^(\d+(?:\.\d+)*)\s+", title)
                level = numbered.group(1).count(".") + 1 if numbered else 1
                sections.append(
                    {
                        "title": title,
                        "level": level,
                        "page": page["page"],
                        "start_char": page_start + offset,
                    }
                )
            offset += len(line)

    for index, section in enumerate(sections):
        section["end_char"] = (
            sections[index + 1]["start_char"] if index + 1 < len(sections) else pages[-1]["end_char"]
        )
    return sections


def parse_pdf(pdf_path: Path) -> dict[str, Any]:
    # Extract sorted text with PyMuPDF and record page numbers and offsets into full_text.
    # Assemble title, authors, abstract, sections, links and the shortened prompt text.
    # Include parser identity, schema version and PDF fingerprint in the artifact.
    pdf_hash = sha256_file(pdf_path)
    with fitz.open(pdf_path) as doc:
        pages: list[dict[str, Any]] = []
        full_parts: list[str] = []
        cursor = 0

        for page_index, page in enumerate(doc):
            page_number = page_index + 1
            text = page.get_text("text", sort=True).strip()
            separator = "" if page_index == 0 else "\n\n"
            prefix = f"{separator}--- Page {page_number} ---\n\n"
            part = prefix + text
            start = cursor + len(prefix)
            full_parts.append(part)
            cursor += len(part)
            pages.append(
                {
                    "page": page_number,
                    "text": text,
                    "start_char": start,
                    "end_char": cursor,
                }
            )

        full_text = "".join(full_parts)
        github_links, code_links = extract_links(full_text)
        metadata = doc.metadata or {}
        first_page_text = pages[0]["text"] if pages else ""
        output = {
            "schema_version": SCHEMA_VERSION,
            "title": title_from_document(doc, first_page_text),
            "authors": [name.strip() for name in metadata.get("author", "").split(";") if name.strip()],
            "abstract": extract_abstract(full_text),
            "content": full_text[:MAX_PROMPT_CHARS]
            + ("... [content truncated]" if len(full_text) > MAX_PROMPT_CHARS else ""),
            "full_text": full_text,
            "pages": pages,
            "sections": section_candidates(pages) if pages else [],
            "tables": [],
            "equations": [],
            "githubLinks": github_links,
            "codeLinks": code_links,
            "pageCount": len(doc),
            "parser_used": PARSER_NAME,
            "_cache_meta": {
                "schema_version": SCHEMA_VERSION,
                "parser": PARSER_NAME,
                "parser_version": PARSER_VERSION,
                "parsed_at": datetime.now(timezone.utc).isoformat(),
                "pdf_path": str(pdf_path),
                "pdf_hash": pdf_hash,
            },
        }
    return output


def load_valid_cache(cache_path: Path, pdf_hash: str) -> dict[str, Any] | None:
    # Read the cache if present and valid JSON. Compare schema, parser version and PDF hash.
    if not cache_path.exists():
        return None
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("_cache_meta"), dict):
        return None
    meta = data["_cache_meta"]
    if (
        data.get("schema_version") == SCHEMA_VERSION
        and meta.get("parser") == PARSER_NAME
        and meta.get("parser_version") == PARSER_VERSION
        and meta.get("pdf_hash") == pdf_hash
    ):
        return data
    return None


def atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    # Write complete JSON beside the destination, preserve its mode and replace it atomically.
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
    try:
        temp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        if path.exists():
            temp.chmod(path.stat().st_mode & 0o7777)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def main() -> int:
    # Accept PDF, optional --cache, --force and --quiet. Validate the input.
    # Reuse a matching named cache unless forced. Parse on a miss and cache only if named.
    # Print JSON unless quiet output was requested with a cache.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--quiet", action="store_true", help="Do not print JSON when writing a cache")
    args = parser.parse_args()

    pdf_path = args.pdf.resolve()
    if not pdf_path.is_file():
        parser.error(f"PDF not found: {pdf_path}")

    pdf_hash = sha256_file(pdf_path)
    data = None if args.force or not args.cache else load_valid_cache(args.cache.resolve(), pdf_hash)
    if data is None:
        data = parse_pdf(pdf_path)
        if args.cache:
            atomic_write_json(args.cache.resolve(), data)

    if not (args.quiet and args.cache):
        print(json.dumps(data, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
