## In a Cortex research project

- Each run leaves one temporary record in the change's folder,
  `experiments/<yyyy-mm-dd>-<what>.md`: the question, the setup (the commit, the
  environment, the data, the exact command), where its files lie under the project's
  `exps/`, `logs/` or `ckpts/`, the result in numbers, and what it says of which claim:
  supports it, contradicts it, or cannot tell. A record is never rewritten: a new run is a
  new record. A failed or wrong run keeps its record too.
- Working detail that is no result goes to `findings/<topic>.md` in the change's folder,
  one topic per file.
- These records and findings are temporary: master reads them and decides nothing on them.
  Every other file the work changes waits for master's review.
