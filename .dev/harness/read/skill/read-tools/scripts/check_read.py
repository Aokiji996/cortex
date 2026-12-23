"""Check a paper's read, openspec/papers/<citekey>.md, before it is put in review."""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import asdict
from typing import Any

if __package__:
    from . import math_index, paths
else:
    import math_index
    import paths

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, TypedDict

if TYPE_CHECKING:
    from scripts.math_index import Index


class ProposedTopic(TypedDict):
    name: str
    scope: str


class ReadOutputs(TypedDict):
    text: str
    core_components: str
    ai_score: float
    code_url: str
    project_page: str
    project_url: str
    math_topics: list[ProposedTopic]


@dataclass(frozen=True)
class PaperFacts:
    att_key: str | None
    pages: int | None


@dataclass(frozen=True)
class Problem:
    rule: str
    message: str
    line: int | None = None


@dataclass
class Report:
    errors: list[Problem]
    warnings: list[Problem]


RULE = paths.RULE

MAX_CHARS = 60_000
LINK_RE = re.compile(r"zotero://open-pdf/library/items/([A-Za-z0-9]+)\?page=(\d+)")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
WIKILINK_RE = re.compile(r"(?<!!)\[\[([^\]|#]+)")
CJK_RE = re.compile(r"[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]")
FLOWCHART_RE = re.compile(r"^(flowchart|graph)\b")
CJK_SHARE = 0.02
CORE_LINES = 20
CORE_CHARS = 300
URL_RE = re.compile(r"https?://\S+")
PAGE_LINE = "Project page: "
SCORE_RE = re.compile(r"^\d+(\.\d)?$")
MAX_TOPICS = 10
MAX_SCOPE = 200


HEADING = "## Contents skeleton"
FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
LABEL_RE = re.compile(r"\*\*([^*]+?):\*\*")
# Under an innovation of Core innovations, the line on why the paper makes it and the line on
# where it comes from open with these.
WHY = "- Why:"
FROM = "- From:"
# A `- From:` line holds a chain that ends with this, or opens with NO_SOURCE.
CHAIN_END = "this paper"
NO_SOURCE = "no earlier source found"
# A step of a chain opens with who names it; the last step is this paper's.
LAST_STEP = "This paper:"
REMAINDER = "new here:"
STEP_LEADS = ("Named by ", "Found by the survey", LAST_STEP)
# The form of earlier reads: such a point stood under Motivation.
INSPIRED = "- Inspired by"


def fence_info(line: str) -> str | None:
    """Returns the info word of a fence-opening line ("mermaid"), "" for a bare fence, or None
    for a line that opens no fence."""
    opened = FENCE_RE.match(line)
    return None if opened is None else opened.group(2).strip().split(" ")[0].lower()


def _fenced(lines: list[str], start: int) -> list[str]:
    """Returns the lines of the first fenced block at or after start; it closes only on a fence
    of the same character at least as long, so it may hold shorter fences.

    Raises:
        ValueError: No fence, or no closing fence.
    """
    for i in range(start, len(lines)):
        opened = FENCE_RE.match(lines[i])
        if opened is None:
            continue
        mark = opened.group(1)
        for j in range(i + 1, len(lines)):
            closing = lines[j].strip()
            if closing.startswith(mark[0] * len(mark)) and not closing.strip(mark[0]):
                return lines[i + 1 : j]
        raise ValueError("the skeleton's fenced block is never closed")
    raise ValueError(f"no fenced block under '{HEADING}'")


def core_problem(value: Any) -> str | None:
    """Returns what is wrong with a core components text, or None."""
    if not isinstance(value, str):
        return "the core components as `- ` lines, one component each"
    lines = [line for line in value.replace("\r\n", "\n").split("\n")]
    while lines and not lines[-1].strip():
        lines.pop()
    while lines and not lines[0].strip():
        lines.pop(0)
    if not lines:
        return "at least one `- ` line"
    if len(lines) > CORE_LINES:
        return f"{len(lines)} lines; at most {CORE_LINES}"
    for n, line in enumerate(lines, 1):
        if not line.startswith("- ") or not line[2:].strip():
            return f"line {n} is not a `- ` bullet with text: {line[:60]!r}"
        if len(line) > CORE_CHARS:
            return f"line {n} has {len(line)} characters; at most {CORE_CHARS}"
        if "%%" in line:
            return f"line {n}: %% would break the note's region markers"
    return None


