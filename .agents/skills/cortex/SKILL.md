---
name: cortex
description: The way into Cortex's shared skills and rules. Use at the start of any piece of work in this workspace or one of its projects (code, an experiment, research, a paper, a page or slides) to find what the work needs, and whenever you wonder whether Cortex has a skill for something.
---

# Cortex

Cortex keeps its shared skills and rules in one library and routes to them by menus, one menu
per kind of work. Nothing of the library is loaded by itself: you take what a menu names, when
the work needs it.

## The menus

A menu is the file `~/.cortex/.dev/menu/<menu>.md`. The folder is the source: a
menu added there counts, whether this table names it or not.

| Menu | For |
|---|---|
| `code` | Writing, changing or reviewing code, algorithm code and the integration of outside code included |
| `experiment` | Making a run on a machine and recording it: a training job, an evaluation, a data pipeline, the reproduction of an outside repository |
| `research` | Finding out and judging: looking up what is known, surveying a field, reading sources, weighing evidence |
| `academic-writing` | Writing or revising a paper: its parts, figures, citations, its review and its rebuttal |
| `web-design` | Designing or building a web page or an interface |
| `magic-present` | Designing a presentation as an HTML page or as slides |

## How to use them

1. Pick the menus that match the work. A piece of work may match more than one.
2. Read each menu you picked. Its table gives every entry, what it is used for and when.
3. Take only the entries the work needs now, and read each in full before applying it:
   - a skill is `~/.cortex/.dev/library/skill/<entry>/SKILL.md`;
   - a rule is `~/.cortex/.dev/library/rules/<entry>.md`.
4. An entry whose folder is not there is not in this copy of Cortex: go on without it.
5. Come back to the menu when the work turns to something else.

## What holds for all of them

- The library is shared by every project: read from it and run its scripts from it, never
  write into it.
- A skill written by others carries a note "In Cortex" at its top. Where the note and the
  skill's own text differ, the note wins.
- In a project, OpenSpec comes first: the skill `openspec` and the project's `openspec/`
  folder say what is being worked on. A library skill is a method inside a piece of work,
  never a replacement for the change's proposal, design and tasks.
- Every file a piece of work changes waits for master's review.
