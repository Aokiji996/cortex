#!/usr/bin/env python3
"""Build the schema "research" of the workspace's preset collection.

Usage: build.py            run by .dev/vendor/sync.sh; it can be run alone at any time

The schema is OpenSpec's own schema "spec-driven", as the submodule .dev/vendor/openspec has it,
with Cortex's additions for a research project put at the end of each artifact's instruction
and into two templates. The stock text is never copied by hand, so a new OpenSpec brings its own
instructions and this script lays the same additions over them.

  additions/<artifact>.md          the end of that artifact's instruction: proposal, specs, design, tasks
  additions/apply.md               the end of the apply instruction
  additions/proposal-template.md   the section "Idea", the first of the proposal's template
  additions/design-template.md     the section "Experiment plan", the last of the design's template

It writes schemas/research/, which nothing else writes.
"""
import os
import re
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
STOCK = os.path.join(os.path.dirname(HERE), "vendor", "openspec", "schemas", "spec-driven")
OUT = os.path.join(HERE, "schemas", "research")
ADD = os.path.join(HERE, "additions")
NAME = "research"
DESCRIPTION = ("The workflow of a Cortex research project - an idea as a proposal, then specs in "
               "four areas (method, code, related, experiments), design with an experiment plan, tasks")


def stop(msg):
    raise SystemExit("build.py: " + msg + "\nNothing was written.")


def block(name, indent):
    text = open(os.path.join(ADD, name)).read().rstrip("\n")
    pad = " " * indent
    return "".join((pad + line if line else "") + "\n" for line in text.split("\n"))


def main():
    path = os.path.join(STOCK, "schema.yaml")
    if not os.path.isfile(path):
        stop(f"{path} is not there; run: git submodule update --init")
    lines = open(path).read().split("\n")
    if lines and lines[-1] == "":
        lines.pop()

    out = []
    artifact = None          # the artifact whose keys are being read
    in_instruction = False
    done = set()
    apply_at = None
    for i, line in enumerate(lines):
        m = re.match(r"  - id: (\S+)\s*$", line)
        if m:
            artifact, in_instruction = m.group(1), False
        elif artifact and line == "    instruction: |":
            in_instruction = True
        elif artifact and in_instruction and re.match(r"    requires:", line):
            # The instruction is the block just above "requires": the addition is its end.
            if artifact in ("proposal", "specs", "design", "tasks"):
                while out and out[-1] == "":
                    out.pop()
                out.append("")
                out.extend(block(artifact + ".md", 6).rstrip("\n").split("\n"))
                done.add(artifact)
            in_instruction = False
        elif line == "apply:":
            artifact, in_instruction = None, False
        elif artifact is None and line == "  instruction: |":
            apply_at = i
        out.append(line)

    missing = {"proposal", "specs", "design", "tasks"} - done
    if missing:
        stop("the stock schema has no instruction followed by requires for: " + ", ".join(sorted(missing)))
    if apply_at is None:
        stop("the stock schema has no apply instruction")
    if any(l and not l.startswith("    ") for l in lines[apply_at + 1:]):
        stop("the stock schema has keys after its apply instruction; this script expects it last")
    while out and out[-1] == "":
        out.pop()
    out.append("")
    out.extend(block("apply.md", 4).rstrip("\n").split("\n"))

    text = "\n".join(out) + "\n"
    text, n1 = re.subn(r"\Aname: spec-driven\n", f"name: {NAME}\n", text)
    # In double quotes, so that no sign in the text is read as YAML.
    text, n2 = re.subn(r"^description: .*$", lambda _: 'description: "' + DESCRIPTION.replace('"', "'") + '"',
                       text, count=1, flags=re.M)
    if n1 != 1 or n2 != 1:
        stop("the stock schema does not start with its name and description")

    templates = {}
    for name in sorted(os.listdir(os.path.join(STOCK, "templates"))):
        templates[name] = open(os.path.join(STOCK, "templates", name)).read()
    for need in ("proposal.md", "design.md"):
        if need not in templates:
            stop(f"the stock schema has no template {need}")
    head, sep, rest = templates["proposal.md"].partition("\n## ")
    if not sep:
        stop("the stock proposal template has no section")
    idea = open(os.path.join(ADD, "proposal-template.md")).read().rstrip("\n")
    templates["proposal.md"] = head.rstrip("\n") + "\n\n" + idea + "\n\n## " + rest
    plan = open(os.path.join(ADD, "design-template.md")).read().rstrip("\n")
    templates["design.md"] = templates["design.md"].rstrip("\n") + "\n\n" + plan + "\n"

    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(os.path.join(OUT, "templates"))
    with open(os.path.join(OUT, "schema.yaml"), "w") as f:
        f.write("# Built by .dev/preset/build.py from OpenSpec's schema spec-driven and additions/. Edit those, never this file.\n")
        f.write(text)
    for name, body in templates.items():
        with open(os.path.join(OUT, "templates", name), "w") as f:
            f.write(body)
    print(f"preset   schema {NAME} built from OpenSpec's spec-driven, {len(done) + 1} instructions and 2 templates extended")


if __name__ == "__main__":
    sys.exit(main())
