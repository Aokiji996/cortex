---
description: Writing, changing or reviewing code. This includes algorithm code, where the math or the numerics must be right, and integrating outside code into ours.
---

# code

## What it needs

| Entry | Kind | Used for | When |
|---|---|---|---|
| `git` | rule | How a change is committed, where a task's work lives, and what is never done to a branch | Always: before the first commit and at every merge or discard |
| `how` | skill | A walkthrough of how a part of the code works: its structure and its flow at run time, and where a thing should live | Before a part that is not known is changed, and when a question is "how does it work" or "where does this belong" |
| `why` | skill | Why code is the way it is, from the record: the commits and discussions that brought it in and changed it, with what the record does not answer | When a design's reason is asked, or before something that looks wrong is changed |
| `teach` | skill | One plain explanation of a change or a part, from `how` and `why`, built up diagram by diagram | When master wants to understand it, not a summary of it |
| `architect` | skill | The types, signatures and module shape of a change, two shapes sketched and one chosen, before code | When a change crosses a function boundary and its shape is not yet fixed |
| `blast-radius` | skill | What a change could break elsewhere, with the one fact its safety rests on proven by a run | Before a change that looks small is handed to review, and when a diff is not trusted |
| `tdd` | skill | A bug fixed test first: the test fails before the fix and passes after it | When a bug has a cheap local test, or master asks for a failing test |
| `interrogate` | skill | A change or a design attacked by several subagents; only a finding a run proves is kept | On a risky or contested change, before it is handed to review |
| `arena` | skill | Several attempts at one piece by subagents, one chosen as the base and the best parts of the others taken in | When one attempt at a design would fix the wrong shape; a race across agent types is the coordinator's |
| `in-your-own-words` | skill | The goal and the problem said back before work starts | When `interrogate` states the intent, or an ask can be read two ways |
| `create-verification-skill` | skill | A skill of the project's own that starts its app, drives it as a user does and keeps the evidence | When a project has no scripted way to prove that its behaviour holds |
| `maintain-verification-skill` | skill | The upkeep of such a skill: every feature read from source and driven once, the drift corrected | When the app changed since its verification skill was written |
| `typescript-best-practices` | skill | The type rules for TypeScript, with examples | Whenever a `.ts` or `.tsx` file is read or changed |
| `technical-writing` | skill | The standard for technical text: one mode per document, plain sentences, one instruction per sentence | When a doc, a README or a commit message is written or reviewed |

## Principles

One short skill per principle, `principle-<name>` in the library, from pstack. The line here says when one applies; read the skill in full before applying it. `poteto-mode`, pstack's own way of working, is not in Cortex.

| Entry | Kind | Group | Applies |
|---|---|---|---|
| `principle-laziness-protocol` | skill | Core | Apply when refactoring, evaluating diff size, or tempted to add abstractions, layers, or signal threading. Bias toward deletion and the smallest change that solves the problem. |
| `principle-foundational-thinking` | skill | Core | Apply before writing logic: choosing core types and data structures, sequencing scaffold-vs-feature work, asking what concurrent actors share. Get the data structures right so downstream code becomes obvious. |
| `principle-redesign-from-first-principles` | skill | Core | Apply when integrating a new requirement into an existing design. |
| `principle-attack-the-premise` | skill | Core | Apply when two or more fixes that share one premise have failed the same gate. Write the premise down and test it directly before you write another fix that assumes it. |
| `principle-subtract-before-you-add` | skill | Core | Apply when sequencing an addition, refactor, or rewrite. Remove dead code, redundant validators, and stub references first, then build on the simpler base. |
| `principle-minimize-reader-load` | skill | Core | Apply when reviewing or shaping code that's hard to trace. Count layers between question and answer, and hidden state in the reader's head; collapse one-caller wrappers and shrink mutable scope. |
| `principle-outcome-oriented-execution` | skill | Core | Apply during planned rewrites and migrations with explicit phase boundaries. Converge on the target architecture; don't preserve smooth intermediate states with throwaway compatibility code. |
| `principle-experience-first` | skill | Core | Apply when product, UX, or feature-scope tradeoffs come up. Choose user delight over implementation convenience; ship fewer polished features over more rough ones. |
| `principle-exhaust-the-design-space` | skill | Core | Apply when facing a novel UI interaction or architectural decision with no precedent in the codebase. Build 2-3 competing prototypes and compare side by side before committing. |
| `principle-build-the-lever` | skill | Core | Apply to any non-trivial work, not just bulk work: edits, migrations, analyses, checks. Build the tool that does it or proves it (codemod, script, generator, or a skill your subagents follow) instead of working by hand. The tool is the artifact a reviewer can rerun. |
| `principle-model-the-domain` | skill | Architecture | Apply when writing stateful logic, or when code branches a lot or repeats a shape assumption across files. |
| `principle-boundary-discipline` | skill | Architecture | Apply when wiring validation, error handling, or framework adapters. Concentrate guards at system boundaries (CLI, config, network, external APIs); trust internal types and keep business logic in pure functions. |
| `principle-type-system-discipline` | skill | Architecture | Apply when designing types, reviewing a function signature, or writing code in any statically-typed language. Make illegal states unrepresentable, brand semantic primitives, parse external data at boundaries, exhaust variants, derive from authoritative schemas. |
| `principle-make-operations-idempotent` | skill | Architecture | Apply when designing commands, lifecycle steps, or processing loops that run amid crashes, restarts, and retries. Converge to the same end state regardless of partial prior runs. |
| `principle-migrate-callers-then-delete-legacy-apis` | skill | Architecture | Apply when introducing a new internal API while old callers still exist. Migrate callers and delete the old API in the same wave instead of preserving compatibility layers. |
| `principle-separate-before-serializing-shared-state` | skill | Architecture | Apply when concurrent actors might write to the same file, branch, key, or state object. Eliminate the sharing first; serialize structurally only when one shared writer is a real invariant. |
| `principle-prove-it-works` | skill | Verification | Apply after completing a task, before declaring done. Verify against the real artifact (run the feature, read the actual value, inspect the diff), not a proxy, self-report, or 'it compiles.' |
| `principle-fix-root-causes` | skill | Verification | Apply when debugging. Trace each symptom back to the first place the system went wrong and fix it there. A guard is a fix only when the state it handles is legitimate. |
| `principle-sequence-verifiable-units` | skill | Verification | Apply to multi-step work (sweeps, migrations, runs of similar edits) and to how you stack commits and PRs. Break work into small units that each end in a verifiable state, check each before the next, and order delivery so the sequence proves itself to a reviewer. |
| `principle-test-behavior-not-implementation` | skill | Verification | Apply when you write, change, or keep a test. Assert what the code's users can observe, so that the test fails when that behavior breaks and keeps passing when only the internals change. |
| `principle-explain-the-number` | skill | Verification | Apply before you measure, and before you trust, report, or act on a number you measured: a speedup, a regression, a throughput, a latency, or an eval result. Find what limits it, and rule out that it measured something other than the work you think. |
| `principle-guard-the-context-window` | skill | Delegation | Apply when context is filling up: large outputs, long files, repeated reads, fan-out planning. Route bulk to subagents; keep summaries in the main thread, not raw payloads. |
| `principle-encode-lessons-in-structure` | skill | Meta | Apply when you catch yourself writing the same instruction a second time, or notice a recurring correction. Encode the rule as a lint, metadata flag, runtime check, or script instead of more text. |

## Menus it takes in

| Menu | Why |
|---|---|
