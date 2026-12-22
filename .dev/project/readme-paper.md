# {{name}}

A paper of the Cortex workspace.

- `openspec/paper/` holds the paper itself: the LaTeX template that master copies there by hand,
  then the main file, the sections, the figures and the bibliography. The hub builds the PDF
  beside the main file whenever one of them changes.
- `openspec/changes/` holds the writing work, one change per piece: what the paper claims
  (`proposal.md`), its sections (the spec), each section's points (`design.md`) and the order of
  writing (`tasks.md`).
- `openspec/specs/paper/spec.md` holds what is settled of the paper.
- `openspec/constitution.md` holds this paper's own rules, once master gave any.

Work on it starts with `/cortex-write {{name}}` in a session at the workspace's top.
