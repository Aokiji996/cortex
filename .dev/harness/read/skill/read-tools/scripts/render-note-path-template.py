"""Render the Aokiji plugin's note and image path templates."""

from __future__ import annotations

if __package__:
    from . import paths
else:
    import paths

import argparse
import collections
import datetime
import difflib
import json
import os
import posixpath
import re
import shlex
import sys
import tempfile
import unicodedata
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable


TABLE_PATH = paths.VENUE_TABLE
PLUGIN_DATA = Path(".obsidian/plugins/obsidian-zotero-desktop-connector/data.json")
FORMAT_NAME = "Aokiji"
NOTE_DIR = paths.in_vault(paths.PAPERS)
IMAGE_DIR = paths.in_vault(paths.PARSES)
LEGACY_FIELDS = ("publicationTitle", "repository", "publisher", "itemType")
TEMPLATE_KEYS = ("outputPathTemplate", "imageOutputPathTemplate")
# Characters the templates turn into "-" in the venue and the title, as they do today.
PATH_UNSAFE = ("/", "／", "\\", ":")
# What the plugin's `format` filter returns for an item without a date (main.js, `cO`).
DATE_ERROR = "Error: `format` can only be applied to dates. Tried for format object"
# The Extra line the venue resolution writes, e.g. "Venue: CVPR 2024": venue, then year.
# The templates match it with this JavaScript regex (flag m: any line of Extra).
VENUE_LINE_JS = r"^Venue: (.+) ([0-9]{4})$"
ZOTERO_URL = "http://127.0.0.1:23119"
VENUE_LINE_SOURCE = "Venue line"
# The preview counts a kept venue longer than this as long.
LONG_VENUE = 20

_FIELD = re.compile(r"[A-Za-z][A-Za-z0-9]*")
# Text the templates write literally (abbreviations, the undated placeholder): no Nunjucks
# syntax, nothing the plugin rewrites in a path, no space at either end.
_LITERAL = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9 .-]*[A-Za-z0-9.])?")
_PHRASE = re.compile(r"[a-z0-9]+(?: [a-z0-9]+)*\*?")
# VENUE_LINE_JS under JavaScript's multiline semantics: lines end at \n, \r, U+2028 and
# U+2029, and "." matches anything but those.
_JS_EOL = "\n\r\u2028\u2029"
_VENUE_LINE = re.compile(
    rf"(?:^|(?<=[\r\u2028\u2029]))Venue: ([^{_JS_EOL}]+) ([0-9]{{4}})(?=[{_JS_EOL}]|\Z)",
    re.MULTILINE,
)
# The templates' replace chain, one filter per PATH_UNSAFE character.
_REPLACE_CHAIN = "".join(
    f" | replace({json.dumps(char, ensure_ascii=False)}, \"-\")" for char in PATH_UNSAFE
)
# JavaScript's \s and trim() set; Python's differs (it lacks U+FEFF, for one).
_JS_SPACE = (
    "\t\n\v\f\r \u00a0\u1680"
    + "".join(chr(c) for c in range(0x2000, 0x200B))
    + "\u2028\u2029\u202f\u205f\u3000\ufeff"
)
_JS_SPACE_RUN = "[" + re.escape(_JS_SPACE) + "]*"


@dataclass(frozen=True)
class Rule:
    """One abbreviation and the keyword alternatives that select it.

    Attributes:
        abbrev: The text written into the file name, e.g. "CVPRW".
        alternatives: Each alternative is a tuple of phrases that must all occur in the
            venue; the rule matches when any alternative does. A phrase is lowercase
            [a-z0-9] words separated by single spaces, matched as whole words; a trailing
            "*" lets its last word continue ("workshop*" also matches "workshops").
    """

    abbrev: str
    alternatives: tuple[tuple[str, ...], ...]


@dataclass(frozen=True)
class VenueTable:
    """The parsed venue table.

    Attributes:
        undated: What a dateless item shows in the year and month slots; None keeps the
            plugin's own error text, as today.
        fields: Zotero fields tried in order for the raw venue when the item has no
            Venue line; the last is `itemType`.
        rules: Abbreviation rules in precedence order; the first match wins.
    """

    undated: str | None
    fields: tuple[str, ...]
    rules: tuple[Rule, ...]


