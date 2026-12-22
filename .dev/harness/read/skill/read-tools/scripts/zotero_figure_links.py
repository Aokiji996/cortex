"""Match figures in a paper note to their source pages in Zotero."""

from __future__ import annotations

if __package__:
    from . import paths
else:
    import paths

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any


IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"}
DEFAULT_TAG = "ai-figure-link"
EMBED_RE = re.compile(r"!\[\[([^|\]\n]+)(?:\|([^\]\n]+))?\]\]")
CONTENTS_RE = re.compile(
    r"(%% begin contents %%)([\s\S]*?)(%% end contents %%)",
    re.IGNORECASE,
)
OPEN_PDF_RE = re.compile(
    r"zotero://open-pdf/((?:library|groups/\d+)/items/([A-Za-z0-9]+))(?:\?[^)\s]*)?",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class AttachmentRef:
    library_path: str
    attachment_key: str
    library_type: str
    library_id: str | None


@dataclass(frozen=True)
class ImageTarget:
    name: str
    path: Path
    embed_text: str | None = None
    width: str | None = None


@dataclass(frozen=True)
class PdfImageMatch:
    page: int
    page_index: int
    rect_mupdf: list[float]
    rect_pdf: list[float]


@dataclass(frozen=True)
class FigureLink:
    name: str
    source_image: str
    page: int | None
    annotation_key: str | None
    url: str
    markdown: str
    rect_pdf: list[float] | None
    replaced_embed: str | None = None
    warning: str | None = None


def load_credentials() -> tuple[str | None, str | None]:
    def optional(name):
        try:
            return paths.setting(name)
        except (FileNotFoundError, KeyError):
            return None
    return optional("ZOTERO_API_KEY"), optional("ZOTERO_LIBRARY_ID")


def get_zotero_client(library_type: str, library_id: str, api_key: str):
    try:
        from pyzotero import zotero
    except ImportError as exc:
        raise SystemExit("pyzotero is required for --write. Install it in this environment.") from exc

    return zotero.Zotero(library_id, library_type, api_key)




def parse_attachment_ref(note_text: str, fallback_key: str | None = None) -> AttachmentRef:
    # Read a user or group open-pdf link from the note, or use the explicit attachment key.
    match = OPEN_PDF_RE.search(note_text)
    if match:
        library_path = match.group(1)
        attachment_key = match.group(2)
        if library_path.startswith("groups/"):
            return AttachmentRef(
                library_path=library_path,
                attachment_key=attachment_key,
                library_type="group",
                library_id=library_path.split("/")[1],
            )
        return AttachmentRef(
            library_path=library_path,
            attachment_key=attachment_key,
            library_type="user",
            library_id=None,
        )

    if fallback_key:
        return AttachmentRef(
            library_path=f"library/items/{fallback_key}",
            attachment_key=fallback_key,
            library_type="user",
            library_id=None,
        )

    raise SystemExit(
        "Could not find zotero://open-pdf/... in the note. "
        "Pass --attachment-key if the note lacks the plugin PDF link."
    )


def local_zotero_item(attachment: AttachmentRef, user_id: str | None) -> dict[str, Any]:
    if attachment.library_type == "group":
        path = f"groups/{attachment.library_id}/items/{attachment.attachment_key}"
    else:
        if not user_id:
            raise SystemExit("ZOTERO_LIBRARY_ID is required to resolve the local attachment path.")
        path = f"users/{user_id}/items/{attachment.attachment_key}"

    url = f"http://127.0.0.1:23119/api/{path}"
    req = urllib.request.Request(url, headers={"Zotero-API-Version": "3"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def resolve_pdf_path(attachment: AttachmentRef, user_id: str | None) -> Path:
    # Read the local Zotero attachment's enclosure and decode its file URL.
    # Resolve stored attachments against the configured Zotero data directory.
    item = local_zotero_item(attachment, user_id)
    href = item.get("links", {}).get("enclosure", {}).get("href", "")
    if href.startswith("file://"):
        path = Path(urllib.request.url2pathname(urllib.parse.urlparse(href).path))
        if path.is_file():
            return path
    filename = item.get("data", {}).get("filename")
    if filename and Path(filename).name == filename:
        path = paths.ZOTERO_DATA / "storage" / attachment.attachment_key / filename
        if path.is_file():
            return path
    raise SystemExit("Could not locate the attachment. Pass --pdf explicitly.")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def normalize_rect(values: list[float]) -> list[float]:
    x0, y0, x1, y1 = values
    left, right = sorted((x0, x1))
    bottom, top = sorted((y0, y1))
    return [round(left, 3), round(bottom, 3), round(right, 3), round(top, 3)]


def build_pdf_image_index(pdf_path: Path) -> dict[str, list[PdfImageMatch]]:
    # Hash the original images and retain each page occurrence and its MuPDF and PDF rectangles.
    try:
        import fitz
    except ImportError as exc:
        raise SystemExit("PyMuPDF is required. Install pymupdf first.") from exc

    doc = fitz.open(pdf_path)
    index: dict[str, list[PdfImageMatch]] = {}

    try:
        for page_index, page in enumerate(doc):
            inverse = ~page.transformation_matrix
            for image in page.get_images(full=True):
                xref = image[0]
                base = doc.extract_image(xref)
                if not base or "image" not in base:
                    continue
                digest = hashlib.sha256(base["image"]).hexdigest()
                rects = page.get_image_rects(xref)
                for rect in rects:
                    pdf_rect = rect * inverse
                    match = PdfImageMatch(
                        page=page_index + 1,
                        page_index=page_index,
                        rect_mupdf=normalize_rect([rect.x0, rect.y0, rect.x1, rect.y1]),
                        rect_pdf=normalize_rect([pdf_rect.x0, pdf_rect.y0, pdf_rect.x1, pdf_rect.y1]),
                    )
                    index.setdefault(digest, []).append(match)
    finally:
        doc.close()

    return index


def extract_note_embeds(
    note_text: str,
    vault_root: Path,
    contents_only: bool = True,
) -> list[ImageTarget]:
    # Read image embeds and widths inside the Contents markers by default.
    # Resolve the targets in the configured vault.
    search_text = note_text
    if contents_only:
        match = CONTENTS_RE.search(note_text)
        if not match:
            return []
        search_text = match.group(2)

    targets: list[ImageTarget] = []
    for match in EMBED_RE.finditer(search_text):
        raw_path = match.group(1).strip()
        width = match.group(2).strip() if match.group(2) else None
        if raw_path.startswith(("http://", "https://", "zotero://")):
            continue
        path = (vault_root / raw_path).resolve()
        if path.suffix.lower() not in IMAGE_EXTS:
            continue
        targets.append(
            ImageTarget(
                name=path.stem,
                path=path,
                embed_text=match.group(0),
                width=width,
            )
        )
    return targets


def discover_semantic_images(images_dir: Path) -> list[ImageTarget]:
    # List the semantically named image files in the requested directory.
    if not images_dir.exists():
        return []

    targets: list[ImageTarget] = []
    for path in sorted(images_dir.iterdir()):
        if not path.is_file() or path.suffix.lower() not in IMAGE_EXTS:
            continue
        if re.match(r"page_\d+_(img_\d+|preview)\.", path.name):
            continue
        targets.append(ImageTarget(name=path.stem, path=path))
    return targets


def fetch_existing_annotations(zot, attachment_key: str, tag: str) -> dict[str, dict[str, Any]]:
    # Page through the tag's annotations and index this attachment's figures by name.
    existing: dict[str, dict[str, Any]] = {}
    start = 0
    while True:
        items = zot.items(tag=tag, start=start, limit=100)
        if not items:
            break
        for item in items:
            data = item.get("data", {})
            if data.get("itemType") != "annotation":
                continue
            if data.get("parentItem") != attachment_key:
                continue
            comment = data.get("annotationComment", "")
            m = re.match(r"AI figure link: ([^ ]+)", comment)
            if m:
                existing[m.group(1)] = item
        if len(items) < 100:
            break
        start += 100
    return existing


def sort_index(page_index: int, rect_mupdf: list[float]) -> str:
    # Encode the page and clamped top-left coordinates in Zotero's fixed-width sort order.
    x0, y0, _x1, _y1 = rect_mupdf
    y = max(0, min(999999, int(round(y0 * 1000))))
    x = max(0, min(99999, int(round(x0 * 1000))))
    return f"{page_index:05d}|{y:06d}|{x:05d}"


def annotation_payload(
    target: ImageTarget,
    attachment: AttachmentRef,
    match: PdfImageMatch,
    tag: str,
) -> dict[str, Any]:
    # Build a tagged image annotation for this attachment, page and rectangle.
    return {
        "itemType": "annotation",
        "parentItem": attachment.attachment_key,
        "annotationType": "image",
        "annotationAuthorName": "",
        "annotationComment": f"AI figure link: {target.name}",
        "annotationColor": "#ffd400",
        "annotationPageLabel": str(match.page),
        "annotationSortIndex": sort_index(match.page_index, match.rect_mupdf),
        "annotationPosition": json.dumps(
            {"pageIndex": match.page_index, "rects": [match.rect_pdf]},
            separators=(",", ":"),
        ),
        "tags": [{"tag": tag}],
        "relations": {},
    }


def create_or_update_annotation(
    zot,
    target: ImageTarget,
    attachment: AttachmentRef,
    match: PdfImageMatch,
    tag: str,
    existing: dict[str, dict[str, Any]],
) -> str:
    # Update the matching tagged annotation or create it once. Return its Zotero key.
    payload = annotation_payload(target, attachment, match, tag)
    current = existing.get(target.name)

    if current:
        item = zot.item(current["data"]["key"])
        for key, value in payload.items():
            item["data"][key] = value
        zot.update_item(item)
        return item["data"]["key"]

    resp = zot.create_items([payload])
    if "successful" in resp and "0" in resp["successful"]:
        return resp["successful"]["0"]["data"]["key"]
    raise RuntimeError(f"Zotero annotation creation failed for {target.name}: {json.dumps(resp)}")


def replace_embeds_in_contents(note_text: str, links: list[FigureLink]) -> str:
    # Replace only matched embeds between the Contents markers. Preserve surrounding bytes.
    replacements = {
        link.replaced_embed: link.markdown
        for link in links
        if link.replaced_embed and link.markdown
    }
    if not replacements:
        return note_text

    match = CONTENTS_RE.search(note_text)
    if not match:
        raise SystemExit("Could not find contents markers; refusing to edit outside ## Contents.")

    contents = match.group(2)
    for old, new in replacements.items():
        contents = contents.replace(old, new)

    return note_text[: match.start(2)] + contents + note_text[match.end(2) :]


def make_link(
    target: ImageTarget,
    attachment: AttachmentRef,
    match: PdfImageMatch | None,
    annotation_key: str | None,
    fallback_page_links: bool,
) -> FigureLink:
    # Render the matched figure's open-pdf page link even when an annotation exists.
    # Record an unmatched or disabled link with its warning.
    if match and fallback_page_links:
        url = f"zotero://open-pdf/{attachment.library_path}?page={match.page}"
        return FigureLink(
            name=target.name,
            source_image=str(target.path),
            page=match.page,
            annotation_key=annotation_key,
            url=url,
            markdown=f"[Open source figure page in Zotero]({url})",
            rect_pdf=match.rect_pdf,
            replaced_embed=target.embed_text,
        )

    return FigureLink(
        name=target.name,
        source_image=str(target.path),
        page=None,
        annotation_key=None,
        url="",
        markdown="",
        rect_pdf=None,
        replaced_embed=target.embed_text,
        warning="Could not match image bytes to an embedded PDF image.",
    )


def build_targets(note_text: str, args: argparse.Namespace, vault_root: Path) -> list[ImageTarget]:
    targets: list[ImageTarget] = []
    if args.replace_note_embeds or not args.images_dir:
        targets.extend(extract_note_embeds(note_text, vault_root, contents_only=True))
    if args.images_dir:
        seen = {target.path.resolve() for target in targets}
        for target in discover_semantic_images(Path(args.images_dir)):
            if target.path.resolve() not in seen:
                targets.append(target)
    return targets


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--note", required=True, help="Path to the Obsidian paper note")
    parser.add_argument("--pdf", dest="pdf_path", help="Path to the PDF; inferred from Zotero if omitted")
    parser.add_argument("--images-dir", help="Directory containing semantically renamed extracted images")
    parser.add_argument("--attachment-key", help="PDF attachment key if the note lacks a zotero://open-pdf link")
    parser.add_argument("--vault-root", help="Obsidian vault root; defaults to the configured vault")
    parser.add_argument("--tag", default=DEFAULT_TAG, help="Tag to apply to generated Zotero annotations")
    parser.add_argument("--write", action="store_true", help="Create/update Zotero annotations; emitted links remain page-level by default")
    parser.add_argument("--replace-note-embeds", action="store_true", help="Replace image embeds in ## Contents")
    parser.add_argument("--json-out", help="Write JSON summary to this path")
    parser.add_argument(
        "--no-fallback-page-links",
        action="store_true",
        help="Do not emit page-level links when image-page matching succeeds",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    # Read --note, optional PDF, attachment and image options using the shared locations.
    # Match the figures and print their links, or emit the requested JSON summary.
    # Use --write only after master approves the annotations shown in preview.
    # Replace Contents embeds only on the separate --replace-note-embeds request.
    args = parse_args(sys.argv[1:] if argv is None else argv)
    note_path = Path(args.note).resolve()
    note_text = note_path.read_text(encoding="utf-8")
    vault_root = Path(args.vault_root).resolve() if args.vault_root else paths.VAULT
    attachment = parse_attachment_ref(note_text, args.attachment_key)

    api_key, user_id = load_credentials()
    if attachment.library_type == "user":
        attachment = AttachmentRef(
            library_path=attachment.library_path,
            attachment_key=attachment.attachment_key,
            library_type=attachment.library_type,
            library_id=user_id,
        )

    pdf_path = Path(args.pdf_path).resolve() if args.pdf_path else resolve_pdf_path(attachment, user_id)
    if not pdf_path.exists():
        raise SystemExit(f"PDF not found: {pdf_path}")

    targets = build_targets(note_text, args, vault_root)
    if not targets:
        raise SystemExit("No figure embeds found in Contents. Supply --images-dir for external figures.")

    pdf_index = build_pdf_image_index(pdf_path)
    zot = None
    existing: dict[str, dict[str, Any]] = {}
    if args.write:
        if not api_key or not attachment.library_id:
            raise SystemExit("Zotero API credentials are required for --write.")
        zot = get_zotero_client(attachment.library_type, attachment.library_id, api_key)
        existing = fetch_existing_annotations(zot, attachment.attachment_key, args.tag)

    links: list[FigureLink] = []
    for target in targets:
        if not target.path.exists():
            links.append(
                FigureLink(
                    name=target.name,
                    source_image=str(target.path),
                    page=None,
                    annotation_key=None,
                    url="",
                    markdown="",
                    rect_pdf=None,
                    replaced_embed=target.embed_text,
                    warning="Image file does not exist.",
                )
            )
            continue

        digest = sha256_file(target.path)
        matches = pdf_index.get(digest, [])
        match = matches[0] if matches else None
        annotation_key = None
        if args.write and match and zot:
            annotation_key = create_or_update_annotation(
                zot,
                target,
                attachment,
                match,
                args.tag,
                existing,
            )
        link = make_link(
            target,
            attachment,
            match,
            annotation_key,
            fallback_page_links=not args.no_fallback_page_links,
        )
        if matches and len(matches) > 1:
            link = FigureLink(**{**link.__dict__, "warning": "Multiple identical PDF image matches; used first."})
        links.append(link)

    if args.replace_note_embeds:
        new_text = replace_embeds_in_contents(note_text, links)
        if new_text != note_text:
            if note_path.read_text(encoding="utf-8") != note_text:
                raise SystemExit("The note changed while matching figures. Run the preview again.")
            note_path.write_text(new_text, encoding="utf-8", newline="\n")

    summary = {
        "note": str(note_path),
        "pdf": str(pdf_path),
        "attachment_key": attachment.attachment_key,
        "write": args.write,
        "replace_note_embeds": args.replace_note_embeds,
        "figures": [link.__dict__ for link in links],
    }

    if args.json_out:
        Path(args.json_out).write_text(json.dumps(summary, indent=2), encoding="utf-8")

    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
