---
description: "Use for \"interrogate\", \"adversarial review\", \"multi-model review\", \"challenge this\", \"stress test this code\", \"find blind spots\", or \"tear this apart\". Adversaries try to break a change or design, and only findings proven by a run survive."
---

<!-- Installed from https://github.com/backnotprop/pstack at commit b504150 (license: MIT, its text is in this folder), the standalone mirror of pstack by Lauren Tan. Its name there: `interrogate`. Left out or changed at the install: its header, of which only the description is kept; `agents/openai.yaml`, a setting of Codex. Of pstack itself, `poteto-mode` with its playbooks and the skills that only serve it are not installed. -->

> **In Cortex.** This skill was written by others and stands here as it came, except for what the comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win. In particular:
> - Its folder is `~/.cortex/.dev/library/skill/interrogate/`: "this folder" and every relative path below mean that folder. The other skills it names lie beside it in the library (`../<name>/SKILL.md`), the `principle-*` ones too; `unslop` is the workspace skill of that name. It is shared by every project: read from it, never write into it.
> - `poteto-mode` and its playbooks are not in Cortex, on master's word. A step that names it, or another skill the library does not hold, is skipped. Where the text picks a subagent's model or effort by "the Subagents section of the poteto-mode skill" or by a pstack settings file (`pstack-models`), the subagent runs on your own model; that settings file is never written here.
> - No pull request is opened, merged or landed, no branch is pushed and nothing is installed from this skill. Where its text says "PR", "ship", "merge" or "land", the change is handed to master's review, where every changed file waits.
> - The project's OpenSpec change comes first: this skill is a method inside a piece of work, never a replacement for the change's proposal, design and tasks.
> - Its adversaries are subagents of your own CLI. A check by an agent of another type (`cc`, `cx`, `ag`) is the coordinator's to ask for, never this skill's.

# Interrogate

Adversaries try to break a change or a design. A finding survives only when a run proves it. Report the findings. Do not apply fixes.

## Frame

The scope is what the user names. Otherwise it is the branch diff from its merge base with the base branch, through the working tree. State the intent with the **in-your-own-words** skill, from the user's message, the commits, and the PR description. Ask the user when the intent is unclear.

## Fan out

Run Phase A steps 3 and 4 and Phase B of the **arena** skill, with four changes. Read the `interrogate reviewers` line in place of `arena runners`. Copy the scope's uncommitted changes into each worktree. Spawn each adversary as a general-purpose subagent (`generalPurpose` in Cursor). In place of the arena task and rationale, give each adversary the scope, the intent, and this brief:

> Break this change. Prove each finding with a run against the real code, such as a failing test, a repro script, or command output that shows the wrong behavior. For a design or plan, run a prototype or probe the current tree. Keep repros in your own worktree. Report each finding with a title, the exact command, the output it printed, and the output the intent requires. Leave out anything you did not run. That covers style, naming, structure, and risks that need a future change to matter. No findings is a valid result.

## Verify

Verify each finding per arena Phase F by rerunning its command. Keep a finding when the output shows the failure and the failure breaks the intent. Drop the rest. Merge findings that share a root cause.

Skip arena Phases C, D, and E. Adversaries find different failures, so the verdict keeps every verified finding, not one adversary's list.

## Output

- **Intent**: the restatement.
- **Findings**: for each verified finding, the command, its output, how it breaks the intent, and the adversaries that found it. Say "no verified findings" when none survive.
- **Dropped**: for each adversary, the count of dropped findings and why.