def default_vault_root() -> Path:
    # Use the vault declared in paths.
    return paths.VAULT


def load_table(path: Path = TABLE_PATH) -> VenueTable:
    # Validate the ordered venue rules, field precedence and undated fallback in the shared table.
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    undated = data.get("undated")
    if undated is not None and not (isinstance(undated, str) and _LITERAL.fullmatch(undated)):
        raise ValueError(f"undated must be null or plain text, got {undated!r}")
    fields = data.get("fields")
    # itemType is always set, so ending on it means the venue is never empty.
    if (
        not isinstance(fields, list)
        or not fields
        or fields[-1] != "itemType"
        or len(set(fields)) != len(fields)
        or not all(isinstance(f, str) and _FIELD.fullmatch(f) for f in fields)
    ):
        raise ValueError(f"fields must be distinct field names ending in itemType: {fields!r}")
    rules = []
    seen = set()
    for row in data.get("venues") or []:
        abbrev = row.get("abbrev")
        if not isinstance(abbrev, str) or not _LITERAL.fullmatch(abbrev):
            raise ValueError(f"abbrev must be plain text: {abbrev!r}")
        if abbrev in seen:
            raise ValueError(f"abbrev listed twice: {abbrev}")
        seen.add(abbrev)
        alternatives = []
        for alternative in row.get("match") or []:
            phrases = tuple(alternative.split(" + "))
            # A phrase outside the normalized alphabet could never match.
            bad = [p for p in phrases if not _PHRASE.fullmatch(p)]
            if bad:
                raise ValueError(f"{abbrev}: phrase not in normalized form: {bad!r}")
            alternatives.append(phrases)
        if not alternatives:
            raise ValueError(f"{abbrev}: no match strings")
        rules.append(Rule(abbrev, tuple(alternatives)))
    return VenueTable(undated, tuple(fields), tuple(rules))


def normalize(text: str) -> str:
    # Normalize accents, punctuation and whitespace into the venue table's matching alphabet.
    # The template does the same with `lower`, `replace(r/[^a-z0-9]+/g, " ")` and `~`.
    return " " + re.sub(r"[^a-z0-9]+", " ", text.lower()) + " "


def phrase_in(phrase: str, key: str) -> bool:
    # Match whole-word phrases, allowing a continuing last word for a trailing wildcard.
    # The template emits the identical substring test with the `in` operator.
    if phrase.endswith("*"):
        return " " + phrase[:-1] in key
    return " " + phrase + " " in key


def abbreviate(raw: str, rules: tuple[Rule, ...]) -> str | None:
    # Return the first rule with an alternative whose required phrases all match.
    key = normalize(raw)
    # First rule wins: workshops, SIGGRAPH Asia and SCA sit above CVPR, ICCV, ECCV and
    # SIGGRAPH, whose keywords they contain.
    for rule in rules:
        for alternative in rule.alternatives:
            if all(phrase_in(phrase, key) for phrase in alternative):
                return rule.abbrev
    return None


def venue_line(extra: str | None) -> tuple[str, str] | None:
    # Find the first dated Venue line in Extra and return the venue and four-digit year.
    # _VENUE_LINE is the twin of String.match(VENUE_LINE_JS, "m"), so the mirror and the
    # plugin pick the same line and split it at the same " dddd". The year is not checked
    # against `date`.
    found = _VENUE_LINE.search(extra or "")
    return (found.group(1), found.group(2)) if found else None


def raw_venue(item: dict[str, Any], table: VenueTable, hook: bool = True) -> str:
    # Read the dated Extra override when enabled, then the first populated table field.
    return venue_source(item, table, hook)[1]


