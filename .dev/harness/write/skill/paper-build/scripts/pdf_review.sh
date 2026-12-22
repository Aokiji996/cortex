#!/usr/bin/env bash
# pdf_review.sh -- Convert PDF to page images for visual inspection
# Usage: pdf_review.sh <path/to/file.pdf> <output_directory>

set -euo pipefail

DPI=150

if [[ $# -lt 2 ]]; then
    echo "Usage: $0 <path/to/file.pdf> <output_directory>" >&2
    exit 1
fi

PDF_FILE="$1"
OUTPUT_DIR="$2"

if [[ ! -f "$PDF_FILE" ]]; then
    echo "Error: PDF not found: $PDF_FILE" >&2
    exit 1
fi

mkdir -p "$OUTPUT_DIR"

PDF_BASE="$(basename "$PDF_FILE" .pdf)"

echo "=== PDF Review: Converting to Images ==="
echo "Input:  $PDF_FILE"
echo "Output: $OUTPUT_DIR/"
echo "DPI:    $DPI"
echo ""

if command -v pdftoppm &>/dev/null; then
    echo "Using pdftoppm (poppler-utils)..."
    pdftoppm -png -r "$DPI" "$PDF_FILE" "$OUTPUT_DIR/$PDF_BASE"
    PAGE_COUNT=$(ls "$OUTPUT_DIR/${PDF_BASE}"-*.png 2>/dev/null | wc -l)
elif command -v convert &>/dev/null; then
    echo "pdftoppm not found, falling back to ImageMagick convert..."
    convert -density "$DPI" "$PDF_FILE" "$OUTPUT_DIR/${PDF_BASE}-%03d.png"
    PAGE_COUNT=$(ls "$OUTPUT_DIR/${PDF_BASE}"-*.png 2>/dev/null | wc -l)
else
    echo "Error: Neither pdftoppm (poppler-utils) nor ImageMagick convert found." >&2
    echo "Install poppler-utils: sudo apt install poppler-utils" >&2
    echo "  or ImageMagick:      sudo apt install imagemagick" >&2
    exit 1
fi

echo ""
echo "=== Conversion Complete ==="
echo "Generated $PAGE_COUNT page image(s) in $OUTPUT_DIR/"
ls -1 "$OUTPUT_DIR/${PDF_BASE}"-*.png 2>/dev/null
