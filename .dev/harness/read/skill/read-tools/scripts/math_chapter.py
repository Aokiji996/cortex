"""Check a math chapter written at its place in a project, openspec/math/<category>/<Chapter>.md."""

from __future__ import annotations

import argparse
import json
import re

if __package__:
    from . import math_index, paths
else:
    import math_index
    import paths

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from scripts.math_index import Index


@dataclass(frozen=True)
class Chapter:
    name: str
    scope: str
    category: str
    aliases: tuple[str, ...]
    sources: tuple[str, ...]
    body: str


def _line(value):
    return isinstance(value, str) and bool(value.strip()) and value.splitlines() == [value]


def _category_ok(value):
    return (_line(value) and "\\" not in value and ":" not in value
            and not any(ord(char) < 32 for char in value)
            and all(part.strip() == part and part not in ("", ".", "..") for part in value.split("/")))


def check_chapter(chapter: Chapter, index: Index) -> list[str]:
    # Use math_index for name, alias and link checks.
    # Require a nonempty relative category, allowing nested directories. Reject unsafe path
    # components, duplicate chapter names, ambiguous links and collisions with other chapters.
    # Require a nonempty body of at most 60,000 characters without frontmatter or %% markers.
    # Check full chapter paths against the index; recognize a pending topic or the chapter
    # itself. Check at most 20 nonempty aliases of up to 60 characters, unique after folding.
    # Return each problem with its field; an empty list lets the chapter into review.
    errors = []
    issue = math_index.name_problem(chapter.name)
    if issue:
        errors.append("name: " + issue)
    if not _category_ok(chapter.category):
        errors.append("category: expected a folder under openspec/math, such as geometry/projective")
    if not _line(chapter.scope) or len(chapter.scope) > 200:
        errors.append("scope: expected a single line of up to 200 characters")
    if not isinstance(chapter.sources, (tuple, list)) or not all(_line(s) for s in chapter.sources):
        errors.append("sources: expected paper citekeys")
    if issue:
        return errors
    existing = index.exact(chapter.name)
    if existing and (not isinstance(existing, math_index.Entry) or existing.name != chapter.name):
        errors.append("name: conflicts with an existing chapter or alias")
    topic = index.topic(chapter.name)
    if topic and topic.name != chapter.name:
        errors.append(f"name: the indexed topic is {topic.name}")
    if not isinstance(chapter.aliases, (tuple, list)) or len(chapter.aliases) > 20:
        errors.append("aliases: expected a list of at most 20 aliases")
    else:
        seen = set()
        for alias in chapter.aliases:
            if not _line(alias) or len(alias) > 60 or not math_index.fold(alias):
                errors.append("aliases: expected a nonempty name of up to 60 characters")
                continue
            key = math_index.fold(alias)
            owner = index.exact(alias)
            if key in seen or (owner and (not isinstance(owner, math_index.Entry) or owner.name != chapter.name)):
                errors.append(f"aliases: duplicate name {alias}")
            seen.add(key)
    body = chapter.body
    if not isinstance(body, str) or not body.strip() or len(body) > 60_000 or body.lstrip().startswith("---") or "%%" in body:
        errors.append("body: expected chapter text without frontmatter or region markers (up to 60,000 characters)")
        return errors
    for link in re.findall(r"\[\[([^]\n]+)\]\]", body):
        target = link.split("|", 1)[0].split("#", 1)[0].strip().removesuffix(".md")
        if not target.startswith(("05-math/", "07-math/")):
            if index.bare(target):
                errors.append(f"link: use the full chapter path for {target}")
            continue
        if target == f"05-math/{chapter.category}/{chapter.name}":
            continue
        found = index.resolve(target)
        if isinstance(found, math_index.Entry) and target == found.path.removesuffix(".md") and found.name != chapter.name:
            continue
        if isinstance(found, math_index.Topic) and target == f"05-math/{found.name}":
            continue
        errors.append(f"link: unknown or ambiguous chapter path {target}")
    return errors


def render_chapter(chapter: Chapter) -> str:
    # The chapter's file: aliases, source citekeys, scope and written_by: math-distill, then the
    # body. Its category is the folder it lies in.
    lines = ["---"]
    for field, values in (("aliases", chapter.aliases), ("sources", chapter.sources)):
        lines.append(f"{field}:" if values else f"{field}: []")
        lines.extend("  - " + json.dumps(value, ensure_ascii=False) for value in values)
    lines.extend(["scope: " + json.dumps(chapter.scope, ensure_ascii=False), "written_by: math-distill"])
    return "\n".join([*lines, "---", "", chapter.body])


def read_chapter(path: Path, project_math: Path) -> Chapter:
    # A chapter from its file: the name is the file's, the category the folder it lies in under
    # openspec/math, the rest its frontmatter and its body.
    front, body = math_index._parse_frontmatter(path.read_text(encoding="utf-8").replace("\r\n", "\n"))
    def values(field):
        value = front.get(field, [])
        return tuple(value) if isinstance(value, list) else value

    category = path.parent.relative_to(project_math).as_posix()
    return Chapter(path.stem, front.get("scope", ""), "" if category == "." else category,
                   values("aliases"), values("sources"), body)


def check_file(path: Path, math_dir: Path | None = None, project: Path | None = None) -> dict:
    # Check a chapter's file against the vault's chapters and topics and the chapters of the
    # checkout that holds it. `moves` names the place the vault holds a chapter of this name at
    # when that is another one: the merge to the vault moves it, unless master edited it there.
    path = path.absolute()
    project = (project or paths.checkout(path.parent) or path.parent).absolute()
    project_math = project / paths.CHAPTERS
    if path.suffix != ".md" or not path.is_relative_to(project_math):
        raise ValueError(f"A chapter is {paths.CHAPTERS}/<category>/<Chapter>.md in a checkout: {path}")
    chapter = read_chapter(path, project_math)
    errors = check_chapter(chapter, math_index.load(math_dir, project_math))
    place = f"{(math_dir or paths.MATH).name}/{chapter.category}/{chapter.name}.md"
    moves = [entry.path for entry in math_index.load(math_dir).chapters
             if entry.name.casefold() == chapter.name.casefold() and entry.path != place]
    return {"item": path.relative_to(project).as_posix(), "place": place, "errors": errors, "moves": moves}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    check_args = actions.add_parser("check", help="check a chapter's file; exit 1 when an error stands")
    check_args.add_argument("chapter", type=Path, help="the chapter's file, openspec/math/<category>/<Chapter>.md")
    check_args.add_argument("--math-dir", type=Path, help="the vault's math folder")
    check_args.add_argument("--project", type=Path, help="the checkout that holds the file; default: found from the file")
    args = parser.parse_args(argv)
    try:
        result = check_file(args.chapter, args.math_dir, args.project)
    except (KeyError, TypeError, OSError, ValueError) as exc:
        parser.exit(2, f"{exc}\n")
    print(json.dumps(result, ensure_ascii=False))
    return int(bool(result["errors"]))


if __name__ == "__main__":
    raise SystemExit(main())