def venue_source(item: dict[str, Any], table: VenueTable, hook: bool = True) -> tuple[str, str]:
    """Tells where an item's raw venue comes from.

    Args:
        item: A plugin-shaped item.
        table: The venue table.
        hook: Whether the Venue line is read.

    Returns:
        (source, raw venue), the source being VENUE_LINE_SOURCE or the field's name.
    """
    line = venue_line(item.get("extra")) if hook else None
    if line:
        return VENUE_LINE_SOURCE, line[0]
    # Nunjucks `or` is JavaScript `||`, so "" is skipped exactly as here.
    return next((field, item[field]) for field in table.fields if item.get(field))


def path_safe(text: str | None) -> str:
    """Applies the templates' character replacements.

    Args:
        text: A venue or a title; None renders as "" like an undefined Nunjucks value.

    Returns:
        The text with every PATH_UNSAFE character replaced by "-".
    """
    text = text or ""
    for char in PATH_UNSAFE:
        text = text.replace(char, "-")
    return text


def venue_text(item: dict[str, Any], table: VenueTable, hook: bool = True) -> str:
    # Abbreviate the raw venue through the table or sanitize it for a path.
    raw = raw_venue(item, table, hook)
    return abbreviate(raw, table.rules) or path_safe(raw)


def render_templates(table: VenueTable) -> dict[str, str]:
    # Generate both single-line Nunjucks paths from the same venue rules and configured folders.
    # Use the override for venue and year, Zotero's date for month, and sanitize the title.
    # One line, no whitespace between tags, so the blocks emit nothing but their text.
    venue = _venue_block(table)
    title = "{{ title" + _REPLACE_CHAIN + " }}"
    # The Venue line gives venue and year; the month always comes from `date`.
    year = (
        "{% if venueLine %}{{ venueLine[2] }}{% else %}"
        + _date_part(table, "YYYY")
        + "{% endif %}"
    )
    month = _date_part(table, "MM")
    return {
        "outputPathTemplate": f"{NOTE_DIR}/[{venue} - {year} - {month}]{title}.md",
        "imageOutputPathTemplate": f"{IMAGE_DIR}/[{venue}]{title}",
    }



def _venue_block(table: VenueTable) -> str:
    """The Nunjucks that writes an item's venue: abbreviation or path-safe raw venue."""
    # `extra` reaches the template verbatim from Better BibTeX's export; String.match runs
    # through the plugin's memberLookup override, which also makes null[1] undefined.
    block = (
        f'{{% set venueLine = (extra or "").match(r/{VENUE_LINE_JS}/m) %}}'
        f"{{% set venueRaw = (venueLine and venueLine[1]) or {' or '.join(table.fields)} %}}"
        '{% set venueKey = " " ~ (venueRaw | lower | replace(r/[^a-z0-9]+/g, " ")) ~ " " %}'
    )
    raw = "{{ venueRaw" + _REPLACE_CHAIN + " }}"
    if not table.rules:
        return block + raw
    for index, rule in enumerate(table.rules):
        test = " or ".join(
            "(" + " and ".join(_phrase_test(phrase) for phrase in alternative) + ")"
            for alternative in rule.alternatives
        )
        block += f"{{% {'if' if index == 0 else 'elif'} {test} %}}{rule.abbrev}"
    return block + "{% else %}" + raw + "{% endif %}"


def _phrase_test(phrase: str) -> str:
    """The Nunjucks twin of phrase_in()."""
    if phrase.endswith("*"):
        return f'" {phrase[:-1]}" in venueKey'
    return f'" {phrase} " in venueKey'


def _date_part(table: VenueTable, fmt: str) -> str:
    """The Nunjucks for one date slot, with the table's undated text when set."""
    formatted = f'{{{{ date | format("{fmt}") }}}}'
    if table.undated is None:
        return formatted
    return f"{{% if date %}}{formatted}{{% else %}}{table.undated}{{% endif %}}"


def mirror_render(item: dict[str, Any], table: VenueTable, key: str, hook: bool = True) -> str:
    # Render the requested note or image path in Python using the plugin's field and date rules.
    if key not in TEMPLATE_KEYS:
        raise KeyError(key)
    venue = venue_text(item, table, hook)
    title = path_safe(item.get("title"))
    if key == "imageOutputPathTemplate":
        return f"{IMAGE_DIR}/[{venue}]{title}"
    date = item.get("date")
    # Without `undated` the plugin's format filter writes its error text, as today.
    missing = DATE_ERROR if table.undated is None else table.undated
    line = venue_line(item.get("extra")) if hook else None
    year = line[1] if line else (date[0] if date else missing)
    month = date[1] if date else missing
    return f"{NOTE_DIR}/[{venue} - {year} - {month}]{title}.md"


