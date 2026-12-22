---
description: "Apply when reviewing or shaping code that's hard to trace. Count layers between question and answer, and hidden state in the reader's head; collapse one-caller wrappers and shrink mutable scope."
---

<!-- Installed from https://github.com/backnotprop/pstack at commit b504150 (license: MIT, its text is in this folder), the standalone mirror of pstack by Lauren Tan. Its name there: `principle-minimize-reader-load`. Left out or changed at the install: its header, of which only the description is kept; `agents/openai.yaml`, a setting of Codex. Of pstack itself, `poteto-mode` with its playbooks and the skills that only serve it are not installed. -->

> **In Cortex.** One of pstack's principles, written by others and standing here as it came, except for what the comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win: every changed file waits for master's review, and a question to master is asked, not skipped. Its folder is `~/.cortex/.dev/library/skill/principle-minimize-reader-load/`; the skills it names lie beside it in the library.

# Minimize Reader Load

Reader load is the work a reader must do to understand code. It has two independent axes: layers to trace between the question and the answer, and hidden or mutable state to hold in their head. Guard both.

- Collapse layers that only forward: wrappers with one caller, adapters with no second implementation, pass-through methods. Inline them.
- Shrink state scope: returns over mutations, locals over fields, fields over module state, module state over globals. Derive instead of sync.
- Name an invariant once at the boundary, not in every consumer.

The test: can a new reader answer "where does X come from?" and "what can change X?" in under 30 seconds? If not, cut layers or cut state.
