---
description: "Use for 'why does X work this way', 'why we picked Y', design rationale, regressions, postmortems, or data-backed thresholds. Returns a cited read on decisions and tradeoffs. Use how for runtime behavior."
---

<!-- Installed from https://github.com/backnotprop/pstack at commit b504150 (license: MIT, its text is in this folder), the standalone mirror of pstack by Lauren Tan. Its name there: `why`. Left out or changed at the install: its header, of which only the description is kept; `agents/openai.yaml`, a setting of Codex. Of pstack itself, `poteto-mode` with its playbooks and the skills that only serve it are not installed. -->

> **In Cortex.** This skill was written by others and stands here as it came, except for what the comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win. In particular:
> - Its folder is `~/.cortex/.dev/library/skill/why/`: "this folder" and every relative path below mean that folder. The other skills it names lie beside it in the library (`../<name>/SKILL.md`), the `principle-*` ones too; `unslop` is the workspace skill of that name. It is shared by every project: read from it, never write into it.
> - `poteto-mode` and its playbooks are not in Cortex, on master's word. A step that names it, or another skill the library does not hold, is skipped. Where the text picks a subagent's model or effort by "the Subagents section of the poteto-mode skill" or by a pstack settings file (`pstack-models`), the subagent runs on your own model; that settings file is never written here.
> - No pull request is opened, merged or landed, no branch is pushed and nothing is installed from this skill. Where its text says "PR", "ship", "merge" or "land", the change is handed to master's review, where every changed file waits.
> - The project's OpenSpec change comes first: this skill is a method inside a piece of work, never a replacement for the change's proposal, design and tasks.

# Why

Answer from the record, not the code: read the commits and PR discussions that introduced the target and each later change, and other sources if the trail is thin. Cite what the authors wrote, mark your own inferences as inferences, and say what the record does not answer.
