---
description: "Use only when the user explicitly asks for TDD, a failing test, or a regression test, OR when the bug has an obvious cheap local test target. Skip when the test path is unclear, expensive, integration-heavy, or not requested."
---

<!-- Installed from https://github.com/backnotprop/pstack at commit b504150 (license: MIT, its text is in this folder), the standalone mirror of pstack by Lauren Tan. Its name there: `tdd`. Left out or changed at the install: its header, of which only the description is kept; `agents/openai.yaml`, a setting of Codex. Of pstack itself, `poteto-mode` with its playbooks and the skills that only serve it are not installed. -->

> **In Cortex.** This skill was written by others and stands here as it came, except for what the comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win. In particular:
> - Its folder is `~/.cortex/.dev/library/skill/tdd/`: "this folder" and every relative path below mean that folder. The other skills it names lie beside it in the library (`../<name>/SKILL.md`), the `principle-*` ones too; `unslop` is the workspace skill of that name. It is shared by every project: read from it, never write into it.
> - `poteto-mode` and its playbooks are not in Cortex, on master's word. A step that names it, or another skill the library does not hold, is skipped. Where the text picks a subagent's model or effort by "the Subagents section of the poteto-mode skill" or by a pstack settings file (`pstack-models`), the subagent runs on your own model; that settings file is never written here.
> - No pull request is opened, merged or landed, no branch is pushed and nothing is installed from this skill. Where its text says "PR", "ship", "merge" or "land", the change is handed to master's review, where every changed file waits.
> - The project's OpenSpec change comes first: this skill is a method inside a piece of work, never a replacement for the change's proposal, design and tasks.

# TDD Bug Fix

When fixing a bug with a clear, cheap test path, make the broken behavior executable before changing production code. The goal is a focused regression test that fails before the fix and passes after it.

Do not force a test when it would be impractical. If the available test would require broad harness setup, brittle mocks, slow end-to-end infrastructure, production-only state, vague reproduction steps, or large unrelated fixture churn, skip adding a new test and use the closest useful verification instead.

## Workflow

1. **Understand the bug.** Identify the intended behavior, current behavior, affected path, and smallest observable reproduction.
2. **Choose the narrowest executable check.** Prefer the closest unit, component, integration, or regression test already used for that codepath. If no practical test path is obvious, do not create one from scratch just to satisfy the workflow.
3. **Write the failing test first.** Add the smallest focused test that would have caught the bug. The test should encode intended behavior, not mirror the current implementation.
4. **Run the new test before fixing.** Confirm it fails for the intended reason. If it passes or fails for an unrelated reason, correct the test or reproduction before editing the implementation.
5. **Fix the bug.** Make the smallest production change that satisfies the intended behavior while preserving nearby contracts.
6. **Rerun the regression test.** Confirm the test now passes.

## If a Failing Test Is Impractical

Use the closest executable regression check instead: a targeted script, manual reproduction command, browser automation, snapshot comparison, log assertion, or focused integration check.

Prefer no new test over a bad test. A bad test is one that mostly tests mocks, encodes current implementation details, depends on timing or unrelated global state, needs expensive infrastructure for a small fix, or would be deleted immediately after proving the fix.

## Guardrails

- Do not change tests merely to match a wrong implementation.
- Do not weaken existing assertions unless the expected behavior has genuinely changed and the reason is clear.
- Keep the regression test focused on the bug. Avoid broad fixture churn or unrelated coverage expansion.
- If the bug is flaky, make the test deterministic where possible and document the signal being locked down.
- If the bug exposes a broader class of failures, first land the focused regression path, then consider additional sibling coverage.

## Final Response

Report the evidence, not just the outcome:

- Name the failing-before test or executable check and the failure it produced.
- Name the passing-after test run and any nearby validation performed.
- If failing-before evidence could not be demonstrated, state why and describe the closest regression check used instead.
