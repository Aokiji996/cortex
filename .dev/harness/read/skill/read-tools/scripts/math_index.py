"""Read the math chapters and proposed topics: the vault's, and a project checkout's chapters."""

from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from dataclasses import asdict
from typing import Any
if __package__:
    from . import paths
else:
    import paths

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Entry:
    name: str
    category: str | None
    path: str
    aliases: tuple[str, ...]
    scope: str
    sources: tuple[str, ...]


@dataclass(frozen=True)
class Topic:
    name: str
    scope: str
    source: str


@dataclass(frozen=True)
class Ambiguous:
    name: str
    paths: tuple[str, ...]


def fold(name: str) -> str:
    # Casefold, retain ASCII letters and digits, then drop one trailing s if length exceeds one.
    value = "".join(char for char in name.casefold() if char.isascii() and char.isalnum())
    return value[:-1] if len(value) > 1 and value.endswith("s") else value


def near(a: str, b: str) -> bool:
    # Compare nonempty folded names by containment, then fold words split at spaces or hyphens.
    # Match when shared distinct words are at least half the union.
    left, right = fold(a), fold(b)
    if left and right and (left in right or right in left):
        return True
    wa, wb = words(a), words(b)
    return bool(wa | wb) and len(wa & wb) / len(wa | wb) >= NEAR_SHARE


def name_problem(name: object) -> str | None:
    # Check the existing 60-character English Title Case rule, including its small-word list.
    # Accept letters and digits separated by single spaces or intra-word hyphens.
    # Return the first problem, or None.
    if not isinstance(name, str) or not name:
        return "a name: the concept's common English name in Title Case"
    if len(name) > MAX_NAME:
        return f"{len(name)} characters; at most {MAX_NAME}"
    for i, word in enumerate(name.split(" ")):
        if not WORD_RE.fullmatch(word):
            return "letters, digits, single spaces and hyphens only"
        if word[0].islower() and (i == 0 or word not in SMALL_WORDS):
            return f"Title Case: {word!r} starts with a lower-case letter"
    return None


def read_chapter(path: Path, math_dir: Path, name: str | None = None) -> Entry:
    # Use the filename stem and the path as the vault names it: `name`, the vault's math folder
    # (by default this folder's own name), then the path from math_dir. The relative parent is
    # the category, or None at the math root. Read aliases, scope and sources from the chapter
    # frontmatter using the existing scalar, block-list and inline-list rules.
    front, _ = _parse_frontmatter(path.read_text(encoding="utf-8"))
    def values(field):
        value = front.get(field) or []
        return tuple(value) if isinstance(value, list) else (value,)

    inside = path.relative_to(math_dir)
    category = inside.parent
    return Entry(path.stem, category.as_posix() if category.parts else None,
                 f"{name or math_dir.name}/{inside.as_posix()}", values("aliases"),
                 front.get("scope") or "", values("sources"))


def read_topics(path: Path) -> list[Topic]:
    # Read top-level -, + and * items in file order, accepting optional task boxes.
    # Take the leading bold or wikilink name, else text before the first old separator.
    # Skip empty and overlong names. Separate the scope from the trailing (from …)
    # and extract its source label from plain text, a wikilink or a Markdown link.
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return []
    topics = []
    for line in text.splitlines():
        item = ITEM_RE.match(line.rstrip())
        if not item:
            continue
        body = item["text"]
        match = BOLD_RE.match(body) or LINK_RE.match(body) or PLAIN_RE.match(body)
        name = match["name"].strip()
        if not name or len(name) > MAX_NAME:
            continue
        detail = SEPARATOR_RE.sub("", (match["rest"] or "").strip(), count=1)
        origin = FROM_RE.search(detail)
        source = LABEL_RE.sub(lambda m: m["wiki"] or m["text"] or "", origin["source"]) if origin else ""
        topics.append(Topic(name, FROM_RE.sub("", detail).strip(), source.strip()))
    return topics


