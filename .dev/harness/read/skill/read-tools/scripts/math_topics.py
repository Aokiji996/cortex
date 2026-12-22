"""File the math topics a read proposes in the vault's topics file. vault_merge.py calls it."""

from __future__ import annotations

import os
import stat
import tempfile
from urllib.parse import quote

if __package__:
    from . import locks, math_index
else:
    import locks
    import math_index

from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from scripts.check_read import ProposedTopic


def _real(path: Path) -> Path:
    # Windows leaves its long form (\\?\C:\...) on a file that appears while it is looked up.
    return Path(str(path.resolve()).removeprefix("\\\\?\\"))


def _inside(root: Path, path: Path) -> Path:
    root = root.absolute()
    path = path.absolute()
    if not path.is_relative_to(root) or _real(root) != root or _real(path) != path:
        raise ValueError(f"Unsafe path: {path}")
    return path


def _snapshot(path: Path) -> bytes | None:
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def _install(root: Path, path: Path, before: bytes | None, after: bytes) -> bool:
    """Install a complete file while the compared version still stands."""
    path = _inside(root, path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        tmp = Path(handle.name)
        try:
            if before is not None and path.exists():
                os.chmod(tmp, stat.S_IMODE(path.stat().st_mode))
            handle.write(after)
            handle.flush()
            os.fsync(handle.fileno())
            handle.close()
            _inside(root, path)
            if before is None:
                try:
                    os.link(tmp, path)
                except FileExistsError:
                    return False
            elif _snapshot(path) == before:
                os.replace(tmp, path)
            else:
                return False
            return True
        finally:
            handle.close()  # Windows removes no open file
            tmp.unlink(missing_ok=True)


def _validate_topic(topic):
    if not isinstance(topic, dict):
        raise ValueError("Expected a topic with name and scope")
    problem = math_index.name_problem(topic.get("name"))
    if problem:
        raise ValueError(f"name: {problem}")
    scope = topic.get("scope")
    if not isinstance(scope, str) or not scope.strip() or scope.splitlines() != [scope] or len(scope) > 200:
        raise ValueError("scope: expected one nonempty line of up to 200 characters")


def topic_line(topic: ProposedTopic, note: str | None, citekey: str | None) -> str:
    # Format one top-level item: bold name, scope, then the proposing paper as its source.
    # Link the vault-relative note with the citekey as label; percent-encode a Markdown
    # link when the note cannot be a wikilink. A topic with no note and no citekey is master's.
    _validate_topic(topic)
    for value in (note, citekey):
        if value is not None and (not isinstance(value, str) or value.splitlines() != [value]):
            raise ValueError("Expected a single-line note path and citekey")
    source = citekey or ("a read" if note else "master")
    if note:
        if Path(note).is_absolute() or ".." in Path(note).parts:
            raise ValueError("Expected a vault-relative note path")
        if set(note) & set("[]|#^") or set(source) & set("[]|"):
            label = source.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
            source = f"[{label}]({quote(note)})"
        else:
            source = f"[[{note.removesuffix('.md')}|{source}]]"
    return f"- **{topic['name']}** — {topic['scope']} (from {source})"


def file_topics(topics: list[ProposedTopic], math_dir: Path, *, note: str | None,
                citekey: str | None, previously_filed: set[str]) -> list[str]:
    # Validate the names and single-line scopes; use math_index's fold and fresh index.
    # Skip chapters and aliases, existing topic names, repeats in this input and proposals
    # already filed for this paper, so a later merge does not restore an entry master deleted.
    # Keep the first paper's attribution and the input order. Create topics.md if needed.
    # Under the writer lock, append only the new lines to the original bytes. Recheck the
    # snapshot before replacement and recompute on concurrent edits. Return the added names.
    entries = []
    for topic in topics:
        line = topic_line(topic, note, citekey)
        entries.append((topic["name"], line))
    if not entries:
        return []
    math_dir = math_dir.absolute()
    path = _inside(math_dir, math_dir / "topics.md")
    with locks.folder(math_dir):
        for _ in range(3):
            before = _snapshot(path)
            index = math_index.load(math_dir)
            if any(problem.startswith(f"{path}:") for problem in index.problems):
                raise ValueError("Cannot read existing topics.md")
            seen = {math_index.fold(name) for name in previously_filed}
            seen.update(math_index.fold(topic.name) for topic in index.topics)
            for chapter in index.chapters:
                seen.update(math_index.fold(name) for name in (chapter.name, *chapter.aliases))
            added, lines = [], []
            for name, line in entries:
                key = math_index.fold(name)
                if key not in seen:
                    added.append(name)
                    lines.append(line)
                    seen.add(key)
            if not added:
                if _snapshot(path) == before:
                    return []
                continue
            content = b"# Math topics\n\n" if before is None else before
            if content and not content.endswith(b"\n"):
                content += b"\n"
            content += ("\n".join(lines) + "\n").encode()
            if _install(math_dir, path, before, content):
                return added
    raise ValueError("Topics file changed during filing; run the merge again")
