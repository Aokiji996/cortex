---
description: Making a run on a machine and recording it, such as a training job, an evaluation or a data pipeline on a GPU or a remote. This includes reproducing an outside repository up to its published numbers.
---

# experiment

## What it needs

| Entry | Kind | Used for | When |
|---|---|---|---|
| `benchmark-checklist` | skill | Seven questions a measured number must pass: what limits it, whether both sides were tuned, errors, repeat runs, and whether the work happened at all | Before a speedup, a regression or a comparison is reported or acted on |
| `principle-explain-the-number` | skill | The decision written before the run, the limiter named, and what else the number could be measuring ruled out | Before any measured number or eval result is trusted or reported |
| `principle-prove-it-works` | skill | The check against the real artifact, not a proxy or a self-report | After a run or a task, before it is called done |

## Menus it takes in

| Menu | Why |
|---|---|
