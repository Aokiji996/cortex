## In a Cortex research project

A change is opened from an idea. The proposal opens with the section "Idea", before the
stock sections:
- **Opened from**: the idea's file, `openspec/ideas/<idea>/idea.md`. A change that has no
  idea behind it (a fix, a cleanup) says so in this line.
- **Hypothesis**: one sentence that an experiment can prove wrong.
- **Ground**: the files of `openspec/related/` and of `openspec/experiments/` it builds on,
  by path.
- **Cheapest test**: the smallest experiment that would tell, and what it costs.
- **What would end it**: the result at which the work is dropped.

Every capability path starts with one of two areas, and with no other:
- `method/<part>`: what our method claims and how it works.
- `code/<module>`: what a module of the code must do.

Related work, ideas and experiments are no capabilities: they have folders of their own
beside `specs/` (see the project context) and take no delta spec.