def legacy_render(item: dict[str, Any], key: str) -> str:
    # Render the former table-less naming pattern to compare paths in the preview.
    return mirror_render(item, VenueTable(None, LEGACY_FIELDS, ()), key, hook=False)


def plugin_path(rendered: str) -> str:
    # Normalize the rendered path using the plugin's filename and extension rules.
    # ln
    path = rendered.lstrip("/")
    # Vn: like node's path.parse, the extension is the text from the base name's last
    # ".", and it is not sanitized (an image folder "Foo v2.5?" keeps ".5?"). Every base
    # name the templates make starts with "[", so path.parse's leading-dot cases never arise.
    directory, base = posixpath.split(path)
    name, ext = posixpath.splitext(base)
    path = _fx(name) + ext
    if directory:
        path = posixpath.normpath(posixpath.join(_fx(directory), path))
    # normalizePath (Obsidian 1.14.4)
    path = re.sub(r"[\\/]+", "/", path)
    path = re.sub(r"^/+|/+$", "", path) or "/"
    path = path.replace("\u00a0", " ").replace("\u202f", " ")
    return unicodedata.normalize("NFC", path)


def _fx(text: str) -> str:
    """The plugin's Fx: path-unsafe characters in one path part (main.js)."""
    text = re.sub(_JS_SPACE_RUN + r"[*?]+" + _JS_SPACE_RUN, " ", text).strip(_JS_SPACE)
    return re.sub(_JS_SPACE_RUN + r'[:"<>|]+' + _JS_SPACE_RUN, " - ", text).strip(_JS_SPACE)


def update_plugin_data(text: str, templates: dict[str, str]) -> str:
    # Replace only the two path template fields of the unique Aokiji import format.
    # Check that the input round-trips in the plugin's own JSON format.
    data = json.loads(text)
    # Obsidian writes JSON.stringify(data, null, 2) with no final newline; only when
    # json.dumps reproduces the file exactly can a rewrite leave every other byte alone.
    if _obsidian_json(data) != text:
        raise ValueError("data.json is not in the form Obsidian writes; refusing to rewrite it")
    formats = [f for f in data.get("exportFormats", []) if f.get("name") == FORMAT_NAME]
    if len(formats) != 1:
        raise ValueError(f"expected one export format named {FORMAT_NAME}, found {len(formats)}")
    formats[0].update({key: templates[key] for key in TEMPLATE_KEYS})
    return _obsidian_json(data)


def _obsidian_json(data: Any) -> str:
    """Serializes like JSON.stringify(data, null, 2)."""
    return json.dumps(data, indent=2, ensure_ascii=False)


def write_atomic(path: Path, text: str) -> Path:
    # Keep a unique backup of the original, preserve mode, and atomically replace the file.
    old = path.read_bytes()
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = path.with_name(f"{path.name}.bak-{stamp}")
    count = 1
    while backup.exists():
        count += 1
        backup = path.with_name(f"{path.name}.bak-{stamp}-{count}")
    backup.write_bytes(old)
    # A temp file in the same directory, renamed over the file: a reader never sees a
    # half-written JSON.
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp, path.stat().st_mode & 0o7777)
        os.replace(temp, path)
    except BaseException:
        os.unlink(temp)
        raise
    return backup


def library_item(raw: dict[str, Any]) -> dict[str, Any]:
    # Map a top-level Zotero record into plugin fields, including parsed date, key and Extra.
    item = dict(raw["data"])
    parsed = (raw.get("meta") or {}).get("parsedDate")
    if parsed:
        parts = parsed.split("-")
        month = parts[1] if len(parts) > 1 and parts[1] != "00" else "01"
        item["date"] = (parts[0], month)
    else:
        item["date"] = None
    return item


