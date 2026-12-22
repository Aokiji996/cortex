# Reading the released code

When the paper has released code, the code is the core of understanding it: what the paper
says it does is checked and explained against what the code does. <!-- ai: master-request 2026-10-27 -->

- **When:** only when the official code you give as `code_url` is public and holds the
  method's code. With `code_url` `None`, an empty or "coming soon" repository, or one that
  holds only a demo or weights, the Contents has no `#### Code` subsection at all. <!-- ai: master-request 2026-10-27 -->
- **How to get it:** shallow-clone the repository into a fresh empty temporary directory
  (`git clone --depth 1`), or read it on its host when cloning fails. Read it only: never run,
  build, install or import anything from it, and delete the clone when the read is done. Record
  the commit you read. If the repository exists but cannot be read, write that in one line
  under `#### Code` instead of guessing. <!-- ai: master-request 2026-10-27 -->
- **Where it goes:** a `#### Code` subsection of Method, after Experiments when present and
  right before the final `#### Appendix`. <!-- ai: master-request 2026-10-27 -->
- **What it holds, in this order:** <!-- ai: master-request 2026-10-27 -->
  1. **Built from:** the codebase it starts from — the repository it forks or vendors, the
     framework and the main libraries it builds on, as the README, the license headers or the
     copied directories show — and how the repository is laid out: the entry points for
     training and inference, the model, the losses, the data pipeline and the configs.
  2. **Where it improves:** the files and modules that are the paper's own work against that
     base — new modules, changed ones, new losses, data processing — and what stays the base's.
  3. **How the paper's points are achieved:** for each core contribution and innovation in
     Problem, the file and function that implements it and how it works there, linked to the
     method step it explains. Name what the code does that the paper does not say — a
     hyperparameter or schedule that differs, a trick, a stage the paper leaves out — as the
     code's, kept apart from what the paper reports.
- Link code as permalinks to the commit you read
  (`[path/to/file.py#L10-L42](https://github.com/<org>/<repo>/blob/<commit>/path/to/file.py#L10-L42)`).
  Quote only the few lines that carry a mechanism; explain the rest in prose. <!-- ai: master-request 2026-10-27 -->
