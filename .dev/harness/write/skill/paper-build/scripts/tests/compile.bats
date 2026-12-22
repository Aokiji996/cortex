#!/usr/bin/env bats
# compile.bats -- scripts/compile.sh builds a paper with latexmk, apart from the paper's folder,
# with the same command as the hub: into --outdir and nowhere else, from any caller directory,
# with the bibliography resolved, the paper's own latexmkrc followed and the machine's ignored,
# and a failed build said with the log's error lines.
#
# The fixture paper has what a real paper here has: an \input of a section, an \include of a
# section in a folder, and a local .bib.

COMPILE="$(cd "$BATS_TEST_DIRNAME/.." && pwd)/compile.sh"

setup() {
  for tool in latexmk pdflatex bibtex; do
    command -v "$tool" >/dev/null || skip "needs $tool"
  done
  PAPER="$BATS_TEST_TMPDIR/project/openspec/paper"
  OUT="$BATS_TEST_TMPDIR/out"
  ELSEWHERE="$BATS_TEST_TMPDIR/elsewhere"
  mkdir -p "$PAPER/sections" "$ELSEWHERE"
  git -C "$BATS_TEST_TMPDIR/project" init -q
  cat > "$PAPER/main.tex" <<'EOF'
\documentclass{article}
\begin{document}
\input{sections/01-intro}
\include{sections/02-method}
\bibliographystyle{plain}
\bibliography{references}
\end{document}
EOF
  printf '%s\n' '\section{Intro}\label{sec:intro}' 'We cite \cite{knuth84} and see Section~\ref{sec:method}.' > "$PAPER/sections/01-intro.tex"
  printf '%s\n' '\section{Method}\label{sec:method}' 'Text.' > "$PAPER/sections/02-method.tex"
  printf '%s\n' '@book{knuth84, author={Donald E. Knuth}, title={The TeXbook}, publisher={Addison-Wesley}, year={1984}}' > "$PAPER/references.bib"
}

# The paper's folder holds its sources and nothing a build wrote.
paper_is_clean() {
  [ "$(cd "$PAPER" && find . -type f | sort | tr '\n' ' ')" = "./main.tex ./references.bib ./sections/01-intro.tex ./sections/02-method.tex " ]
}

@test "--outdir builds the paper there, with its citation and its reference resolved" {
  cd "$PAPER"
  run bash "$COMPILE" --outdir "$OUT" main.tex
  [ "$status" -eq 0 ]
  [[ "$output" == *"Build: OK"* ]]
  [[ "$output" == *"Output: $OUT/main.pdf"* ]]
  [ -s "$OUT/main.pdf" ]
  grep -q "Knuth" "$OUT/main.bbl"
  ! grep -q "undefined" "$OUT/main.log"
  paper_is_clean
}

@test "from another directory, the paper's sections and its .bib are found" {
  cd "$ELSEWHERE"
  run bash "$COMPILE" "$PAPER/main.tex" --outdir out
  [ "$status" -eq 0 ]
  [ -s "$ELSEWHERE/out/main.pdf" ]
  paper_is_clean
}

@test "a LaTeX error fails the build with the log's error lines, and writes no PDF" {
  printf '%s\n' '\section{Method}\label{sec:method}' 'Text \notacommand.' > "$PAPER/sections/02-method.tex"
  run bash "$COMPILE" --outdir "$OUT" "$PAPER/main.tex"
  [ "$status" -ne 0 ]
  [[ "$output" == *"Build: FAILED"* ]]
  [[ "$output" == *"sections/02-method.tex:2: Undefined control sequence."* ]]
  [ ! -e "$OUT/main.pdf" ]
  paper_is_clean
}

@test "an undefined citation is said and stops nothing" {
  printf '%s\n' '\section{Method}\label{sec:method}' 'Text \cite{nobody99}.' > "$PAPER/sections/02-method.tex"
  run bash "$COMPILE" --outdir "$OUT" "$PAPER/main.tex"
  [ "$status" -eq 0 ]
  [[ "$output" == *"nobody99"* ]]
  [[ "$output" == *"Build: OK, with the undefined references or citations above"* ]]
}

@test "the paper's own latexmkrc is followed" {
  command -v xelatex >/dev/null || skip "needs xelatex"
  printf '%s\n' '$pdf_mode = 5;' > "$PAPER/latexmkrc"
  run bash "$COMPILE" --outdir "$OUT" "$PAPER/main.tex"
  [ "$status" -eq 0 ]
  [ -s "$OUT/main.xdv" ]
  [ -s "$OUT/main.pdf" ]
}

@test "the machine's own latexmk settings are not read: pdflatex builds the paper" {
  export HOME="$BATS_TEST_TMPDIR/home"
  mkdir -p "$HOME"
  printf '%s\n' '$pdf_mode = 5;' > "$HOME/.latexmkrc"
  run bash "$COMPILE" --outdir "$OUT" "$PAPER/main.tex"
  [ "$status" -eq 0 ]
  [ ! -e "$OUT/main.xdv" ]
  grep -q "pdfTeX" "$OUT/main.log"
}

@test "an --outdir inside the paper's project is refused, and nothing is built" {
  run bash "$COMPILE" --outdir "$PAPER/build" "$PAPER/main.tex"
  [ "$status" -eq 1 ]
  [[ "$output" == *"inside the paper's project"* ]]
  [ ! -e "$PAPER/build" ]
  run bash "$COMPILE" --outdir "$BATS_TEST_TMPDIR/project/out" "$PAPER/main.tex"
  [ "$status" -eq 1 ]
  [ ! -e "$BATS_TEST_TMPDIR/project/out" ]
}

@test "no --outdir, no source, an unknown option or two sources is a usage error" {
  run bash "$COMPILE" "$PAPER/main.tex"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Usage:"* ]]
  run bash "$COMPILE" --outdir "$OUT"
  [ "$status" -eq 1 ]
  run bash "$COMPILE" --put --outdir "$OUT" "$PAPER/main.tex"
  [ "$status" -eq 1 ]
  run bash "$COMPILE" --outdir "$OUT" "$PAPER/main.tex" "$PAPER/main.tex"
  [ "$status" -eq 1 ]
  paper_is_clean
}

@test "a missing file is reported with exit code 1" {
  run bash "$COMPILE" --outdir "$OUT" "$PAPER/nothing.tex"
  [ "$status" -eq 1 ]
  [[ "$output" == *"File not found"* ]]
}