def _get_json(url: str) -> tuple[Any, Any]:
    """GETs a JSON document; returns it with the response headers."""
    request = urllib.request.Request(url, headers={"Zotero-API-Version": "3"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response), response.headers


def fetch_library(zotero_url: str) -> list[dict[str, Any]]:
    # Page through local Zotero's top-level items, excluding notes, annotations and attachments.
    # Keep one paper per key with its full metadata for template, rename and venue callers.
    papers = {}
    start = 0
    while True:
        page, headers = _get_json(f"{zotero_url.rstrip('/')}/api/users/0/items/top?limit=100&start={start}")
        if not isinstance(page, list):
            raise ValueError("Invalid Zotero items response")
        for raw in page:
            data = raw["data"]
            if data.get("itemType") in {"attachment", "note", "annotation"} or data.get("deleted"):
                continue
            key = raw["key"]
            papers[key] = {**library_item(raw), "key": key}
        start += len(page)
        total = headers.get("Total-Results")
        if total is not None and start >= int(total):
            break
        if not page:
            if total is not None and start < int(total):
                raise ValueError("Incomplete Zotero snapshot")
            break
    return list(papers.values())


@dataclass(frozen=True)
class PreviewRow:
    """One paper's file name before and after.

    Attributes:
        item_key: The Zotero item key.
        old: The note path the current templates give.
        new: The note path the table's templates give.
        abbrev: The abbreviation used, or None for a passed-through venue.
        raw: The raw venue.
        source: Where the raw venue comes from: VENUE_LINE_SOURCE or a field name.
        dated: Whether the item has a date.
    """

    item_key: str
    old: str
    new: str
    abbrev: str | None
    raw: str
    source: str
    dated: bool


def preview_rows(items: list[dict[str, Any]], table: VenueTable) -> list[PreviewRow]:
    # Compare old and new plugin paths for each item, retaining the raw venue and its source.
    rows = []
    for item in items:
        source, raw = venue_source(item, table)
        rows.append(
            PreviewRow(
                item_key=item["key"],
                old=plugin_path(legacy_render(item, "outputPathTemplate")),
                new=plugin_path(mirror_render(item, table, "outputPathTemplate")),
                abbrev=abbreviate(raw, table.rules),
                raw=raw,
                source=source,
                dated=item.get("date") is not None,
            )
        )
    return rows


def summarize(rows: list[PreviewRow]) -> str:
    # Summarize venue mappings, path collisions, lengths and date coverage.
    total = len(rows)

    def share(count: int) -> str:
        return f"{count} ({100 * count / total:.1f}%)" if total else str(count)

    def listing(counter: collections.Counter) -> list[str]:
        ordered = sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))
        return [f"  {name}: {count}" for name, count in ordered]

    def shared(paths: list[str]) -> int:
        counts = collections.Counter(paths)
        return sum(count for count in counts.values() if count > 1)

    def too_long(paths: list[str]) -> int:
        return sum(len(posixpath.basename(path).encode("utf-8")) > 255 for path in paths)

    abbreviated = collections.Counter(row.abbrev for row in rows if row.abbrev)
    kept = collections.Counter(
        row.raw for row in rows if not row.abbrev and row.source != "itemType"
    )
    by_type = collections.Counter(
        row.raw for row in rows if not row.abbrev and row.source == "itemType"
    )
    long_kept = sum(count for raw, count in kept.items() if len(raw) > LONG_VENUE)
    old = [row.old for row in rows]
    new = [row.new for row in rows]
    lines = [f"Papers: {total}", f"Abbreviated: {share(sum(abbreviated.values()))}"]
    lines += listing(abbreviated)
    lines.append(f"Named from a Venue line: {sum(row.source == VENUE_LINE_SOURCE for row in rows)}")
    lines.append(
        f"Venue kept as is: {share(sum(kept.values()))}; "
        f"longer than {LONG_VENUE} characters: {long_kept}"
    )
    lines += listing(kept)
    lines.append(f"Named by item type: {share(sum(by_type.values()))}")
    lines += listing(by_type)
    lines += [
        f"Without a date: {sum(not row.dated for row in rows)}",
        f"Names over 255 bytes: old {too_long(old)}, new {too_long(new)}",
        f"Paths shared by several papers: old {shared(old)} papers, new {shared(new)} papers",
        "Paths shared case-insensitively: "
        f"old {shared([p.casefold() for p in old])} papers, "
        f"new {shared([p.casefold() for p in new])} papers",
        f"Unchanged names: {sum(row.old == row.new for row in rows)}",
    ]
    return "\n".join(lines)