@dataclass
class Index:
    chapters: list[Entry]
    topics: list[Topic]
    problems: list[str]

    def exact(self, name: str) -> Entry | Ambiguous | None:
        # Match a folded chapter name or alias. For multiple files return all matching paths.
        key = fold(name)
        return _match(name, [e for e in self.chapters if any(fold(n) == key for n in (e.name, *e.aliases))])

    def topic(self, name: str) -> Topic | None:
        # Return the first topic with the same folded name in file order.
        key = fold(name)
        return next((t for t in self.topics if fold(t.name) == key), None)

    def near(self, name: str) -> list[str]:
        # Compare chapter and topic names with near(), excluding exact name or alias duplicates.
        key = fold(name)
        chapters = [e.name for e in self.chapters
                    if all(fold(n) != key for n in (e.name, *e.aliases)) and near(name, e.name)]
        return chapters + [t.name for t in self.topics if fold(t.name) != key and near(name, t.name)]

    def resolve(self, link: str) -> Entry | Topic | Ambiguous | None:
        # Strip wikilink syntax, heading and display text. For 05-math/ and 07-math/,
        # match the last component against chapter names case-insensitively, then topics.
        # Return all paths for an ambiguous chapter before considering a topic.
        # Dispatch a bare name to bare(). Ignore links to other folders.
        target = link.strip().removeprefix("[[").removesuffix("]]")
        target = target.partition("|")[0].partition("#")[0].strip().removesuffix(".md")
        if "/" not in target:
            return self.bare(target)
        if not target.startswith(("05-math/", "07-math/")):
            return None
        name = target.rsplit("/", 1)[-1]
        key = name.casefold()
        chapter = _match(name, [e for e in self.chapters if e.name.casefold() == key])
        return chapter or next((t for t in self.topics if t.name.casefold() == key), None)

    def bare(self, link: str) -> Entry | Ambiguous | None:
        # Match a bare target case-insensitively against chapter names and aliases only.
        # Return ambiguity with the matching paths instead of choosing a file.
        key = link.strip().casefold()
        return _match(link, [e for e in self.chapters if any(n.casefold() == key for n in (e.name, *e.aliases))])


def load(math_dir: Path | None = None, project_math: Path | None = None) -> Index:
    # On each call walk the vault's math folder (or the supplied fixture) recursively, and with
    # project_math also a checkout's `openspec/math`, whose chapters are named by the place they
    # take in the vault, `05-math/<category>/<Chapter>.md`. A chapter the checkout holds stands
    # for the vault's chapter of the same name: the project holds the work, the vault what is
    # finished. Read every Markdown chapter except the root topics.md, which is read with
    # read_topics. Keep root chapters with category None. Group duplicate names and report all
    # their paths. Include file-read problems in the result. Return this snapshot without writing.
    root = paths.MATH if math_dir is None else math_dir
    topic_file = root / paths.TOPICS.name
    index = Index([], [], [])
    by_name = defaultdict(list)
    found = []
    held = set()
    if project_math is not None:
        for path in sorted(project_math.rglob("*.md")):
            if path.is_file() and path != project_math / paths.TOPICS.name:
                found.append((path, project_math))
                held.add(path.stem.casefold())
    for path in sorted(root.rglob("*.md")):
        if path != topic_file and path.is_file() and path.stem.casefold() not in held:
            found.append((path, root))
    for path, base in sorted(found, key=lambda entry: entry[0].relative_to(entry[1]).as_posix()):
        try:
            chapter = read_chapter(path, base, root.name)
        except (OSError, UnicodeError) as exc:
            index.problems.append(f"{path}: {exc}")
            continue
        index.chapters.append(chapter)
        by_name[chapter.name.casefold()].append(chapter.path)
    for matches in by_name.values():
        if len(matches) > 1:
            index.problems.append("Duplicate chapter name: " + ", ".join(matches))
    try:
        index.topics = read_topics(topic_file)
    except (OSError, UnicodeError) as exc:
        index.problems.append(f"{topic_file}: {exc}")
    return index


def index_lines(index: Index) -> list[str]:
    # Render one line per chapter with its math link, category (explicitly uncategorized
    # at the root), scope and aliases.
    lines = []
    for entry in index.chapters:
        line = f"- [[{entry.path.removesuffix('.md')}]] ({entry.category or 'uncategorized'}): {entry.scope or 'no scope'}"
        if entry.aliases:
            line += "; aliases: " + ", ".join(entry.aliases)
        lines.append(line)
    return lines


def topic_lines(index: Index) -> list[str]:
    # Render one line per topic with its math link and scope. Topics have no category.
    return [f"- [[{paths.MATH.name}/{t.name}]]" + (f": {t.scope}" if t.scope else "") for t in index.topics]


