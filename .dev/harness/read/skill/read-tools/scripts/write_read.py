"""A paper's read as its own file, openspec/papers/<citekey>.md: its format, and the frame a read starts from."""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass, field

if __package__:
    from . import check_read, paths
else:
    import check_read
    import paths

from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from scripts.check_read import PaperFacts, ReadOutputs


# The file's sections, in their order. The last one is left out when a read proposes no topic.
SECTIONS = ("Core components", "Contents", "Paper state", "Math topics")
# The one line that may stand between the title and the first section, when the paper has a project page.
PAGE = check_read.PAGE_LINE
PAGE_RE = re.compile(r"^\s*project\s*page\s*:", re.I)
FRONT = ("citekey", "item_key", "attachment_key", "pages")
# The paper state is the block of the vault's template, character for character: these six
# fields in this order, each `> <name>:: <value>`, between two `%%` lines. The first three are
# master's, set in Obsidian: a read holds them with the template's values and no other. The
# last, project_url, is the link of the project page's line, or None when the read holds none.
MASTER = {"status": "no read", "rate": "0", "interesting_rate": "0"}
STATE = (*MASTER, "ai_score", "code_url", "project_url")
# The form of earlier reads: the read's two fields alone, as `- <name>: <value>` lines. It holds
# no project_url: the project page's line alone says it.
OLD_STATE = ("ai_score", "code_url")
KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:+-]*$")
TOPIC_RE = re.compile(r"^- ([^:]+): (.+)$")


@dataclass(frozen=True)
class Read:
    citekey: str
    item_key: str
    title: str
    facts: PaperFacts
    outputs: ReadOutputs
    contents_line: int = 1  # the file's line that the first line of the Contents stands on
    # Master's fields as the paper state holds them, each with its line; none in the old form.
    master: dict[str, tuple[str, int]] = field(default_factory=dict)
    old_state: int = 0  # the line of `## Paper state` when it holds the old two lines


def state_block(ai_score, code_url, project_url="None") -> str:
    # The paper state as the read holds it: the template's block, master's fields at their defaults.
    values = {**MASTER, "ai_score": ai_score, "code_url": code_url, "project_url": project_url}
    return "\n".join(["%%", *(f"> {name}:: {values[name]}" for name in STATE), "%%"])


def render_read(read: Read) -> str:
    # The whole file: the frontmatter with the paper's keys, the title, the project page's line
    # when the paper has one, then the sections. The one value project_page fills both the line
    # and the block's project_url, None when the paper has no page.
    outputs = read.outputs
    score = check_read.score_text(outputs["ai_score"])
    head = (f"---\ncitekey: {read.citekey}\nitem_key: {read.item_key}\n"
            f"attachment_key: {read.facts.att_key}\npages: {read.facts.pages}\n---\n# {read.title}")
    if outputs.get("project_page"):
        head += f"\n\n{PAGE}{outputs['project_page']}"
    parts = [head, "## Core components", outputs["core_components"].strip("\n"),
             "## Contents", outputs["text"].strip("\n"),
             "## Paper state", state_block(outputs["ai_score"] if score is None else score, outputs["code_url"],
                                           outputs.get("project_page") or "None")]
    if outputs.get("math_topics"):
        parts.extend(["## Math topics", "\n".join(f"- {t['name']}: {t['scope']}" for t in outputs["math_topics"])])
    return "\n\n".join(parts) + "\n"


def frame(citekey: str, item_key: str, att_key: str, pages: int, title: str) -> str:
    # The file a read starts from: the paper's keys, its title and the empty sections. It holds
    # no project page's line, so its project_url is None: the reader writes both only for a page
    # it opened.
    return (f"---\ncitekey: {citekey}\nitem_key: {item_key}\nattachment_key: {att_key}\npages: {pages}\n---\n"
            f"# {title}\n\n## Core components\n\n## Contents\n\n### Problem\n\n### Method\n\n"
            f"## Paper state\n\n{state_block('0', 'None')}\n")


