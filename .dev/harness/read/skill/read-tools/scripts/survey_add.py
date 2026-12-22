"""Add the works a paper's survey used to master's Zotero, in the collection 00-waitlist.

A row names one work the survey opened and the read uses: its `title`, `authors`, `year` and
`venue`, where it is (`doi`, `arxiv_id` or `url`), an open PDF of it (`pdf_url`, or `pdf_path`
for a file on this machine; an arXiv number names its own), and `used_as`: `baseline`, `source`
or `competitor`. A work Zotero holds already, in any collection, is left as it is, and a work
with no PDF is not added. Without `--add` nothing is written to Zotero: the dry run prints what
is there already, what would be added and what would not.

It reads and writes through the Zotero app on this machine (`zotero_local`): an added PDF lies
in Zotero's own storage folder, like the PDFs master adds in the app.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import tempfile
import unicodedata
import uuid
from pathlib import Path
from typing import TYPE_CHECKING, NamedTuple

if __package__:
    from . import import_candidates as importer, locks, paths, zotero_local
else:
    import import_candidates as importer
    import locks
    import paths
    import zotero_local

if TYPE_CHECKING:
    from pyzotero.zotero import Zotero

# The one collection a survey's works go into: they wait there for master to class or read them.
COLLECTION = "00-waitlist"
# What the read uses a work as: a baseline, a step of an innovation's chain, a competing work.
USES = ("baseline", "source", "competitor")
# Two surveys on this machine never check and write at the same time: the one that adds holds
# this file's lock from its last look at Zotero to its last write.
LOCK = paths.PARSE_CACHE.parent / "survey_add.lock"
NO_PDF = "no PDF found"
NO_ITEMS = {"attachment", "note", "annotation"}
KEY_LETTERS = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ"


class Marks(NamedTuple):
    """What tells one work from another: its identifiers, and its title with who wrote it and when."""

    doi: str
    arxiv: str
    title: str
    author: str
    year: int | None


def _plain(text: str) -> str:
    # A title or a name without case, accents, punctuation and LaTeX marks.
    text = unicodedata.normalize("NFKD", str(text or ""))
    text = re.sub(r"\\[A-Za-z]+", " ", "".join(ch for ch in text if not unicodedata.combining(ch)))
    return " ".join(re.findall(r"[^\W_]+", text.casefold()))


def _year(value) -> int | None:
    found = re.search(r"\b(1[5-9]\d\d|20\d\d)\b", str(value or ""))
    return int(found[1]) if found else None


def marks(work: dict) -> Marks:
    # The marks of a row, or of a Zotero item's data. An arXiv number is taken without its
    # version, also out of an arXiv DOI or address; the first author by the family name.
    arxiv, doi = importer._identifiers(work)
    creators = work.get("creators") or []
    if creators:
        first = creators[0].get("lastName") or (creators[0].get("name") or "").split(" ")[-1]
    else:
        first = next((importer.split_author(a)["lastName"] for a in work.get("authors") or [] if a.strip()), "")
    return Marks(doi, arxiv, _plain(work.get("title")), _plain(first), _year(work.get("year") or work.get("date")))


def same(a: Marks, b: Marks) -> str | None:
    # Says by what two works are one, or None: the DOI; the arXiv number, so every version of a
    # preprint is one work; else the title with the first author, whatever the year, so a
    # preprint and its published paper are one work. Where one side names no author the year
    # decides, a year apart at most; where it names no year either, the title alone.
    if a.doi and a.doi == b.doi:
        return "doi"
    if a.arxiv and a.arxiv == b.arxiv:
        return "arxiv"
    if not a.title or a.title != b.title:
        return None
    if a.author and b.author:
        return "title" if a.author == b.author else None
    if a.year and b.year:
        return "title" if abs(a.year - b.year) <= 1 else None
    return "title"


def held(zot: Zotero, since: int | None = None) -> list[tuple[str, Marks]]:
    # Every paper of the library, whatever its collection, as its key and marks; with since,
    # only what came or changed after that version of the library.
    items = zot.everything(zot.top(since=since) if since is not None else zot.top())
    return [(item["key"], marks(item["data"])) for item in items
            if item["data"].get("itemType") not in NO_ITEMS]


def find(work: Marks, library: list[tuple[str, Marks]]) -> tuple[str, str] | None:
    return next(((key, by) for key, other in library if (by := same(work, other))), None)


def real_pdf(path: Path | None) -> bool:
    # A file that is a PDF with at least one page: no page of a site saved under a PDF's name,
    # no empty or cut file.
    if path is None:
        return False
    try:
        with path.open("rb") as stream:
            if stream.read(5) != b"%PDF-":
                return False
        import fitz

        with fitz.open(path) as doc:
            return doc.page_count > 0
    except Exception:
        return False


def get_pdf(row: dict, folder: Path, stem: str) -> tuple[Path, str] | None:
    # The work's PDF and where it comes from: the file the row names, the address it names,
    # then arXiv's own. The first that is a real PDF is taken; None when none is.
    if row.get("pdf_path"):
        path = Path(row["pdf_path"]).expanduser()
        if real_pdf(path):
            return path, str(path)
    arxiv = marks(row).arxiv
    for url in dict.fromkeys((row.get("pdf_url"), f"https://arxiv.org/pdf/{arxiv}" if arxiv else None)):
        if not url:
            continue
        try:
            path = importer.download_pdf(url, folder, stem)
        except (OSError, ValueError):
            path = None
        if real_pdf(path):
            return path, url
    return None


def _link(row: dict) -> str:
    arxiv, doi = importer._identifiers(row)
    return (f"https://doi.org/{doi}" if doi else f"https://arxiv.org/abs/{arxiv}" if arxiv else row.get("url") or "")


def file_name(work: dict) -> str:
    # The name Zotero's app gives a PDF it stores: "Author - Year - Title.pdf", the author "A",
    # "A and B" or "A et al.", the title cut at 100 characters, and no character a file's name
    # cannot hold.
    last = [importer.split_author(a)["lastName"] for a in work.get("authors") or [] if a.strip()]
    who = (" and ".join(last) if len(last) <= 2 else f"{last[0]} et al.")
    title = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "", " ".join(str(work.get("title") or "").split()))[:100].strip()
    return " - ".join(part for part in (who, str(_year(work.get("year")) or ""), title) if part) + ".pdf"


def _md5(path: Path) -> str:
    return hashlib.md5(path.read_bytes()).hexdigest()


def _attached(zot: Zotero, key: str, pdf: Path) -> str | None:
    # The key of the item's PDF attachment as Zotero now holds it, when it is this very file,
    # stored in Zotero's own storage folder: the attachment says so, and the file there is it.
    md5 = _md5(pdf)
    for child in zot.everything(zot.children(key)):
        data = child["data"]
        if (data.get("itemType") == "attachment" and data.get("linkMode") == "imported_file"
                and data.get("contentType") == "application/pdf" and data.get("md5") == md5):
            stored = zotero_local.stored_file(zot, child["key"])
            if stored and _md5(stored) == md5:
                return child["key"]
    return None


def _write(zot: Zotero, row: dict, collection: str, pdf: Path) -> tuple[str, str]:
    # Make the item, give it its PDF, and look at it again. An item that did not get its PDF is
    # removed again: no item of a survey stands without one. Each refusal is said in Zotero's
    # words.
    key = "".join(KEY_LETTERS[b % len(KEY_LETTERS)] for b in uuid.uuid4().bytes[:8])
    try:
        result = zot.create_items([{**importer.item_for(row, collection), "key": key, "version": 0}])
    except Exception as exc:
        raise ValueError(f"Zotero refused the item: {zotero_local.said(exc)}") from exc
    if result.get("failed") or not (result.get("successful") or result.get("success") or result.get("unchanged")):
        raise ValueError(zotero_local.refused("Zotero refused the item", result.get("failed") or {}))
    try:
        response = zot.attachment_simple([str(pdf)], parentid=key)
        if response.get("failure"):
            raise ValueError(zotero_local.refused("Zotero refused the PDF", response["failure"]))
        attachment = _attached(zot, key, pdf)
        if not attachment:
            raise ValueError("Zotero does not hold the PDF in its storage folder under the new item")
        return key, attachment
    except Exception as exc:
        why = zotero_local.said(exc)
        try:
            zot.delete_item(zot.item(key))
        except Exception as left:
            raise ValueError(f"{why}; the new item {key} has no PDF and could not be removed "
                             f"({zotero_local.said(left)}): remove it by hand") from exc
        raise ValueError(f"{why}; the new item was removed again") from exc


def survey_add(zot: Zotero, works: list, add: bool, downloads: Path) -> dict:
    # Sort every row into one of three lists. `in_zotero`: the library holds the work, in
    # whatever collection; it is never added, moved or changed. `would_add` (the dry run) or
    # `added`: it is not there and its PDF was got; with add, the item is made in the one
    # collection with that PDF, after one more look at what came into the library meanwhile.
    # `not_added`: a row that names no use or repeats another, a work with no PDF, a write
    # that failed.
    collection = importer._collection(zot, COLLECTION)
    version = zot.last_modified_version()
    library = held(zot)
    here, ready, missing, seen = [], [], [], []
    for number, work in enumerate(works, 1):
        if not isinstance(work, dict):
            raise ValueError(f"Row {number} is no object")
        entry = {"work": number, "title": work.get("title"), "used_as": work.get("used_as")}
        mine = marks(work)
        twin = next((n for n, other in seen if same(mine, other)), None)
        if work.get("used_as") not in USES:
            missing.append({**entry, "why": "used_as names no use in the read: " + ", ".join(USES)})
        elif not mine.title or not (mine.doi or mine.arxiv or work.get("url")):
            missing.append({**entry, "why": "no title, or nothing that says where the work is"})
        elif twin is not None:
            missing.append({**entry, "why": f"the same work as row {twin}"})
        else:
            seen.append((number, mine))
            found = find(mine, library)
            stem = "-".join(filter(None, (mine.author, str(mine.year or ""), *mine.title.split(" ")[:8])))
            pdf = None if found else get_pdf(work, downloads, stem or f"work-{number}")
            if found:
                here.append({**entry, "item_key": found[0], "matched_by": found[1]})
            elif pdf is None:
                missing.append({**entry, "authors": work.get("authors") or [], "year": work.get("year"),
                                "link": _link(work), "why": NO_PDF})
            else:
                ready.append((entry, work, mine, pdf))
    if not add:
        return {"in_zotero": here, "would_add": [{**entry, "pdf_from": pdf[1]} for entry, _, _, pdf in ready],
                "not_added": missing}
    added = []
    LOCK.parent.mkdir(parents=True, exist_ok=True)
    with LOCK.open("wb") as lock:
        locks.take(lock)
        for entry, work, mine, pdf in ready:
            try:
                found = find(mine, held(zot, since=version))
                if found:
                    here.append({**entry, "item_key": found[0], "matched_by": found[1]})
                    continue
                named = downloads / f"zotero-{entry['work']}" / file_name(work)
                named.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(pdf[0], named)
                key, attachment = _write(zot, work, collection, named)
                added.append({**entry, "item_key": key, "pdf": attachment, "pdf_from": pdf[1]})
            except Exception as exc:
                missing.append({**entry, "authors": work.get("authors") or [], "year": work.get("year"),
                                "link": _link(work), "why": str(exc), "failed": True})
    by_row = lambda entry: entry["work"]
    return {"in_zotero": sorted(here, key=by_row), "added": added, "not_added": sorted(missing, key=by_row)}


def main(argv: list[str] | None = None) -> int:
    # Print one line of JSON: first `write`, "allowed" or what master must do before anything
    # can be added; then the collection, whether this was the dry run, and the three lists.
    # Exit 1 when a write failed, or nothing could be done. With --add and no right to write, it
    # stops before it fetches anything.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("works", type=Path, help="the survey's works as JSON: a list of rows")
    parser.add_argument("--add", action="store_true", help="write to Zotero; without it, the dry run")
    args = parser.parse_args(argv)
    try:
        works = json.loads(args.works.read_bytes())
        if not isinstance(works, list):
            raise ValueError("Expected a list of rows")
        zot, cannot = zotero_local.connect()
        if args.add and cannot:
            raise ValueError(cannot)
        with tempfile.TemporaryDirectory() as folder:
            lists = survey_add(zot, works, args.add, Path(folder))
    except (ValueError, KeyError, OSError) as exc:
        parser.exit(1, f"{exc}\n")
    except Exception as exc:  # Zotero's own refusals and the network's: said in one line.
        parser.exit(1, f"{zotero_local.said(exc)}\n")
    print(json.dumps({"write": cannot or "allowed", "collection": COLLECTION, "dry_run": not args.add, **lists},
                     ensure_ascii=False))
    return int(any(entry.get("failed") for entry in lists["not_added"]))


if __name__ == "__main__":
    raise SystemExit(main())