def project_math(start: Path | None = None) -> Path | None:
    # The `openspec/math` of the checkout that holds `start` (by default the folder the script
    # is run from); None outside a checkout.
    top = paths.checkout(Path.cwd() if start is None else start)
    return None if top is None else top / paths.CHAPTERS


def main() -> int:
    # Load once: the vault's chapters and topics, and the chapters of the checkout the script is
    # run from. Emit chapters, topics and problems as one JSON object, or combine index_lines
    # and topic_lines when lines are requested.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--math-dir", type=Path, help="the vault's math folder")
    parser.add_argument("--project", type=Path, help="a checkout of the project; default: the one this is run from")
    parser.add_argument("--lines", action="store_true")
    args = parser.parse_args()
    index = load(args.math_dir, project_math(args.project))
    if args.lines:
        for line in index_lines(index) + topic_lines(index):
            print(line)
    else:
        print(json.dumps(asdict(index), ensure_ascii=False, indent=2))
    return 0


MAX_NAME = 60
# The words Title Case leaves in lower case after the first word.
SMALL_WORDS = frozenset(
    {"a", "an", "and", "as", "at", "by", "for", "from", "in", "into", "of", "on", "or", "the",
     "to", "via", "with"}
)
WORD_RE = re.compile(r"^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$")
NEAR_SHARE = 0.5


def words(name: str) -> set[str]:
    """The folded words of a name, split at spaces and hyphens."""
    return {fold(w) for w in re.split(r"[ -]+", name) if fold(w)}



ITEM_RE = re.compile(r"^[-*+] +(?:\[.\] +)?(?P<text>\S.*)$")
BOLD_RE = re.compile(r"^\*\*(?P<name>[^*]+)\*\*(?P<rest>.*)$")
LINK_RE = re.compile(r"^\[\[(?:(?:05|07)-math/(?:[^/\]|#]+/)*)?(?P<name>[^\]|#]+)[^\]]*\]\](?P<rest>.*)$")
PLAIN_RE = re.compile(r"^(?P<name>.+?)(?P<rest>(?: [—–-] |: | \().*)?$")
SEPARATOR_RE = re.compile(r"^\s*(?:[—–-]|:)\s*")
FROM_RE = re.compile(
    r"\s*\(from (?P<source>\[\[.*\]\]|\[[^\]]*\]\([^()]*\)|[^()]*)\)\s*$"
)
# A link as its reader sees it: a wikilink's display text or target, a Markdown link's text.
LABEL_RE = re.compile(
    r"\[\[(?:[^\]|]*\|)?(?P<wiki>[^\]]*)\]\]|\[(?P<text>[^\]]*)\]\([^()]*\)"
)
KEY_RE = re.compile(r"^([A-Za-z_][\w-]*):[ \t]*(.*)$")
CHAPTER_ITEM_RE = re.compile(r"^[ \t]+-[ \t]+(.*)$")

def _parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    """Returns a chapter's frontmatter (scalars, and lists as block or flow lists) and its
    body; a file without a frontmatter gives ({}, text)."""
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return {}, text
    front: dict[str, Any] = {}
    key = None
    for i, line in enumerate(lines[1:], start=1):
        if line.strip() == "---":
            body = "\n".join(lines[i + 1 :])
            return front, body[1:] if body.startswith("\n") else body
        item = CHAPTER_ITEM_RE.match(line)
        if item and key is not None and isinstance(front.get(key), list):
            front[key].append(_scalar(item.group(1).strip()))
            continue
        found = KEY_RE.match(line)
        if found:
            key, value = found.group(1), found.group(2).strip()
            if value == "":
                front[key] = []
            elif value.startswith("[") and value.endswith("]"):
                front[key] = [
                    _scalar(v.strip()) for v in value[1:-1].split(",") if v.strip()
                ]
            else:
                front[key] = _scalar(value)
    return {}, text


def _scalar(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] == '"':
        try:
            return json.loads(value)
        except ValueError:
            return value[1:-1]
    if len(value) >= 2 and value[0] == value[-1] == "'":
        return value[1:-1].replace("''", "'")
    return value



def _match(name: str, matches: list[Entry]) -> Entry | Ambiguous | None:
    if len(matches) > 1:
        return Ambiguous(name, tuple(entry.path for entry in matches))
    return matches[0] if matches else None


if __name__ == "__main__":
    raise SystemExit(main())
