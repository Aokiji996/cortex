---
description: "Apply when wiring validation, error handling, or framework adapters. Concentrate guards at system boundaries (CLI, config, network, external APIs); trust internal types and keep business logic in pure functions."
---

<!-- Installed from https://github.com/backnotprop/pstack at commit b504150 (license: MIT, its text is in this folder), the standalone mirror of pstack by Lauren Tan. Its name there: `principle-boundary-discipline`. Left out or changed at the install: its header, of which only the description is kept; `agents/openai.yaml`, a setting of Codex. Of pstack itself, `poteto-mode` with its playbooks and the skills that only serve it are not installed. -->

> **In Cortex.** One of pstack's principles, written by others and standing here as it came, except for what the comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win: every changed file waits for master's review, and a question to master is asked, not skipped. Its folder is `~/.cortex/.dev/library/skill/principle-boundary-discipline/`; the skills it names lie beside it in the library.

# Boundary Discipline

Validate, narrow types, and handle errors where data crosses a system boundary (CLI args, config files, external APIs, network). Inside, trust the types: no re-validation and no redundant nil checks. Parse raw data into domain types at the boundary, and keep transport and framework types out of the public surface. Business logic lives in pure functions with no framework dependencies. The shell that calls them is thin.

Two tests. Is this data crossing a boundary right now? If not, the validation is redundant. Can this be a pure function the shell just calls? If yes, extract it.