def is_link(value: Any) -> bool:
    """Returns whether a value is one HTTP(S) URL that holds no region marker."""
    return (isinstance(value, str) and "%%" not in value and URL_RE.fullmatch(value) is not None
            and re.match(r"^https?://[^/?#\s]+", value) is not None)


# Sites whose pages are never a paper's project page: a code repository, arXiv, a DOI's address.
NOT_PAGES = {"github.com": "a code repository", "gitlab.com": "a code repository", "arxiv.org": "arXiv",
             "doi.org": "a DOI"}


def not_a_page(link: str) -> str | None:
    """Names the site a link lies on when no page of it is a project page, else None."""
    host = re.sub(r"^https?://([^/?#:]+).*$", r"\1", link).lower()
    return next((what for site, what in NOT_PAGES.items() if host == site or host.endswith("." + site)), None)


def score_text(value: Any) -> str | None:
    """Returns an AI score as the note's line holds it ("7", "7.5"), or None when it is not a
    number from 0 to 10 with at most one decimal."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        text = str(value)
    elif isinstance(value, str):
        text = value.strip()
    else:
        return None
    if text.endswith(".0"):
        text = text[:-2]
    if not SCORE_RE.match(text) or not 0 <= float(text) <= 10:
        return None
    return text


@dataclass
class _Shape:
    """What a walk over the Contents found, outside fenced code.

    Attributes:
        first: The first non-blank line's number, or None.
        headings: (level, text, line) of every heading.
        sections: section name -> [(its heading's line, its body lines as (n, text), its
            fences as (info, first line, line))].
    """

    first: int | None
    headings: list[tuple[int, str, int]]
    sections: dict[str, list[tuple[int, list[tuple[int, str]], list[tuple[str, str, int]]]]]


def _read(lines: list[str]) -> _Shape:
    first = None
    headings: list[tuple[int, str, int]] = []
    sections: dict = {}
    current = None
    fence = None
    for i, line in enumerate(lines, 1):
        if fence is not None:
            if line.strip().startswith(fence) and not line.strip().strip(fence[0]):
                fence = None
            elif current is not None and current[2] and current[2][-1][1] is None:
                info, _, at = current[2][-1]
                if line.strip():
                    current[2][-1] = (info, line.strip(), at)
            continue
        if first is None and line.strip():
            first = i
        opened = FENCE_RE.match(line)
        if opened is not None:
            fence = opened.group(1)
            if current is not None:
                current[2].append((fence_info(line), None, i))
            continue
        heading = HEADING_RE.match(line)
        if heading is not None:
            level, name = len(heading.group(1)), heading.group(2)
            headings.append((level, name, i))
            if level == 3:
                current = (i, [], [])
                sections.setdefault(name, []).append(current)
                continue
        if current is not None:
            current[1].append((i, line))
    for found in sections.values():
        for _head, _body, fences in found:
            fences[:] = [(info, first or "", at) for info, first, at in fences]
    return _Shape(first, headings, sections)


def _block(body: list[tuple[int, str]], label: str, labels: set[str]) -> tuple[int, list[tuple[int, str]]] | None:
    """Returns the line of a section's label and the lines under it up to the section's next
    label, or None when the section has no such label."""
    start = next((i for i, (_, line) in enumerate(body) if label in LABEL_RE.findall(line)), None)
    if start is None:
        return None
    stop = next((i for i in range(start + 1, len(body)) if labels & set(LABEL_RE.findall(body[i][1]))), len(body))
    return body[start][0], body[start + 1:stop]


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip())


def _chain(text: str, steps: list[tuple[int, str]], at: int) -> Problem | None:
    """Returns what is wrong with one `- From:` line and the steps under it, or None."""
    if text.lower().startswith(NO_SOURCE):
        if text[len(NO_SOURCE):].strip(" .;:,"):
            return None
        return Problem("innovation", f"`{FROM} {NO_SOURCE}` names where the survey looked: "
                                     f"`{FROM} {NO_SOURCE}; looked in <where>`", at)
    if "→" not in text or not text.rstrip(" .").endswith(CHAIN_END):
        return Problem("innovation", f"A `{FROM}` line holds the chain from the root to this paper, `<root, year> → "
                                     f"<step, year> → {CHAIN_END}`, or `{NO_SOURCE}; looked in <where>`", at)
    unmarked = next((number for number, step in steps if not step.startswith(STEP_LEADS)), None)
    if unmarked is not None:
        return Problem("innovation", "A step of a chain opens with who names it: `Named by the paper`, `Found by the "
                                     f"survey` or `Named by <work>, not opened`; the last step opens with `{LAST_STEP}`",
                       unmarked)
    if not steps or not steps[-1][1].startswith(LAST_STEP) or REMAINDER not in steps[-1][1].lower():
        return Problem("innovation", f"The steps of a chain end with `- {LAST_STEP} <what is carried over>; "
                                     f"{REMAINDER} <what is really new>`", steps[-1][0] if steps else at)
    return None


def _innovations(body: list[tuple[int, str]], labels: set[str]) -> list[Problem]:
    """Returns what is wrong under a section's Core innovations label: every innovation, a
    top-level bullet, holds under it a `- Why:` line and a `- From:` line, the chain of its
    sources with one bullet per step, or the words that the survey found none."""
    found = _block(body, "Core innovations", labels)
    if found is None:
        return []
    at, block = found
    tops = [i for i, (_, line) in enumerate(block) if line.startswith("- ")]
    if not tops:
        return [Problem("innovation", f"Core innovations holds no `- ` bullet: one per innovation, each with its "
                                      f"`{WHY}` and `{FROM}` lines under it", at)]
    problems = []
    for top, after in zip(tops, tops[1:] + [len(block)]):
        number = block[top][0]
        nested = [(n, line) for n, line in block[top + 1:after] if line.strip() and _indent(line)]
        if not any(line.strip().startswith(WHY) and line.strip()[len(WHY):].strip() for _, line in nested):
            problems.append(Problem("innovation", f"This innovation has no `{WHY} …` line under it: the gap of Motivation "
                                                  "or Baselines it answers, or the step of the Method that needs it", number))
        sources = [i for i, (_, line) in enumerate(nested) if line.strip().startswith(FROM)]
        if not sources:
            problems.append(Problem("innovation", f"This innovation has no `{FROM} …` line under it: the chain of its "
                                                  f"sources from the root to this paper, or `{NO_SOURCE}; looked in "
                                                  "<where>`", number))
        for i in sources:
            line_number, line = nested[i]
            steps = []
            for n, below in nested[i + 1:]:
                if _indent(below) <= _indent(line):
                    break
                if below.strip().startswith("- "):
                    steps.append((n, below.strip()[2:]))
            wrong = _chain(line.strip()[len(FROM):].strip(), steps, line_number)
            if wrong is not None:
                problems.append(wrong)
    return problems


def _moved(body: list[tuple[int, str]], labels: set[str]) -> Problem | None:
    """Returns the warning for a Motivation that still holds `- Inspired by` points, or None."""
    _, block = _block(body, "Motivation", labels) or (None, [])
    late = next((number for number, line in block if line.startswith(INSPIRED)), None)
    if late is None:
        return None
    return Problem("inspiration", f"Motivation holds the original motivation alone: an `{INSPIRED} …` point goes to "
                                  f"Core innovations, into the `{FROM}` chain of the innovation it explains", late)


def _check_links(lines, facts, index, proposed, errors, warnings):
    linked = set()
    page_links = 0
    for number, line in enumerate(lines, 1):
        for url in re.findall(r"zotero://open-pdf/[^\s)>]+", line):
            match = LINK_RE.fullmatch(url)
            if not match or match[1] != facts.att_key:
                errors.append(Problem("link", "Invalid link to this paper's attachment", number))
                continue
            page_links += 1
            page = int(match[2])
            if page < 1 or (facts.pages is not None and page > facts.pages):
                errors.append(Problem("link", f"Page {page} is outside this PDF", number))
        for target in WIKILINK_RE.findall(line):
            target = target.strip()
            if target.startswith(("05-math/", "07-math/")):
                name = target.rsplit("/", 1)[-1]
                found = index.resolve(target)
                if isinstance(found, math_index.Entry):
                    valid = target == found.path.removesuffix(".md")
                else:
                    valid = (not isinstance(found, math_index.Ambiguous)
                             and target == f"05-math/{name}"
                             and ((isinstance(found, math_index.Topic) and found.name == name)
                                  or name in proposed))
                if valid:
                    linked.add(name)
                else:
                    errors.append(Problem("math", f"Unknown or ambiguous math path: {target}", number))
            elif index.bare(target):
                warnings.append(Problem("bare", f"Use the full chapter path for {target}", number))
    if not page_links:
        warnings.append(Problem("links", "No page link to the paper"))
    for name in proposed:
        if name not in linked:
            warnings.append(Problem("topics", f"No link for proposed topic {name}"))


def validate(text: str, skeleton: str, facts: PaperFacts, index: Index,
             proposed: list[str]) -> Report:
    # Extract the fenced Contents skeleton from paper-note. Ignore headings inside fences.
    # Refuse more than 60,000 characters, %% markers, text before the first section,
    # extra/missing/reordered sections and a required diagram without a Mermaid flowchart/graph.
    # Check each Zotero page link against the attachment key and known page range.
    # Compare math targets with the actual index entry path, including nested categories.
    # For pending/proposed names require 05-math/<name>. Flag unknown or ambiguous targets.
    # Warn on missing skeleton labels, an innovation without its why line or its chain of
    # sources, an `Inspired by` point left under Motivation, absent page links, unlinked
    # proposals, bare chapter names/aliases and a CJK share greater than 2 percent. Include
    # line numbers where known.
    errors, warnings = [], []
    if len(text) > MAX_CHARS:
        return Report([Problem("size", "Contents exceeds 60,000 characters")], [])
    lines = text.splitlines()
    for number, line in enumerate(lines, 1):
        if "%%" in line:
            errors.append(Problem("markers", "Region delimiter in Contents", number))
    rules = skeleton.splitlines()
    shape = _read(_fenced(rules, rules.index(HEADING) + 1))
    actual = _read(lines)
    expected = list(shape.sections)
    if not expected:
        raise ValueError("Contents skeleton has no sections")
    if [name for level, name, _ in actual.headings if level == 3] != expected:
        errors.append(Problem("sections", "Expected sections: " + ", ".join(expected)))
    first = next((n for n, line in enumerate(lines, 1) if line.strip()), None)
    if first and lines[first - 1].strip() != "### " + expected[0]:
        errors.append(Problem("sections", "Unexpected text before first section", first))
    for level, title, number in actual.headings:
        if level < 3:
            errors.append(Problem("heading", f"Unexpected heading: {title}", number))
    for name, sections in shape.sections.items():
        _, model_body, model_fences = sections[0]
        model_labels = {label for _, line in model_body for label in LABEL_RE.findall(line)}
        for number, body, fences in actual.sections.get(name, []):
            labels = {label for _, line in body for label in LABEL_RE.findall(line)}
            for _, line in model_body:
                for label in LABEL_RE.findall(line):
                    if label not in labels:
                        warnings.append(Problem("label", f"Missing {label} in {name}", number))
            if any(line.strip().startswith(WHY) for _, line in model_body):
                warnings.extend(_innovations(body, model_labels))
                moved = _moved(body, model_labels)
                if moved is not None:
                    warnings.append(moved)
            if any(info == "mermaid" for info, _, _ in model_fences):
                if not any(info == "mermaid" and FLOWCHART_RE.match(first_line)
                           for info, first_line, _ in fences):
                    errors.append(Problem("mermaid", f"{name} needs a Mermaid flowchart", number))
    _check_links(lines, facts, index, proposed, errors, warnings)
    letters = sum(ch.isalpha() for ch in text)
    if letters and len(CJK_RE.findall(text)) / letters > CJK_SHARE:
        warnings.append(Problem("english", "More than 2% of letters are CJK"))
    return Report(errors, warnings)


def validate_outputs(outputs: ReadOutputs, index: Index) -> Report:
    # Require 1–20 component bullet lines of at most 300 characters and no %%.
    # Require a score from 0 to 10 with at most one decimal, and None or one HTTP(S) URL.
    # The project page, when the read holds one, is one HTTP(S) URL and not the code link.
    # The paper state's project_url is None or one HTTP(S) URL, and agrees with the line: the
    # line's link, or None when there is no line. Outputs without it take the line's value.
    # Check up to ten name/scope pairs with math_index.name_problem, exact, topic and fold.
    # Reject duplicates and alternate spellings of pending topics. A scope is one line,
    # at most 200 characters. Keep near matches available to the reviewer.
    # Reject region delimiters in all values that will be interpolated into the document.
    errors, warnings = [], []
    core = core_problem(outputs.get("core_components"))
    if core:
        errors.append(Problem("core_components", core))
    if score_text(outputs.get("ai_score")) is None:
        errors.append(Problem("ai_score", "Expected 0–10 with at most one decimal place"))
    url = outputs.get("code_url")
    if url != "None" and not is_link(url):
        errors.append(Problem("code_url", "Expected None or an HTTP(S) URL"))
    page = outputs.get("project_page", "")
    if page != "" and not is_link(page):
        errors.append(Problem("project_page", "Expected an HTTP(S) URL; the line is left out when the paper has no project page"))
    elif page and isinstance(url, str) and page.rstrip("/") == url.rstrip("/"):
        errors.append(Problem("project_page", "The project page is not the code repository: that one is code_url, "
                                              "and the line is left out when the paper has no other page"))
    elif page and not_a_page(page):
        errors.append(Problem("project_page", f"A page of {not_a_page(page)} is no project page: the line names the "
                                              "paper's own page, and is left out when the paper has none"))
    project_url = outputs.get("project_url", page or "None")
    if project_url != "None" and not is_link(project_url):
        errors.append(Problem("project_url", "Expected None or an HTTP(S) URL"))
    elif isinstance(page, str) and project_url != (page or "None"):
        errors.append(Problem("project_url", f"The line `{PAGE_LINE}{page}` and `> project_url:: {project_url}` "
                                             f"disagree: project_url is the line's link, `{page}`" if page else
                              f"The read holds no line `{PAGE_LINE}<link>` and its paper state holds "
                              f"`> project_url:: {project_url}`: they disagree. project_url is None when the "
                              "read holds no such line, and the line's link when it does"))
    topics = outputs.get("math_topics", [])
    if not isinstance(topics, list) or len(topics) > MAX_TOPICS:
        errors.append(Problem("math_topics", "Expected a list of at most ten topics"))
        return Report(errors, warnings)
    seen = set()
    for topic in topics:
        name = topic.get("name") if isinstance(topic, dict) else None
        issue = math_index.name_problem(name)
        if issue:
            errors.append(Problem("math_topics", issue))
            continue
        scope = topic.get("scope")
        if (not isinstance(scope, str) or not scope.strip() or len(scope) > MAX_SCOPE
                or scope.splitlines() != [scope] or "%%" in scope):
            errors.append(Problem("math_topics", f"Invalid scope for {name}"))
        key = math_index.fold(name)
        filed = index.topic(name)
        if key in seen or index.exact(name) or (filed and filed.name.casefold() != name.casefold()):
            errors.append(Problem("math_topics", f"Duplicate topic: {name}"))
        seen.add(key)
        near = index.near(name)
        if near:
            warnings.append(Problem("topics", f"{name} is close to: {', '.join(near)}"))
    return Report(errors, warnings)


def check_read(outputs: ReadOutputs, facts: PaperFacts, rule_path: Path, index: Index) -> Report:
    # Read the rule, check the complete payload and combine field and Contents findings.
    # Report malformed fields as errors before treating them as strings or topic lists.
    if not isinstance(outputs, dict):
        return Report([Problem("outputs", "Expected an object")], [])
    report = validate_outputs(outputs, index)
    text = outputs.get("text")
    if not isinstance(text, str):
        report.errors.append(Problem("text", "Expected Contents text"))
        return report
    topics = outputs.get("math_topics", [])
    names = [t["name"] for t in topics if isinstance(t, dict) and isinstance(t.get("name"), str)] if isinstance(topics, list) else []
    contents = validate(text, rule_path.read_text(encoding="utf-8"), facts, index, names)
    return Report(report.errors + contents.errors, report.warnings + contents.warnings)


def check_file(path: Path, rule_path: Path = RULE, math_dir: Path | None = None,
               project: Path | None = None):
    # Check a paper's read as its own file, openspec/papers/<citekey>.md: its format first, then
    # its outputs. The math index is the vault's and the chapters of the checkout that holds the
    # file. Returns the read (None when the file's format is wrong) and the report.
    if __package__:
        from . import write_read
    else:
        import write_read

    try:
        read = write_read.parse_read(path.read_text(encoding="utf-8"))
    except (ValueError, UnicodeError) as exc:
        return None, Report([Problem("file", str(exc))], [])
    project = project or paths.checkout(path.parent)
    index = math_index.load(math_dir, None if project is None else project / paths.CHAPTERS)
    report = check_read(read.outputs, read.facts, rule_path, index)
    # A problem's line is counted in the Contents: name it as the file's line.
    shift = read.contents_line - 1
    report = Report(*([Problem(p.rule, p.message, p.line and p.line + shift) for p in found]
                      for found in (report.errors, report.warnings)))
    # The paper state's status, rate and interesting_rate are master's, set in Obsidian: a read
    # holds the template's values. A read in the old two-line form still passes, and is told the new one.
    for name, (value, line) in read.master.items():
        if value != write_read.MASTER[name]:
            report.errors.append(Problem("paper_state", f"`{name}` is master's, set in Obsidian: a read holds "
                                                        f"`> {name}:: {write_read.MASTER[name]}`, the template's "
                                                        "value, and never another", line))
    if read.old_state:
        report.warnings.append(Problem("paper_state", "`## Paper state` holds the old two lines; it is now written "
                                                      "as the template's block: " + write_read.BLOCK, read.old_state))
    if path.stem != read.citekey:
        report.errors.insert(0, Problem("file", f"The file is named {path.name}, its citekey is {read.citekey}: "
                                                f"a read is openspec/papers/<citekey>.md"))
    return read, report


def main(argv: list[str] | None = None) -> int:
    # Check the read's file against rules/paper-note.md and the math index.
    # Print errors and warnings as JSON; exit 1 on an error. Warnings pass on to the review.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("read", type=Path, help="the read's file, openspec/papers/<citekey>.md")
    parser.add_argument("--rule", type=Path, default=RULE)
    parser.add_argument("--math", type=Path, help="the vault's math folder")
    parser.add_argument("--project", type=Path, help="the checkout that holds the file; default: found from the file")
    args = parser.parse_args(argv)
    try:
        _, result = check_file(args.read, args.rule, args.math, args.project)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.exit(2, f"{exc}\n")
    print(json.dumps(asdict(result), ensure_ascii=False))
    return int(bool(result.errors))


if __name__ == "__main__":
    raise SystemExit(main())
