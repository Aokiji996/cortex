---
description: "Use for \"how does X work\", code walkthroughs before changing something, and placement / ownership / layering questions (\"where should this live\", \"which package owns this\", \"is this the right layer\"). Explains subsystem architecture, runtime flow, onboarding mental models. Use why for motivation."
---

<!-- Installed from https://github.com/backnotprop/pstack at commit b504150 (license: MIT, its text is in this folder), the standalone mirror of pstack by Lauren Tan. Its name there: `how`. Left out or changed at the install: its header, of which only the description is kept; `agents/openai.yaml`, a setting of Codex. Of pstack itself, `poteto-mode` with its playbooks and the skills that only serve it are not installed. -->

> **In Cortex.** This skill was written by others and stands here as it came, except for what the comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win. In particular:
> - Its folder is `~/.cortex/.dev/library/skill/how/`: "this folder" and every relative path below mean that folder. The other skills it names lie beside it in the library (`../<name>/SKILL.md`), the `principle-*` ones too; `unslop` is the workspace skill of that name. It is shared by every project: read from it, never write into it.
> - `poteto-mode` and its playbooks are not in Cortex, on master's word. A step that names it, or another skill the library does not hold, is skipped. Where the text picks a subagent's model or effort by "the Subagents section of the poteto-mode skill" or by a pstack settings file (`pstack-models`), the subagent runs on your own model; that settings file is never written here.
> - No pull request is opened, merged or landed, no branch is pushed and nothing is installed from this skill. Where its text says "PR", "ship", "merge" or "land", the change is handed to master's review, where every changed file waits.
> - The project's OpenSpec change comes first: this skill is a method inside a piece of work, never a replacement for the change's proposal, design and tasks.

# How

Explore the codebase to answer "how does X work?" questions.

If the scope is ambiguous, state your interpretation and explore. The user can redirect.

## 1. Explain

Spawn one read-only general-purpose subagent that explores and explains in one pass: `Task` with `subagent_type: generalPurpose` and `readonly: true` in Cursor, `Agent` in Claude Code (`subagent_type: general-purpose`), `task` in OpenCode (`subagent_type: general`), `spawn_agent` in Codex. If your harness has no subagent tool, as in Pi without an extension, do the exploring and writing yourself. Give it the user's question and this brief:

> You are writing an architectural explanation for a senior engineer. Explore the codebase and write an explanation that a senior engineer unfamiliar with this area could read and walk away with a solid mental model. They should understand the architecture well enough to start working in it confidently. You have read-only access to the codebase.

## 2. Present

Present the subagent's output. Light edits for clarity or context from the conversation are fine. Do not substantially rewrite it.
