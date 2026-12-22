# 05-math

General math that recurs across papers lives in chapters under `05-math/`. The topics you
propose are filed in `05-math/topics.md` when the read is merged to the vault. Master keeps
that file, and says in the coordinator's session which topics get a chapter.

- Where the Method uses a chapter, link it as `[[05-math/<category>/<name>]]` and say only what this paper
  adds. Math that has no chapter yet, a `topics.md` entry included, is written out in full where
  the Method needs it, with its link `[[05-math/<name>]]`; once its chapter exists, the full text may give way to it.
- Propose general math that is in neither as one line `- <Name>: <scope>` under `## Math topics`:
  the concept's common English name in Title Case and a one-line scope. Never the paper's own
  method.
- A chapter that the project holds and the vault does not hold yet is linked the same way, by
  the place it will take in the vault: `math_index.py --lines` lists both.