def _state(lines, at):
    # The values of `## Paper state`, whose stripped body is lines and whose first line is the
    # file's line at: the template's block, or the old two lines. Returns each value with its
    # line, by name, and whether they stand in the old form.
    if lines and lines[0].startswith("- "):
        values = {}
        for number, (name, line) in enumerate(zip(OLD_STATE, lines), at):
            if not line.startswith(f"- {name}: ") or not line[len(name) + 4:].strip():
                break
            values[name] = (line[len(name) + 4:].strip(), number)
        if len(lines) == len(OLD_STATE) == len(values):
            return values, True
        raise ValueError(f"line {at}: `## Paper state` in the old form holds exactly the two lines "
                         "`- ai_score: <0-10>` and `- code_url: <the link, or None>`; it is now written "
                         "as the template's block: " + BLOCK)
    expected = ["%%", *(f"> {name}:: " for name in STATE), "%%"]
    values = {}
    for number, (want, line) in enumerate(zip(expected, lines), at):
        line = line.rstrip()
        value = line[len(want):]
        if line == want == "%%" or (want != "%%" and line.startswith(want) and value and value == value.strip()):
            if want != "%%":
                values[want[2:-3]] = (value, number)
            continue
        raise ValueError(f"line {number}: expected `{want}{'<value>' if want != '%%' else ''}`; "
                         "`## Paper state` holds exactly the template's block: " + BLOCK)
    if len(lines) != len(expected):
        raise ValueError(f"line {at + min(len(lines), len(expected))}: `## Paper state` holds exactly the "
                         "template's block: " + BLOCK)
    return values, False


# The block as the messages show it.
BLOCK = " ".join(f"`{line}`" for line in state_block("<0-10>", "<the link, or None>",
                                                     "<the project page's link, or None>").split("\n"))


def _strip(lines):
    while lines and not lines[0].strip():
        lines = lines[1:]
    while lines and not lines[-1].strip():
        lines = lines[:-1]
    return lines


def _front(lines):
    if not lines or lines[0].strip() != "---":
        raise ValueError("line 1: the file starts with a frontmatter (`---`) that holds " + ", ".join(FRONT))
    front = {}
    for number, line in enumerate(lines[1:], 2):
        if line.strip() == "---":
            return front, number
        key, sep, value = line.partition(":")
        if not sep or key.strip() in front:
            raise ValueError(f"line {number}: expected one `name: value` line per name in the frontmatter")
        front[key.strip()] = value.strip().strip("'\"")
    raise ValueError("the frontmatter is never closed")


