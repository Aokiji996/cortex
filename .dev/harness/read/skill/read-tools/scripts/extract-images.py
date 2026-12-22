"""Extract figures from a PDF into the requested directory."""

from __future__ import annotations

import argparse
import json

import fitz

from pathlib import Path


def extract_images(pdf_path: Path, output_dir: Path) -> list[str]:
    # Open the PDF with PyMuPDF. Save each embedded image in its native format,
    # numbered by page and position. With fewer than three images, also render previews
    # of up to the first three pages. Return all paths in extraction order.
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    extracted = []
    with fitz.open(pdf_path) as doc:
        for number, page in enumerate(doc, 1):
            for index, image in enumerate(page.get_images(full=True), 1):
                data = doc.extract_image(image[0])
                if data:
                    target = output_dir / f"page_{number}_img_{index}.{data['ext']}"
                    target.write_bytes(data["image"])
                    extracted.append(str(target))
        if len(extracted) < 3:
            for index in range(min(3, len(doc))):
                target = output_dir / f"page_{index + 1}_preview.png"
                doc[index].get_pixmap().save(target)
                extracted.append(str(target))
    return extracted


def main() -> int:
    # Accept the PDF and output directory, verify the input, and print the extracted paths as JSON.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("output_dir", type=Path)
    args = parser.parse_args()
    if not args.pdf.is_file():
        parser.error(f"PDF not found: {args.pdf}")
    print(json.dumps(extract_images(args.pdf, args.output_dir)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
