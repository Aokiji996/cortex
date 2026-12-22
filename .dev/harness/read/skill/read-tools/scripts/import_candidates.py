"""Preview and import selected candidates into master's named Zotero collection.

A row names its PDF by an address (`pdf_url`, or its arXiv identifier) or, for a source master
gave as a file, by its path on this machine (`pdf_path`). Zotero is read and written through the
Zotero app on this machine (`zotero_local`), so a PDF lies in Zotero's own storage folder.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import tempfile
import time
import uuid
from urllib.parse import unquote
from urllib.request import Request, urlopen

if __package__:
    from . import utf8, zotero_local
else:
    import utf8
    import zotero_local

from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pyzotero.zotero import Zotero


def split_author(name: str) -> dict:
    parts = re.sub(r"\s+", " ", name).strip().split(" ")
    if len(parts) == 1:
        return {"creatorType": "author", "lastName": parts[0]}
    return {
        "creatorType": "author",
        "firstName": " ".join(parts[:-1]),
        "lastName": parts[-1],
    }


def _identifiers(candidate):
    doi = candidate.get("key_doi") or candidate.get("doi") or candidate.get("DOI") or ""
    doi = re.sub(r"^(?:doi:\s*|https?://(?:dx\.)?doi\.org/)", "", unquote(doi.strip()), flags=re.I).casefold()
    value = " ".join(str(candidate.get(k) or "") for k in
                     ("key_arxiv", "arxiv_id", "archiveID", "extra", "url", "DOI", "doi"))
    match = re.search(r"(?:^|\barxiv[:./]\s*|arxiv\.org/(?:abs|pdf)/|\s)((?:[a-z.-]+/\d{7}|\d{4}\.\d{4,5}))(?:v\d+)?\b", value, re.I)
    return (match[1].casefold() if match else "", doi)


def _title(value):
    return " ".join(re.findall(r"\w+", value.casefold(), re.UNICODE))


def _collection(zot, name):
    matches = [item["key"] for item in zot.everything(zot.collections())
               if item["key"] == name or item["data"]["name"] == name]
    if len(matches) != 1:
        raise ValueError(f"Missing or ambiguous Zotero collection: {name}")
    return matches[0]


def _fingerprint(row):
    return hashlib.sha256(json.dumps(row, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _existing_pdf(zot, key):
    for child in zot.everything(zot.children(key)):
        data = child["data"]
        if data.get("itemType") == "attachment" and data.get("contentType") == "application/pdf" and data.get("md5"):
            return child["key"]
    return None


def _pdf_url(row):
    arxiv, _ = _identifiers(row)
    return row.get("pdf_url") or (f"https://arxiv.org/pdf/{arxiv}" if arxiv else None)


def _pdf_file(row):
    # A PDF that lies on this machine, named by the row's pdf_path: read where it lies, never
    # copied. None where the row names none, or the file is not there or is no PDF.
    value = row.get("pdf_path")
    if not value:
        return None
    path = Path(value).expanduser()
    try:
        with path.open("rb") as stream:
            return path if stream.read(5) == b"%PDF-" else None
    except OSError:
        return None


def find_existing(zot: Zotero, candidate: dict) -> str | None:
    # Match the selected candidate row against Zotero by normalized DOI, arXiv ID and title.
    # Return its item key so a held or previously imported candidate is not recreated.
    arxiv, doi = _identifiers(candidate)
    title = _title(candidate.get("title", ""))
    for query in dict.fromkeys((doi, arxiv, candidate.get("title"))):
        if not query:
            continue
        for item in zot.everything(zot.items(q=query, qmode="everything")):
            data = item["data"]
            if data.get("itemType") in {"attachment", "note", "annotation"}:
                continue
            item_arxiv, item_doi = _identifiers(data)
            if (doi and doi == item_doi) or (arxiv and arxiv == item_arxiv) or (title and title == _title(data.get("title", ""))):
                return item["key"]
    return None


def item_for(candidate: dict, collection: str) -> dict:
    # Build the bibliographic item from the stored row: title, creators, venue, year,
    # identifiers, abstract and URL. Include the resolved target collection key.
    arxiv, doi = _identifiers(candidate)
    creators = [split_author(a) for a in candidate.get("authors") or [] if a.strip()]
    base = {
        "title": candidate.get("title") or "",
        "creators": creators,
        "abstractNote": candidate.get("abstract") or "",
        "date": str(candidate.get("year") or ""),
        "url": candidate.get("url") or "",
        "tags": [{"tag": 'read-space-imported'}],
        "collections": [collection],
        "relations": {},
        "extra": "",
    }
    if arxiv:
        return {
            **base,
            "itemType": "preprint",
            "repository": "arXiv",
            "archiveID": f"arXiv:{arxiv}",
            "DOI": doi or f"10.48550/arXiv.{arxiv}",
            "url": candidate.get("url") or f"https://arxiv.org/abs/{arxiv}",
            "extra": f"arXiv: {arxiv}",
        }
    if doi:
        return {
            **base,
            "itemType": "journalArticle",
            "DOI": doi,
            "publicationTitle": candidate.get("venue") or "",
        }
    if candidate.get("pdf_path"):
        return {**base, "itemType": "document"}
    return {**base, "itemType": "webpage", "websiteTitle": candidate.get("venue") or ""}


def preview(zot: Zotero, rows: list[dict], collection: str) -> list[dict]:
    # Resolve master's collection unambiguously. For each selected candidate, check
    # identifiers and current Zotero matches; show create/existing/skip, reason and PDF URL.
    # Bind the plan to the selected candidate IDs, metadata and collection. Write no items.
    key = _collection(zot, collection)
    plan = []
    seen = set()
    for row in rows:
        identity = row["id"]
        if identity in seen:
            raise ValueError(f"Repeated selected candidate: {identity}")
        seen.add(identity)
        entry = {"candidate": identity, "title": row.get("title"), "collection": key, "metadata": _fingerprint(row)}
        existing = find_existing(zot, row)
        if existing:
            entry.update(status="exists", item_key=existing)
        elif not row.get("title") or not (any(_identifiers(row)) or row.get("url") or row.get("pdf_url")
                                          or row.get("pdf_path")):
            entry.update(status="skip", why="Missing title or identifier/URL")
        elif row.get("pdf_path") and not _pdf_file(row):
            entry.update(status="skip", why="pdf_path names no PDF file")
        else:
            # Zotero accepts a client-generated key. Reuse it if the create response is lost.
            alphabet = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ"
            token = uuid.uuid4().bytes
            item_key = "".join(alphabet[b % len(alphabet)] for b in token[:8])
            entry.update(status="create", item_key=item_key, item=item_for(row, key), pdf_url=_pdf_url(row))
            if row.get("pdf_path"):
                entry["pdf_path"] = str(_pdf_file(row))
        plan.append(entry)
    return plan


def download_pdf(url: str, folder: Path, stem: str) -> Path | None:
    # Stream the PDF into temporary storage. Verify the PDF signature before upload.
    if not url or not url.startswith(("http://", "https://")):
        return None
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (re.sub(r"[^A-Za-z0-9._-]", "_", stem) + ".pdf")
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as handle:
        temp = Path(handle.name)
        try:
            with urlopen(Request(url, headers={"User-Agent": "read-space"}), timeout=60) as response:
                size = 0
                while chunk := response.read(65536):
                    size += len(chunk)
                    if size > 200 * 1024 * 1024:
                        return None
                    handle.write(chunk)
            handle.close()
            with temp.open("rb") as stream:
                if stream.read(5) != b"%PDF-":
                    return None
            os.replace(temp, target)
            return target
        finally:
            handle.close()  # Windows removes no open file
            temp.unlink(missing_ok=True)


def apply(zot: Zotero, rows: list[dict], plan: list[dict], collection: str,
          downloads: Path, sleep_s: float) -> list[dict]:
    # Require the reviewed plan and authorized selection. Recheck the target and duplicate
    # keys before creating each item. Upload the verified PDF under its parent in Zotero.
    # Record parent and attachment keys separately. On partial failure report the missing
    # step and resume against that parent; recheck existing attachments before retrying.
    # Return per-row outcomes so the Console can distinguish held, imported and incomplete.
    key = _collection(zot, collection)
    by_id = {p["candidate"]: p for p in plan}
    selected = [row["id"] for row in rows]
    if len(by_id) != len(plan) or len(set(selected)) != len(selected):
        raise ValueError("Duplicate IDs in preview or selection")
    for row in rows:
        entry = by_id.get(row["id"])
        if not entry or entry["collection"] != key or entry["metadata"] != _fingerprint(row):
            raise ValueError("Selection or collection differs from preview")
        if entry["status"] == "create" and (entry["item"] != item_for(row, key) or entry["pdf_url"] != _pdf_url(row)):
            raise ValueError("Import metadata differs from preview")
    results = []
    for row in rows:
        plan_row = by_id[row["id"]]
        outcome = {"candidate": row["id"], "status": plan_row["status"]}
        results.append(outcome)
        if plan_row["status"] == "skip":
            outcome["why"] = plan_row["why"]
            continue
        try:
            existing = find_existing(zot, row)
            planned_key = plan_row["item_key"]
            if plan_row["status"] == "exists" or (existing and existing != planned_key):
                if not existing:
                    raise ValueError("Previously held item disappeared; preview again")
                outcome.update(status="exists", item_key=existing)
                continue
            if plan_row["status"] != "create":
                raise ValueError("Unknown preview action")
            if not existing:
                result = zot.create_items([{**plan_row["item"], "key": planned_key, "version": 0}])
                if result.get("failed") or not (result.get("successful") or result.get("success") or result.get("unchanged")):
                    raise ValueError(zotero_local.refused("Zotero refused the planned item", result.get("failed") or {}))
            outcome.update(status="incomplete", item_key=planned_key)
            attachment = _existing_pdf(zot, planned_key)
            if not attachment:
                pdf = (_pdf_file(row) if row.get("pdf_path")
                       else download_pdf(plan_row["pdf_url"], downloads, planned_key))
                if not pdf:
                    raise ValueError("PDF missing or invalid")
                response = zot.attachment_simple([str(pdf)], parentid=planned_key)
                if response.get("failure"):
                    raise ValueError(zotero_local.refused("Zotero attachment upload failed", response["failure"]))
                saved = response.get("success") or response.get("unchanged") or []
                attachment = (saved[0].get("key") if saved else None) or _existing_pdf(zot, planned_key)
                if not attachment:
                    raise ValueError("Zotero did not confirm a PDF attachment")
            outcome.update(status="imported", pdf=attachment)
        except Exception as exc:
            outcome.update(status="incomplete", error=zotero_local.said(exc))
        if sleep_s > 0:
            time.sleep(sleep_s)
    return results


def main(argv: list[str] | None = None) -> int:
    # Obtain the client of the Zotero app via zotero_local.connect(). Default to preview, which
    # answers first `write`: "allowed", or what master must do before anything can be written.
    # Apply only the selected rows of the confirmed plan; emit item keys and PDF outcomes. With
    # no right to write, apply stops before it fetches or writes anything.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidates", type=Path, required=True, help="selected candidate rows as JSON")
    parser.add_argument("--collection", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--preview", action="store_true")
    mode.add_argument("--apply", action="store_true")
    parser.add_argument("--plan", type=Path, help="preview JSON required to apply")
    args = parser.parse_args(argv)
    try:
        rows = json.loads(args.candidates.read_bytes())
        if isinstance(rows, dict):
            rows = rows["candidates"]
        if args.apply and not args.plan:
            parser.error("--apply requires --plan")
        zot, cannot = zotero_local.connect()
        if args.apply:
            if cannot:
                raise ValueError(cannot)
            with tempfile.TemporaryDirectory() as folder:
                items = apply(zot, rows, json.loads(args.plan.read_bytes())["items"], args.collection, Path(folder), 0)
        else:
            items = preview(zot, rows, args.collection)
    except (ValueError, KeyError, OSError) as exc:
        parser.exit(1, f"{exc}\n")
    except Exception as exc:  # Zotero's own refusals: said in one line, in its words.
        parser.exit(1, f"{zotero_local.said(exc)}\n")
    print(json.dumps({"write": cannot or "allowed", "items": items}, ensure_ascii=False))
    return int(any(item["status"] == "incomplete" for item in items))


if __name__ == "__main__":
    raise SystemExit(main())