def parse_read(text: str) -> Read:
    # Read the file back into the paper's keys and the outputs of a read. A `## ` heading
    # outside a fenced block opens a section; the Contents hold no heading above `### `.
    # Between the title and the first section only the line `Project page: <link>` may stand,
    # once: its link is the output `project_page`, empty when the line is not there. The block's
    # project_url is the output `project_url`; a read of the old form holds none, and takes the
    # line's link, or None.
    # Raises ValueError that names the line and what is expected there.
    lines = text.replace("\r\n", "\n").split("\n")
    front, end = _front(lines)
    missing = [name for name in FRONT if not front.get(name)]
    if missing or set(front) - set(FRONT):
        raise ValueError("the frontmatter holds exactly " + ", ".join(FRONT)
                         + (": missing " + ", ".join(missing) if missing else ""))
    if not KEY_RE.match(front["citekey"]) or not KEY_RE.match(front["item_key"]) or not KEY_RE.match(front["attachment_key"]):
        raise ValueError("citekey, item_key and attachment_key are keys as Zotero gives them, with no space")
    if not front["pages"].isdigit() or int(front["pages"]) < 1:
        raise ValueError("pages is the number of pages of the PDF")

    title, page, heads, fence = None, None, [], None
    only = f"only the line `{PAGE}<link>` may stand there"
    for number in range(end + 1, len(lines) + 1):
        line = lines[number - 1]
        if fence is not None:
            if line.strip().startswith(fence) and not line.strip().strip(fence[0]):
                fence = None
            continue
        opened = check_read.FENCE_RE.match(line)
        if opened is not None:
            if title is None or not heads:
                raise ValueError(f"line {number}: unexpected text before `## {SECTIONS[0]}`; {only}")
            fence = opened.group(1)
            continue
        heading = check_read.HEADING_RE.match(line)
        if title is None:
            if not line.strip():
                continue
            if PAGE_RE.match(line):
                raise ValueError(f"line {number}: the line `{PAGE}<link>` stands below the title, "
                                 f"right before `## {SECTIONS[0]}`")
            if heading is None or len(heading.group(1)) != 1 or not heading.group(2):
                raise ValueError(f"line {number}: expected `# <the paper's title>` right after the frontmatter")
            title = heading.group(2)
        elif heading is not None and len(heading.group(1)) == 2:
            heads.append((heading.group(2), number))
        elif heading is not None and len(heading.group(1)) == 1:
            raise ValueError(f"line {number}: a second `# ` heading; the title stands once")
        elif not heads and line.strip():
            if not PAGE_RE.match(line):
                raise ValueError(f"line {number}: unexpected text before `## {SECTIONS[0]}`; {only}")
            if page is not None:
                raise ValueError(f"line {number}: a second `{PAGE.strip()}` line; the line stands once")
            if not line.startswith(PAGE) or not line[len(PAGE):].strip():
                raise ValueError(f"line {number}: expected exactly `{PAGE}<link>`; the line is left out "
                                 "when the paper has no project page")
            page = line[len(PAGE):].strip()
    if title is None:
        raise ValueError("expected `# <the paper's title>` right after the frontmatter")
    names = [name for name, _ in heads]
    if names not in (list(SECTIONS), list(SECTIONS[:3])):
        raise ValueError("expected the sections " + ", ".join(f"`## {name}`" for name in SECTIONS)
                         + " in this order (the last one only when topics are proposed); found: "
                         + (", ".join(f"`## {name}` (line {number})" for name, number in heads) or "none"))
    bodies = {}
    for (name, start), stop in zip(heads, [number for _, number in heads[1:]] + [len(lines) + 1]):
        bodies[name] = (_strip(lines[start:stop - 1]), start)
    below = lines[heads[1][1]:heads[2][1] - 1]
    contents_line = heads[1][1] + 1 + next((i for i, line in enumerate(below) if line.strip()), 0)

    state, at = bodies["Paper state"]
    fields, old = _state(state, at + 1 + next((i for i, line in enumerate(lines[at:]) if line.strip()), 0))
    topics = []
    for line in bodies.get("Math topics", ([], 0))[0]:
        found = TOPIC_RE.match(line)
        if found is None:
            raise ValueError(f"`## Math topics` holds one `- <Name>: <scope>` line per topic; found: {line[:60]!r}")
        topics.append({"name": found.group(1), "scope": found.group(2)})
    if "Math topics" in bodies and not topics:
        raise ValueError("`## Math topics` is left out when the read proposes no topic")
    outputs = {"text": "\n".join(bodies["Contents"][0]), "core_components": "\n".join(bodies["Core components"][0]),
               "ai_score": fields["ai_score"][0], "code_url": fields["code_url"][0], "project_page": page or "",
               "project_url": fields["project_url"][0] if "project_url" in fields else page or "None",
               "math_topics": topics}
    facts = check_read.PaperFacts(front["attachment_key"], int(front["pages"]))
    return Read(front["citekey"], front["item_key"], title, facts, outputs, contents_line,
                {name: fields[name] for name in MASTER if name in fields}, at if old else 0)


def new(citekey: str, item_key: str, att_key: str, pages: int, title: str, project: Path) -> dict:
    # Write the frame of a paper's read into a checkout. A read that is there is left as it is.
    if not (project / paths.DOCS).is_dir():
        raise ValueError(f"{project} is no checkout of a project: it holds no {paths.DOCS} folder")
    if (project / ".git").is_dir():
        raise ValueError(f"{project} is the project's main checkout: a read is written in its worktree")
    text = frame(citekey, item_key, att_key, pages, " ".join(title.split()))
    parse_read(text)
    path = project / paths.READS / f"{citekey}.md"
    answer = {"file": str(path), "item": f"{paths.READS}/{citekey}.md"}
    if path.exists():
        return {"state": "there", **answer}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")
    return {"state": "made", **answer}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    new_args = actions.add_parser("new", help="write the frame of a paper's read")
    new_args.add_argument("--citekey", required=True)
    new_args.add_argument("--key", required=True, help="the paper's key in Zotero")
    new_args.add_argument("--att-key", required=True, help="the key of its PDF attachment")
    new_args.add_argument("--pages", required=True, type=int, help="the PDF's number of pages")
    new_args.add_argument("--title", required=True)
    new_args.add_argument("--project", type=Path, help="the worktree; default: the one this is run from")
    args = parser.parse_args(argv)
    try:
        project = args.project or paths.checkout(Path.cwd())
        if project is None:
            raise ValueError("run it inside the worktree, or name it with --project")
        result = new(args.citekey, args.key, args.att_key, args.pages, args.title, project)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