def template_diff(old: dict[str, str], new: dict[str, str]) -> str:
    # Show the changes in the two templates one tag at a time.
    def split(template: str) -> list[str]:
        return [part for part in re.split(r"(?=\{[%{])", template) if part]

    chunks = []
    for key, template in new.items():
        chunks += difflib.unified_diff(
            split(old.get(key, "")),
            split(template),
            fromfile=f"{key} (data.json)",
            tofile=f"{key} (venues.json)",
            lineterm="",
        )
    return "\n".join(chunks)


def build_parser() -> argparse.ArgumentParser:
    # Offer the default template diff, --preview over Zotero items, or --write to plugin settings.
    parser = argparse.ArgumentParser(
        description=__doc__.split("\n\n")[0],
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Without --write or --preview the command is a dry run: it prints the templates\n"
            "and their diff against data.json and changes nothing.\n\n"
            "--write replaces the two template keys atomically and keeps a backup beside\n"
            "data.json; it prints the undo command (cp <backup> data.json). Obsidian keeps\n"
            "plugin settings in memory and rewrites data.json from them, so reload the\n"
            "Zotero Integration plugin (or restart Obsidian) after --write and after an undo.\n\n"
            "Exit codes: 0 done, 1 refused (data.json not in the expected form)."
        ),
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="apply the templates to data.json")
    mode.add_argument(
        "--preview",
        action="store_true",
        help="print item_key, old and new note path for every library paper, then a summary",
    )
    parser.add_argument("--table", type=Path, default=TABLE_PATH, help="the venue table")
    parser.add_argument(
        "--vault-root", type=Path, default=default_vault_root(), help="the Obsidian vault"
    )
    parser.add_argument("--zotero-url", default=ZOTERO_URL, help="Zotero base URL (--preview)")
    return parser


def main(argv: list[str] | None = None) -> int:
    # Load the shared table and compare templates. Print paths for a preview, or on --write
    # apply the reviewed template changes with a backup and print how to undo them.
    args = build_parser().parse_args(argv)
    table = load_table(args.table)
    templates = render_templates(table)
    if args.preview:
        rows = preview_rows(fetch_library(args.zotero_url), table)
        print("item_key\told\tnew")
        for row in rows:
            print(f"{row.item_key}\t{row.old}\t{row.new}")
        print()
        print(summarize(rows))
        return 0
    data_path = args.vault_root / PLUGIN_DATA
    text = data_path.read_text(encoding="utf-8")
    formats = [f for f in json.loads(text).get("exportFormats", []) if f.get("name") == FORMAT_NAME]
    if len(formats) != 1:
        print(f"refusing: expected one export format named {FORMAT_NAME}", file=sys.stderr)
        return 1
    current = {key: formats[0].get(key, "") for key in TEMPLATE_KEYS}
    for key in TEMPLATE_KEYS:
        print(f"{key}:\n{templates[key]}\n")
    print(template_diff(current, templates))
    if not args.write:
        print(f"\nDry run: {data_path} not changed. Apply with --write.")
        return 0
    if current == templates:
        print(f"\n{data_path} is already current; nothing written.")
        return 0
    try:
        new_text = update_plugin_data(text, templates)
    except ValueError as error:
        print(f"refusing to write: {error}", file=sys.stderr)
        return 1
    backup = write_atomic(data_path, new_text)
    print(f"\nWrote {data_path}")
    print(f"Backup: {backup}")
    print(f"Undo: cp {shlex.quote(str(backup))} {shlex.quote(str(data_path))}")
    print("Reload the Zotero Integration plugin (or restart Obsidian) before changing its settings.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
