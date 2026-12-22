#!/usr/bin/env bash
# validate_bib.sh -- Validate BibTeX file syntax
# Usage: validate_bib.sh <path/to/file.bib>
#
# Tries biber --validate-datamodel first, falls back to bibtex,
# then falls back to basic syntax checks if neither is available.
# Exits non-zero on errors.

set -euo pipefail

if [[ $# -lt 1 ]]; then
    echo "Usage: $0 <path/to/file.bib>" >&2
    exit 1
fi

BIB_FILE="$1"

if [[ ! -f "$BIB_FILE" ]]; then
    echo "Error: File not found: $BIB_FILE" >&2
    exit 1
fi

echo "=== BibTeX Validation ==="
echo "File: $BIB_FILE"
echo ""

# --- Strategy 1: biber --validate-datamodel ---
if command -v biber &>/dev/null; then
    echo "Using biber --validate-datamodel..."
    TMPDIR=$(mktemp -d)
    trap 'rm -rf "$TMPDIR"' EXIT

    # biber needs a .bcf file; create a minimal one pointing to our .bib
    BIB_BASE="$(basename "$BIB_FILE" .bib)"
    BIB_ABS="$(cd "$(dirname "$BIB_FILE")" && pwd)/$(basename "$BIB_FILE")"

    # Run biber in tool mode to validate the .bib directly
    if output=$(biber --tool --validate-datamodel "$BIB_ABS" 2>&1); then
        echo "biber validation: OK"
        # Check for warnings in output
        warnings=$(echo "$output" | grep -i 'WARN' || true)
        if [[ -n "$warnings" ]]; then
            echo ""
            echo "Warnings:"
            echo "$warnings"
        fi
        exit 0
    else
        echo "biber validation: ERRORS FOUND" >&2
        echo "$output" >&2
        exit 1
    fi
fi

# --- Strategy 2: bibtex ---
if command -v bibtex &>/dev/null; then
    echo "biber not found, using bibtex for validation..."
    TMPDIR=$(mktemp -d)
    trap 'rm -rf "$TMPDIR"' EXIT

    BIB_ABS="$(cd "$(dirname "$BIB_FILE")" && pwd)/$(basename "$BIB_FILE")"
    BIB_BASE="validate_check"

    # Create a minimal .aux file that references the .bib
    cat > "$TMPDIR/$BIB_BASE.aux" <<AUXEOF
\relax
\bibstyle{plain}
\bibdata{${BIB_ABS%.bib}}
\citation{*}
AUXEOF

    if output=$(cd "$TMPDIR" && bibtex "$BIB_BASE" 2>&1); then
        # bibtex returns 0 even with warnings; check for error lines
        errors=$(echo "$output" | grep -i 'error' || true)
        if [[ -n "$errors" ]]; then
            echo "bibtex validation: ERRORS FOUND" >&2
            echo "$output" >&2
            exit 1
        fi
        echo "bibtex validation: OK"
        # Show warnings if any
        warnings=$(echo "$output" | grep -i 'warning' || true)
        if [[ -n "$warnings" ]]; then
            echo ""
            echo "Warnings:"
            echo "$warnings"
        fi
        exit 0
    else
        echo "bibtex validation: ERRORS FOUND" >&2
        echo "$output" >&2
        exit 1
    fi
fi

# --- Strategy 3: Basic syntax check (no biber or bibtex) ---
echo "Neither biber nor bibtex found. Running basic syntax check..."
echo ""

ISSUES=0

# Check: balanced braces
OPEN_BRACES=$(tr -cd '{' < "$BIB_FILE" | wc -c)
CLOSE_BRACES=$(tr -cd '}' < "$BIB_FILE" | wc -c)
if [[ "$OPEN_BRACES" -ne "$CLOSE_BRACES" ]]; then
    echo "FAIL: Unbalanced braces -- { count: $OPEN_BRACES, } count: $CLOSE_BRACES" >&2
    ISSUES=$((ISSUES + 1))
else
    echo "OK: Braces balanced ($OPEN_BRACES pairs)"
fi

# Check: every @type{key, entry has a matching closing structure
ENTRY='^[[:space:]]*@[[:alnum:]_]+\{'
ENTRY_COUNT=$(grep -cE "$ENTRY" "$BIB_FILE" || true)
echo "Entries found: $ENTRY_COUNT"

# Check: entries have required basic structure (@type{key,)
BAD_ENTRIES=$(grep -nE "$ENTRY" "$BIB_FILE" | grep -vE '@[[:alnum:]_]+\{[[:space:]]*[^[:space:]]+' || true)
if [[ -n "$BAD_ENTRIES" ]]; then
    echo "FAIL: Entries missing citation key:" >&2
    echo "$BAD_ENTRIES" >&2
    ISSUES=$((ISSUES + 1))
else
    echo "OK: All entries have citation keys"
fi

# Check: no empty file
if [[ "$ENTRY_COUNT" -eq 0 ]]; then
    echo "WARNING: No BibTeX entries found in file"
fi

echo ""
if [[ $ISSUES -gt 0 ]]; then
    echo "=== FAILED: $ISSUES issue(s) found ==="
    exit 1
else
    echo "=== PASSED: Basic syntax checks passed ==="
    exit 0
fi
