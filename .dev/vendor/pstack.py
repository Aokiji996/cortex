#!/usr/bin/env python3
"""Write the pstack skills Cortex takes into the library, from the submodule .dev/vendor/pstack.

Usage: pstack.py            run by sync.sh; it can be run alone at any time

The submodule stays as upstream has it. Each skill taken is written to
.dev/library/skill/<name>/ as upstream's text under a note of Cortex's own, in the form every
outside skill of the library has. A library folder is replaced only when it is one this script
wrote before. What is taken is the list below; everything else of pstack stays out, `poteto-mode`
and its playbooks first of all, on master's word (2026-12-20).
"""
import os
import re
import shutil
import subprocess
import sys

DEV = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(DEV, "vendor", "pstack")
LIB = os.path.join(DEV, "library", "skill")
URL = "https://github.com/backnotprop/pstack"
MARK = f"<!-- Installed from {URL} at commit "

SKILLS = [
    "how", "why", "teach", "architect", "arena", "interrogate", "in-your-own-words",
    "blast-radius", "tdd", "create-verification-skill", "maintain-verification-skill",
    "typescript-best-practices", "technical-writing", "benchmark-checklist",
]

# A principle upstream adds is not taken by itself: it is reported, and master decides.
PRINCIPLES = [
    "attack-the-premise", "boundary-discipline", "build-the-lever", "encode-lessons-in-structure",
    "exhaust-the-design-space", "experience-first", "explain-the-number", "fix-root-causes",
    "foundational-thinking", "guard-the-context-window", "laziness-protocol",
    "make-operations-idempotent", "migrate-callers-then-delete-legacy-apis", "minimize-reader-load",
    "model-the-domain", "outcome-oriented-execution", "prove-it-works",
    "redesign-from-first-principles", "separate-before-serializing-shared-state",
    "sequence-verifiable-units", "subtract-before-you-add", "test-behavior-not-implementation",
    "type-system-discipline",
]

# Left out on purpose, so a later run does not report them as new.
LEFT_OUT = [
    "poteto-mode", "poteto-help", "setup-pstack", "figure-it-out", "no-prose", "automate-me",
    "principle-never-block-on-the-human", "swarm", "no-comments", "show-me-your-work",
    "statechart", "create-formal-verification-skill", "maintain-formal-verification-skill",
    "make-bot-ui", "ketchup", "ketchup-video", "recall", "reflect", "correct", "reframe",
    "sharpen", "bro", "unslop",
]

EXTRA = {
    "arena": "> - Its candidates and its judge are subagents of your own CLI. A race across agent types (`cc`, `cx`, `ag`) is the coordinator's to start, never this skill's.",
    "interrogate": "> - Its adversaries are subagents of your own CLI. A check by an agent of another type (`cc`, `cx`, `ag`) is the coordinator's to ask for, never this skill's.",
    "create-verification-skill": "> - The skill it generates (`verify-<app>`) is written into the project's own repository and is a changed file like any other: it waits for master.",
    "maintain-verification-skill": "> - Its \"one PR of proven corrections\" is one set of changes handed to master's review.",
}


def split(text):
    m = re.match(r"---\n(.*?)\n---\n", text, re.S)
    if not m:
        raise SystemExit("pstack.py: a SKILL.md without a header")
    desc = next(l for l in m.group(1).split("\n") if l.startswith("description:"))
    return desc, text[m.end():].lstrip("\n")


def main():
    if not os.path.isdir(os.path.join(SRC, "skills")):
        raise SystemExit(f"pstack.py: {SRC}/skills is not there; run: git submodule update --init")
    commit = subprocess.run(["git", "-C", SRC, "rev-parse", "--short=7", "HEAD"],
                            check=True, capture_output=True, text=True).stdout.strip()
    names = SKILLS + ["principle-" + p for p in PRINCIPLES]
    upstream = sorted(os.listdir(os.path.join(SRC, "skills")))

    missing = [n for n in names if n not in upstream]
    if missing:
        raise SystemExit("pstack.py: upstream no longer has: " + ", ".join(missing)
                         + "\nNothing was written. Take them out of this script's list, and out of the menus.")

    for name in names:
        dst = os.path.join(LIB, name)
        skill = os.path.join(dst, "SKILL.md")
        if os.path.exists(dst):
            if not (os.path.isfile(skill) and MARK in open(skill).read(2000)):
                raise SystemExit(f"pstack.py: {dst} is there and is not from pstack; nothing more was written")
            shutil.rmtree(dst)
        src = os.path.join(SRC, "skills", name)
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns("agents"))
        shutil.copy(os.path.join(SRC, "LICENSE"), os.path.join(dst, "LICENSE"))
        desc, body = split(open(os.path.join(src, "SKILL.md")).read())
        folder = dst + "/"
        comment = (f"{MARK}{commit} (license: MIT, its text is in this folder), the standalone "
                   f"mirror of pstack by Lauren Tan. Its name there: `{name}`. Left out or changed at the install: its header, "
                   f"of which only the description is kept; `agents/openai.yaml`, a setting of Codex. Of pstack itself, "
                   f"`poteto-mode` with its playbooks and the skills that only serve it are not installed. -->")
        if name.startswith("principle-"):
            note = (f"> **In Cortex.** One of pstack's principles, written by others and standing here as it came, except for what the "
                    f"comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win: every changed file "
                    f"waits for master's review, and a question to master is asked, not skipped. Its folder is `{folder}`; the skills "
                    f"it names lie beside it in the library.")
        else:
            lines = [
                "> **In Cortex.** This skill was written by others and stands here as it came, except for what the comment above names. Where it and Cortex's rules differ, Cortex's rules and your role win. In particular:",
                f"> - Its folder is `{folder}`: \"this folder\" and every relative path below mean that folder. The other skills it names lie beside it in the library (`../<name>/SKILL.md`), the `principle-*` ones too; `unslop` is the workspace skill of that name. It is shared by every project: read from it, never write into it.",
                "> - `poteto-mode` and its playbooks are not in Cortex, on master's word. A step that names it, or another skill the library does not hold, is skipped. Where the text picks a subagent's model or effort by \"the Subagents section of the poteto-mode skill\" or by a pstack settings file (`pstack-models`), the subagent runs on your own model; that settings file is never written here.",
                "> - No pull request is opened, merged or landed, no branch is pushed and nothing is installed from this skill. Where its text says \"PR\", \"ship\", \"merge\" or \"land\", the change is handed to master's review, where every changed file waits.",
                "> - The project's OpenSpec change comes first: this skill is a method inside a piece of work, never a replacement for the change's proposal, design and tasks.",
            ]
            if name in EXTRA:
                lines.append(EXTRA[name])
            note = "\n".join(lines)
        with open(skill, "w") as f:
            f.write(f"---\n{desc}\n---\n\n{comment}\n\n{note}\n\n{body}")

    new = [n for n in upstream if n not in names and n not in LEFT_OUT]
    print(f"pstack   {len(SKILLS)} skills and {len(PRINCIPLES)} principles written from commit {commit}")
    if new:
        print("pstack   new upstream, not taken (master decides): " + ", ".join(new))


if __name__ == "__main__":
    sys.exit(main())
