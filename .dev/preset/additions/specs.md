## In a Cortex research project

Every spec lies in one of two areas, and each area reads a requirement in its own way:
- `method/<part>`: a requirement is one claim of our method, stated so that a number or an
  observation can contradict it. A scenario names how it is measured (a protocol file of
  `openspec/experiments/`), the condition and the expected result. Under its scenarios the
  requirement carries one line of evidence: `Evidence: openspec/experiments/<name>.md` when
  a settled experiment shows it, `Evidence: none yet` until then. A run record inside a
  change is never evidence: it is temporary and may be wrong.
- `code/<module>`: a requirement is behavior of the module that its callers rely on, as in
  any OpenSpec project.

A number in a spec is one a settled experiment shows. No claim and no number is written
from memory.
