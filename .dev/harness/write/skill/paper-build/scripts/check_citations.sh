#!/usr/bin/env bash
# check_citations.sh -- Verify citation integrity in a paper directory
# Usage: check_citations.sh <paper_directory>
#
# Checks:
#   1. All \cite{} keys in .tex files have matching @entries in .bib
#   2. No [TODO:cite] placeholders remain in .tex files
# Exits non-zero if any issues found.

set -euo pipefail

if [[ $# -lt 1 ]]; then
    echo "Usage: $0 <paper_directory>" >&2
    exit 1
fi

PAPER_DIR="$1"

if [[ ! -d "$PAPER_DIR" ]]; then
    echo "Error: Directory not found: $PAPER_DIR" >&2
    exit 1
fi

ISSUES=0

echo "=== Citation Integrity Check ==="
echo "Paper directory: $PAPER_DIR"
echo ""

# --- Check 1: [TODO:cite] placeholders ---
echo "--- Checking for [TODO:cite] placeholders ---"
PLACEHOLDER_HITS=""
while IFS= read -r -d '' texfile; do
    hits=$(grep -n '\[TODO:cite\]' "$texfile" 2>/dev/null || true)
    if [[ -n "$hits" ]]; then
        PLACEHOLDER_HITS+="  $texfile:"$'\n'"$hits"$'\n'
    fi
done < <(find "$PAPER_DIR" -name '*.tex' -print0)

if [[ -n "$PLACEHOLDER_HITS" ]]; then
    echo "FAIL: Found [TODO:cite] placeholders:" >&2
    echo "$PLACEHOLDER_HITS" >&2
    ISSUES=$((ISSUES + 1))
else
    echo "OK: No [TODO:cite] placeholders found."
fi
echo ""

# --- Check 2: Unresolved \cite{} references ---
echo "--- Checking \\cite{} references against .bib entries ---"

# Collect all bib entry keys from .bib files
BIB_KEYS=""
while IFS= read -r -d '' bibfile; do
    keys=$(sed -nE 's/^[[:space:]]*@[[:alnum:]_]+\{[[:space:]]*([^,[:space:]]+).*/\1/p' "$bibfile")
    if [[ -n "$keys" ]]; then
        BIB_KEYS+="$keys"$'\n'
    fi
done < <(find "$PAPER_DIR" -name '*.bib' -print0)

if [[ -z "$BIB_KEYS" ]]; then
    echo "WARNING: No .bib files found or no entries in .bib files."
fi

# Collect all \cite{} keys from .tex files (handles \cite{a,b,c} multi-cite)
CITE_KEYS=""
while IFS= read -r -d '' texfile; do
    # Extract contents of \cite{...}, \citep{...}, \citet{...}, \citealp{...}, etc.
    raw=$(grep -oE '\\cite[tp]?\*?\{[^}]+\}' "$texfile" || true)
    if [[ -n "$raw" ]]; then
        # Extract just the keys inside braces, split on commas
        keys=$(echo "$raw" | grep -oE '\{[^}]+\}' | tr -d '{}' | tr ',' '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        if [[ -n "$keys" ]]; then
            CITE_KEYS+="$keys"$'\n'
        fi
    fi
done < <(find "$PAPER_DIR" -name '*.tex' -print0)

# Deduplicate cite keys
CITE_KEYS_UNIQUE=$(echo "$CITE_KEYS" | sort -u | sed '/^$/d')

if [[ -z "$CITE_KEYS_UNIQUE" ]]; then
    echo "No \\cite{} references found in .tex files."
else
    UNRESOLVED=""
    while IFS= read -r key; do
        # Here-string, not `echo | grep -q`: grep -q exits at the first match, and under
        # pipefail the SIGPIPE it leaves the still-writing echo turns a hit into a miss.
        if ! grep -qxF "$key" <<< "$BIB_KEYS"; then
            UNRESOLVED+="  $key"$'\n'
        fi
    done <<< "$CITE_KEYS_UNIQUE"

    if [[ -n "$UNRESOLVED" ]]; then
        echo "FAIL: Unresolved citation keys (in \\cite{} but not in .bib):" >&2
        echo "$UNRESOLVED" >&2
        ISSUES=$((ISSUES + 1))
    else
        TOTAL=$(echo "$CITE_KEYS_UNIQUE" | wc -l | tr -d " ")
        echo "OK: All $TOTAL citation key(s) resolved in .bib."
    fi
fi
echo ""

# --- Summary ---
if [[ $ISSUES -gt 0 ]]; then
    echo "=== FAILED: $ISSUES issue(s) found ==="
    exit 1
else
    echo "=== PASSED: All citation checks passed ==="
    exit 0
fi
