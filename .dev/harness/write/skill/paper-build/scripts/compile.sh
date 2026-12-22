#!/usr/bin/env bash
# compile.sh -- Build a paper apart from its folder, as the hub does, for a look of one's own.
#
# Usage: compile.sh --outdir DIR <path/to/main.tex>
#
# The hub builds every paper by itself whenever one of its files changes, and puts the PDF
# beside the main file. No agent builds after an edit. This script is for an agent that wants a
# build of its own to look at (a checker, before it looks at the pages): it runs the same
# command as the hub, writes every file into DIR and puts nothing into the paper's folder.
#
#   latexmk -norc [-r latexmkrc] -e '$pdf_mode = 1 unless $pdf_mode;' \
#     -interaction=nonstopmode -halt-on-error -file-line-error -outdir=DIR main.tex
#
# The machine's own latexmk settings are not read: the paper is built with pdflatex unless a
# latexmkrc (or .latexmkrc) beside the main file says otherwise. DIR must lie outside the
# paper's project, so that nothing of the build waits for master. On an error it prints the
# log's error lines and ends with latexmk's exit code.

set -euo pipefail

usage() {
    echo "Usage: $0 --outdir DIR <path/to/main.tex>" >&2
    exit 1
}

TEX_FILE=""
OUT_ARG=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --outdir)
            [[ $# -ge 2 && -n "$2" ]] || usage
            OUT_ARG="$2"
            shift 2
            ;;
        -*)
            usage
            ;;
        *)
            [[ -z "$TEX_FILE" ]] || usage
            TEX_FILE="$1"
            shift
            ;;
    esac
done
[[ -n "$TEX_FILE" && -n "$OUT_ARG" ]] || usage

if [[ ! -f "$TEX_FILE" ]]; then
    echo "Error: File not found: $TEX_FILE" >&2
    exit 1
fi
if ! command -v latexmk >/dev/null; then
    echo "Error: latexmk is not on this machine" >&2
    exit 1
fi

# Resolve full paths; --outdir is relative to the caller.
TEX_DIR="$(cd "$(dirname "$TEX_FILE")" && pwd -P)"
TEX_NAME="$(basename "$TEX_FILE")"
TEX_BASE="${TEX_NAME%.tex}"
OUT_DIR="$(realpath -m "$OUT_ARG")"

# The build never lies in the paper's project: every changed file there waits for master. This
# is looked at before the folder is made.
TOP="$(git -C "$TEX_DIR" rev-parse --show-toplevel 2>/dev/null || true)"
[[ -n "$TOP" ]] || TOP="$TEX_DIR"
TOP="$(cd "$TOP" && pwd -P)"
case "$OUT_DIR/" in
    "$TOP/"*)
        echo "Error: --outdir lies inside the paper's project ($TOP): name a folder outside it" >&2
        exit 1
        ;;
esac
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd -P)"

# A file that TeX writes for a file of a folder below (\include{sections/method}) needs that
# folder in the build folder too.
(cd "$TEX_DIR" && find . -type d -not -path '*/.*' -print0) | while IFS= read -r -d '' d; do
    mkdir -p "$OUT_DIR/$d"
done

ARGS=(-norc)
for rc in latexmkrc .latexmkrc; do
    if [[ -f "$TEX_DIR/$rc" ]]; then
        ARGS+=(-r "$rc")
        break
    fi
done
ARGS+=(-e '$pdf_mode = 1 unless $pdf_mode;' -interaction=nonstopmode -halt-on-error -file-line-error "-outdir=$OUT_DIR" "$TEX_NAME")

echo "=== Build ==="
echo "Source: $TEX_DIR/$TEX_NAME"
echo "Into:   $OUT_DIR"

# Build from the paper's folder: its \input files, figures, .bib and .bst are found there.
cd "$TEX_DIR"
status=0
output=$(max_print_line=1000 latexmk "${ARGS[@]}" 2>&1) || status=$?
if [[ $status -ne 0 ]]; then
    echo "Build: FAILED (exit code $status)" >&2
    echo "" >&2
    echo "=== Errors ===" >&2
    if [[ -f "$OUT_DIR/$TEX_BASE.log" ]] && grep -qE '^(!|[^ :][^:]*:[0-9]+: )' "$OUT_DIR/$TEX_BASE.log"; then
        grep -E -A 2 '^(!|[^ :][^:]*:[0-9]+: )' "$OUT_DIR/$TEX_BASE.log" | head -40 >&2
    else
        echo "$output" | tail -20 >&2
    fi
    exit "$status"
fi
if [[ ! -s "$OUT_DIR/$TEX_BASE.pdf" ]]; then
    echo "Build: FAILED (latexmk ended clean and wrote no PDF)" >&2
    echo "$output" | tail -20 >&2
    exit 1
fi

# What the log still names as undefined is said: it stops nothing here.
if grep -E '^(LaTeX|Package [^ ]+) Warning: (Citation|Reference) .*undefined' "$OUT_DIR/$TEX_BASE.log" | sort -u | head -20 | grep . ; then
    echo "Build: OK, with the undefined references or citations above"
else
    echo "Build: OK"
fi
echo "Output: $OUT_DIR/$TEX_BASE.pdf"
