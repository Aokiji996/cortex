#!/usr/bin/env bats
# check_citations.bats — scripts/check_citations.sh reports exactly the \cite keys that no .bib
# defines, however large the bibliography, and keeps the output and exit-code contract that
# /compile Step 2 and the paper-reviewer's gate parse.
#
# The bibliography has to outgrow a pipe (64 KiB) to reach the bug: the checker searched the key
# list through `echo | grep -q` under pipefail, and grep -q leaving at the first match killed the
# still-writing echo with SIGPIPE, so a key that is in the .bib was listed as unresolved. The
# cited entries sit at the head of the .bib, so grep matches in its first read and the race is
# lost every time, not by chance.

CHECK="$(cd "$BATS_TEST_DIRNAME/.." && pwd)/check_citations.sh"

# the keys the checker lists as unresolved, one per line
unresolved() { sed -n '/^FAIL: Unresolved/,/^$/{s/^  //p;}' <<< "$output"; }

# append N padding entries — ~36 bytes of key each, so 30000 give ~1 MB of keys
pad_bib() {
  awk -v n="$1" 'BEGIN { for (i = 1; i <= n; i++)
    printf "@misc{paddingEntryToOverflowThePipe%06d,\n  title = {Padding},\n}\n\n", i }' \
    >> "$PAPER/references.bib"
}

setup() {
  PAPER="$BATS_TEST_TMPDIR/paper"
  mkdir -p "$PAPER/sections"
  printf '%s\n' '\section{Introduction}' 'Two claims~\citep{alpha2020, beta2021}.' \
    > "$PAPER/sections/intro.tex"
  cat > "$PAPER/references.bib" <<'EOF'
@article{alpha2020,
  title = {Alpha},
}

@inproceedings{beta2021,
  title = {Beta},
}

EOF
}

# ------------------------------------------------------------- a bibliography larger than a pipe

@test "keys at the head of a bibliography larger than a pipe resolve" {
  pad_bib 30000
  run bash "$CHECK" "$PAPER"
  [ "$(unresolved)" = "" ]
  [ "$status" -eq 0 ]
  [[ "$output" == *"OK: All 2 citation key(s) resolved in .bib."* ]]
}

@test "a key missing from a bibliography larger than a pipe is the only one reported" {
  pad_bib 30000
  printf '%s\n' 'A third~\citep{gamma2022}.' >> "$PAPER/sections/intro.tex"
  run bash "$CHECK" "$PAPER"
  [ "$(unresolved)" = "gamma2022" ]
  [ "$status" -eq 1 ]
}

# ---------------------------------------------------------------------------- the contract

@test "a resolved paper prints the OK line and PASSED, with exit code 0" {
  run bash "$CHECK" "$PAPER"
  [ "$status" -eq 0 ]
  [ "${lines[0]}" = "=== Citation Integrity Check ===" ]
  [ "${lines[1]}" = "Paper directory: $PAPER" ]
  [[ "$output" == *"OK: No [TODO:cite] placeholders found."* ]]
  [[ "$output" == *"OK: All 2 citation key(s) resolved in .bib."* ]]
  [ "${lines[${#lines[@]}-1]}" = "=== PASSED: All citation checks passed ===" ]
}

@test "an unresolved key is listed under the FAIL line, with FAILED and exit code 1" {
  printf '%s\n' 'A third~\citep{gamma2022}.' >> "$PAPER/sections/intro.tex"
  run bash "$CHECK" "$PAPER"
  [ "$status" -eq 1 ]
  [[ "$output" == *$'FAIL: Unresolved citation keys (in \\cite{} but not in .bib):\n  gamma2022\n'* ]]
  [ "${lines[${#lines[@]}-1]}" = "=== FAILED: 1 issue(s) found ===" ]
}

@test "a [TODO:cite] placeholder fails the check" {
  printf '%s\n' 'An unsourced claim [TODO:cite].' >> "$PAPER/sections/intro.tex"
  run bash "$CHECK" "$PAPER"
  [ "$status" -eq 1 ]
  [[ "$output" == *"FAIL: Found [TODO:cite] placeholders:"* ]]
  [ "${lines[${#lines[@]}-1]}" = "=== FAILED: 1 issue(s) found ===" ]
}

@test "no argument is a usage error with exit code 1" {
  run bash "$CHECK"
  [ "$status" -eq 1 ]
  [[ "$output" == "Usage: "*"<paper_directory>" ]]
}

@test "a missing directory is reported with exit code 1" {
  run bash "$CHECK" "$BATS_TEST_TMPDIR/nope"
  [ "$status" -eq 1 ]
  [ "$output" = "Error: Directory not found: $BATS_TEST_TMPDIR/nope" ]
}
