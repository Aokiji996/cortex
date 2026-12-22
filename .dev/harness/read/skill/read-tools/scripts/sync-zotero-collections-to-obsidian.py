"""Mirror Zotero collections as Obsidian pages."""

from __future__ import annotations

import tempfile
if __package__:
    from . import paths
else:
    import paths

import argparse
import concurrent.futures
import json
import os
import re
import unicodedata
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


ZOTERO_API_BASE = "https://api.zotero.org"
IGNORED_ITEM_TYPES = {"attachment", "note", "annotation"}
DEFAULT_COLLECTION_ALIASES = {
    "world model": {"name": "World Models", "slug": "WorldModels"},
}
DEFAULT_TOPIC_EXCLUDED_COLLECTION_NAMES = {"00-project", "00-waitlist"}
TARGET_RE = re.compile(r'const\s+TARGET_CITEKEYS\s*=\s*new\s+Set\(\[[^\]]*\]\);')
ITEM_TARGET_RE = re.compile(r'const\s+TARGET_ZOTERO_ITEM_KEYS\s*=\s*new\s+Set\(\[[^\]]*\]\);')
FRONTMATTER_RE = re.compile(r"\A---\s*\n(.*?)\n---", re.DOTALL)
DATAVIEW_RE = re.compile(r"```dataviewjs\n[\s\S]*?\n```", re.MULTILINE)

DATAVIEWJS_BODY = r"""const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const stars10 = (v) => {
  const score = Math.max(0, Math.min(10, toNum(v)));
  const filled = Math.round(score);
  return `${"\u2605".repeat(filled)}${"\u2606".repeat(10 - filled)} (${score}/10)`;
};

const extractPress = (p) => {
  const m = p.file.name.match(/^\[([^\]]+)\]/);
  if (m) return m[1].replace(/\s*-\s*/g, "-");

  const source = (p.publicationTitle ?? p.repository ?? p.publisher ?? p.item_type ?? "")
    .toString()
    .trim();

  let ym = "";
  if (p.date?.toFormat) ym = p.date.toFormat("yyyy-MM");
  else if (p.date) ym = String(p.date).slice(0, 7);

  return [source, ym].filter(Boolean).join("-");
};

const extractCoreComponents = (content) => {
  const m = content.match(/%% begin core_components %%([\s\S]*?)%% end core_components %%/i);
  if (!m) return "";

  return m[1]
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !l.startsWith("%%"))
    .filter((l) => !l.startsWith("Project page: "))
    .map((l) => l.replace(/^core_components::\s*/i, "").replace(/^-+\s*/, ""))
    .filter(Boolean)
    .join(" ; ");
};

const extractZoteroFirstPageUrl = (content) => {
  const m = content.match(/zotero:\/\/open-pdf\/((?:library|groups\/\d+)\/items\/[A-Za-z0-9]+)(?:\?[^)\s]*)?/i);
  if (!m) return "";
  return `zotero://open-pdf/${m[1]}?page=1`;
};

const pages = dv.pages('"PAPER_FOLDER"').sort((p) => p.file.name, "asc");
const rows = [];

for (const p of pages) {
  const itemKey = (p.zotero_item_key ?? "").toString().trim();
  const citekey = (p.citekey ?? "").toString().trim();
  if (!TARGET_ZOTERO_ITEM_KEYS.has(itemKey) && !TARGET_CITEKEYS.has(citekey)) continue;

  let coreComponents = "";
  let zoteroUrl = "";
  try {
    const file = app.vault.getAbstractFileByPath(p.file.path);
    if (file) {
      const content = await app.vault.cachedRead(file);
      coreComponents = extractCoreComponents(content);
      zoteroUrl = extractZoteroFirstPageUrl(content);
    }
  } catch (e) {
    coreComponents = "";
    zoteroUrl = "";
  }

  const paperName = (p.title ?? p.file.name.replace(/^\[[^\]]+\]/, "").replace(/\.md$/, "")).toString().trim();
  const paperLink = zoteroUrl
    ? dv.func.elink(zoteroUrl, paperName)
    : paperName;
  const notesLink = dv.fileLink(p.file.path, false, "notes");

  const codeRaw = (p.code_url ?? "None").toString().trim();
  const codeLink = (!codeRaw || codeRaw.toLowerCase() === "none") ? "None" : `[link](${codeRaw})`;

  rows.push([
    paperLink,
    extractPress(p),
    coreComponents,
    notesLink,
    stars10(p.rate),
    stars10(p.interesting_rate),
    stars10(p.ai_score),
    codeLink,
  ]);
}

dv.table(
  ["paper name", "press", "core components", "notes link", "rate", "interesting rate", "AI score", "code link"],
  rows
);
"""


@dataclass
class CollectionNode:
    key: str
    name: str
    parent_key: str | None = None
    children: list["CollectionNode"] = field(default_factory=list)
    item_keys: list[str] = field(default_factory=list)
    citekeys: list[str] = field(default_factory=list)
    unmapped_item_keys: list[str] = field(default_factory=list)
    title_matched_item_keys: list[str] = field(default_factory=list)
    unmapped_items: list[dict[str, str]] = field(default_factory=list)
    title_matched_items: list[dict[str, str]] = field(default_factory=list)
    slug: str = ""


@dataclass(frozen=True)
class DataviewContext:
    name: str
    zotero_collection_key: str | None = None
    include_descendants: bool = False
    is_root: bool = False


@dataclass(frozen=True)
class NoteRecord:
    item_key: str
    citekey: str
    title: str | None = None
    path: str | None = None


def default_vault_root() -> Path:
    return paths.VAULT


def load_credentials() -> tuple[str, str]:
    # Read the Zotero API key and library ID from the shared settings file.
    return paths.setting("ZOTERO_API_KEY"), paths.setting("ZOTERO_LIBRARY_ID")


def zotero_get(path: str, api_key: str, params: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    params = params or {}
    query = urllib.parse.urlencode(params)
    url = f"{ZOTERO_API_BASE}{path}"
    if query:
        url = f"{url}?{query}"
    req = urllib.request.Request(url, headers={"Zotero-API-Key": api_key})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_all(
    path: str,
    api_key: str,
    params: dict[str, Any] | None = None,
    max_results: int | None = None,
) -> list[dict[str, Any]]:
    # Page through Zotero until the response is exhausted or an explicit diagnostic cap is reached.
    params = dict(params or {})
    limit = int(params.pop("limit", 100))
    start = 0
    results: list[dict[str, Any]] = []

    while True:
        if max_results is not None and len(results) >= max_results:
            break
        page_limit = limit
        if max_results is not None:
            page_limit = min(page_limit, max_results - len(results))
        page = zotero_get(path, api_key, {**params, "limit": page_limit, "start": start})
        results.extend(page)
        if len(page) < page_limit:
            break
        start += page_limit

    return results


def fetch_zotero_snapshot(
    user_id: str,
    api_key: str,
    collection_limit: int | None = None,
) -> dict[str, Any]:
    # Fetch the complete collection hierarchy, then the member items of each collection.
    page_limit = min(collection_limit, 100) if collection_limit is not None else 100
    collections = fetch_all(
        f"/users/{user_id}/collections",
        api_key,
        params={"limit": page_limit},
        max_results=collection_limit,
    )
    collection_items: dict[str, list[dict[str, Any]]] = {}
    collection_keys = [
        key
        for collection in collections
        if (key := collection.get("data", {}).get("key") or collection.get("key"))
    ]

    # Collection item fetches dominate runtime; overlap the independent API calls.
    max_workers = min(8, max(1, len(collection_keys)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as executor:
        future_to_key = {
            executor.submit(fetch_all, f"/users/{user_id}/collections/{key}/items", api_key): key
            for key in collection_keys
        }
        for future in concurrent.futures.as_completed(future_to_key):
            key = future_to_key[future]
            collection_items[key] = future.result()
    return {"collections": collections, "collection_items": collection_items}


def parse_frontmatter_value(text: str, key: str) -> str | None:
    match = FRONTMATTER_RE.search(text)
    if not match:
        return None
    pattern = re.compile(rf"^{re.escape(key)}:\s*(.+?)\s*$", re.MULTILINE)
    value_match = pattern.search(match.group(1))
    if not value_match:
        return None
    value = value_match.group(1).strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        value = value[1:-1]
    return value.strip()


def normalize_title(title: str | None) -> str:
    if not title:
        return ""
    normalized = unicodedata.normalize("NFKC", title).casefold()
    return re.sub(r"\s+", " ", normalized).strip()


def build_note_records(papers_dir: Path) -> list[NoteRecord]:
    # Read paper frontmatter and retain item keys, citekeys, titles and paths.
    records: list[NoteRecord] = []
    for note_path in sorted(papers_dir.glob("*.md")):
        try:
            text = note_path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        item_key = parse_frontmatter_value(text, "zotero_item_key")
        citekey = parse_frontmatter_value(text, "citekey")
        title = parse_frontmatter_value(text, "title")
        if item_key and citekey:
            records.append(NoteRecord(item_key=item_key, citekey=citekey, title=title, path=str(note_path)))
    return records


def build_note_index(papers_dir: Path) -> dict[str, str]:
    # Index the note records by Zotero item key for the primary join.
    item_to_citekey: dict[str, str] = {}
    for record in build_note_records(papers_dir):
        if record.item_key not in item_to_citekey:
            item_to_citekey[record.item_key] = record.citekey
    return item_to_citekey


def build_unique_title_index(records: list[NoteRecord]) -> dict[str, NoteRecord]:
    # Normalize note titles and retain only titles identifying a single note.
    title_to_records: dict[str, list[NoteRecord]] = {}
    for record in records:
        title = normalize_title(record.title)
        if title:
            title_to_records.setdefault(title, []).append(record)
    return {title: matches[0] for title, matches in title_to_records.items() if len(matches) == 1}


def collection_data(raw: dict[str, Any]) -> dict[str, Any]:
    return raw.get("data", raw)


def slugify_name(name: str) -> str:
    normalized = unicodedata.normalize("NFKD", name)
    ascii_name = normalized.encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^A-Za-z0-9]+", "", ascii_name)
    return slug or "Collection"


def collection_alias(name: str, aliases: dict[str, dict[str, str]]) -> dict[str, str]:
    return aliases.get(normalize_title(name), {})


def assign_slugs(nodes: dict[str, CollectionNode], roots: list[CollectionNode]) -> None:
    base_counts: dict[str, int] = {}
    for node in nodes.values():
        base_counts[slugify_name(node.name)] = base_counts.get(slugify_name(node.name), 0) + 1

    used: set[str] = set()

    def visit(node: CollectionNode, ancestors: list[str]) -> None:
        if node.slug:
            candidate = node.slug
        else:
            base = slugify_name(node.name)
            if base_counts[base] > 1:
                candidate = "".join(slugify_name(part) for part in [*ancestors, node.name])
            else:
                candidate = base
        if not candidate:
            candidate = f"Collection{node.key}"
        while candidate in used:
            candidate = f"{candidate}{node.key[:4]}"
        used.add(candidate)
        node.slug = candidate
        for child in sorted(node.children, key=lambda c: c.name.lower()):
            visit(child, [*ancestors, node.name])

    for root in sorted(roots, key=lambda c: c.name.lower()):
        visit(root, [])


def build_collection_nodes(
    collections: list[dict[str, Any]],
    collection_items: dict[str, list[dict[str, Any]]],
    item_to_citekey: dict[str, str],
    title_to_note: dict[str, NoteRecord] | None = None,
    aliases: dict[str, dict[str, str]] | None = None,
) -> tuple[list[CollectionNode], dict[str, CollectionNode], list[str]]:
    # Join members by item key, falling back only to a unique normalized title.
    # Attach children to parents, assign the existing slugs and aliases, and collect mismatches.
    nodes: dict[str, CollectionNode] = {}
    warnings: list[str] = []
    title_to_note = title_to_note or {}
    aliases = aliases or DEFAULT_COLLECTION_ALIASES

    for raw in collections:
        data = collection_data(raw)
        key = data.get("key")
        name = data.get("name")
        if not key or not name:
            warnings.append(f"Skipped collection with missing key/name: {raw!r}")
            continue
        parent = data.get("parentCollection") or None
        alias = collection_alias(name, aliases)
        nodes[key] = CollectionNode(
            key=key,
            name=alias.get("name", name),
            parent_key=parent,
            slug=alias.get("slug", ""),
        )

    roots: list[CollectionNode] = []
    for node in nodes.values():
        if node.parent_key and node.parent_key in nodes:
            nodes[node.parent_key].children.append(node)
        else:
            roots.append(node)

    for key, items in collection_items.items():
        node = nodes.get(key)
        if not node:
            continue
        item_keys: set[str] = set()
        citekeys: set[str] = set()
        unmapped_item_keys: set[str] = set()
        title_matched_item_keys: set[str] = set()
        unmapped_items: list[dict[str, str]] = []
        title_matched_items: list[dict[str, str]] = []
        for item in items:
            data = collection_data(item)
            if data.get("itemType") in IGNORED_ITEM_TYPES:
                continue
            item_key = data.get("key")
            if not item_key:
                continue
            if item_key in item_keys:
                continue
            item_keys.add(item_key)
            citekey = item_to_citekey.get(item_key)
            if citekey:
                citekeys.add(citekey)
                continue

            title_match = title_to_note.get(normalize_title(data.get("title")))
            item_report = {
                "item_key": str(item_key),
                "title": str(data.get("title") or ""),
                "item_type": str(data.get("itemType") or ""),
                "collection_key": node.key,
                "collection": node.name,
            }
            if title_match:
                citekeys.add(title_match.citekey)
                title_matched_item_keys.add(item_key)
                title_matched_items.append(
                    {
                        **item_report,
                        "matched_note_item_key": title_match.item_key,
                        "matched_citekey": title_match.citekey,
                        "matched_note_path": title_match.path or "",
                    }
                )
            else:
                unmapped_item_keys.add(item_key)
                unmapped_items.append(item_report)
        node.item_keys = sorted(item_keys)
        node.citekeys = sorted(citekeys)
        node.unmapped_item_keys = sorted(unmapped_item_keys)
        node.title_matched_item_keys = sorted(title_matched_item_keys)
        node.unmapped_items = sorted(unmapped_items, key=lambda item: item["item_key"])
        node.title_matched_items = sorted(title_matched_items, key=lambda item: item["item_key"])

    assign_slugs(nodes, roots)
    return sorted(roots, key=lambda c: c.name.lower()), nodes, warnings


def node_stem(node: CollectionNode) -> str:
    # Form the paper_node filename stem from the collection's slug.
    return f"paper_node-{node.slug}"


def render_topics_tree(
    roots: list[CollectionNode],
    excluded_names: set[str] | None = None,
) -> str:
    # Render nested collection links, excluding the configured infrastructure collections.
    excluded_names = excluded_names or DEFAULT_TOPIC_EXCLUDED_COLLECTION_NAMES
    normalized_excluded = {normalize_title(name) for name in excluded_names}
    lines = ["## Topics"]

    def visit(node: CollectionNode, indent: int) -> None:
        if normalize_title(node.name) in normalized_excluded:
            return
        lines.append(f"{' ' * indent}- [[{node_stem(node)}|{node.name}]]")
        for child in sorted(node.children, key=lambda c: c.name.lower()):
            visit(child, indent + 2)

    for root in sorted(roots, key=lambda c: c.name.lower()):
        visit(root, 0)
    lines.extend(["", "## Paper list", ""])
    return "\n".join(lines)


def render_citekey_set(citekeys: list[str]) -> str:
    return render_js_set("TARGET_CITEKEYS", citekeys)


def render_item_key_set(item_keys: list[str]) -> str:
    return render_js_set("TARGET_ZOTERO_ITEM_KEYS", item_keys)


def render_js_set(name: str, values: list[str]) -> str:
    encoded = ", ".join(json.dumps(value, ensure_ascii=False) for value in sorted(set(values)))
    return f"const {name} = new Set([{encoded}]);"


def replace_topics_block(text: str, topics_tree: str) -> str:
    match = re.search(r"## Topics[\s\S]*?## Paper list[ \t]*\n", text)
    if match:
        return f"{text[:match.start()]}{topics_tree}{text[match.end():]}"
    return f"{topics_tree}\n{text}"


def parse_js_set(text: str, regex: re.Pattern[str]) -> list[str]:
    match = regex.search(text)
    if not match:
        return []
    try:
        raw = match.group(0).split("[", 1)[1].rsplit("]", 1)[0]
        values = json.loads(f"[{raw}]")
    except (IndexError, json.JSONDecodeError):
        return []
    return [str(value) for value in values]


def render_dataview_block(
    citekeys: list[str],
    item_keys: list[str],
    context: DataviewContext,
) -> str:
    metadata = {
        "name": context.name,
        "zoteroCollectionKey": context.zotero_collection_key,
        "includeDescendants": context.include_descendants,
        "isRoot": context.is_root,
        "targetCitekeyCount": len(set(citekeys)),
        "targetZoteroItemKeyCount": len(set(item_keys)),
    }
    metadata_json = json.dumps(metadata, ensure_ascii=False, indent=2)
    return (
        "```dataviewjs\n"
        f"const COLLECTION_NODE = {metadata_json};\n"
        f"{render_item_key_set(item_keys)}\n"
        f"{render_citekey_set(citekeys)}\n\n"
        f"{DATAVIEWJS_BODY.replace('PAPER_FOLDER', paths.in_vault(paths.PAPERS))}```\n"
    )


def replace_dataview_block(text: str, dataview_block: str) -> str:
    if DATAVIEW_RE.search(text):
        return DATAVIEW_RE.sub(lambda _: dataview_block.rstrip(), text, count=1)

    match = re.search(r"## Paper list\s*\n", text)
    if match:
        return f"{text[:match.end()]}\n{dataview_block}{text[match.end():].lstrip()}"
    return f"{text.rstrip()}\n\n{dataview_block}"


def node_membership(
    node: CollectionNode,
    include_descendants: bool,
) -> tuple[list[str], list[str]]:
    # Collect citekeys and item keys for the node and, when requested, its descendants.
    citekeys = set(node.citekeys)
    item_keys = set(node.item_keys)
    if include_descendants:
        for child in node.children:
            child_citekeys, child_item_keys = node_membership(child, include_descendants=True)
            citekeys.update(child_citekeys)
            item_keys.update(child_item_keys)
    return sorted(citekeys), sorted(item_keys)


def load_template(template_path: Path) -> str:
    if template_path.exists():
        return template_path.read_text(encoding="utf-8")
    return "## Topics\n\n## Paper list\n\n"


def make_note_text(
    existing: str | None,
    template: str,
    topics_tree: str,
    citekeys: list[str],
    item_keys: list[str] | None = None,
    context: DataviewContext | None = None,
) -> str:
    # Start from the existing page or the collection template.
    # Update its Topics and Dataview membership blocks, retaining other text.
    text = existing if existing is not None else template
    text = replace_topics_block(text, topics_tree)
    text = replace_dataview_block(
        text,
        render_dataview_block(
            citekeys,
            item_keys or [],
            context or DataviewContext(name="Paper Library", is_root=True),
        ),
    )
    return text


def plan_writes(
    roots: list[CollectionNode],
    library_dir: Path,
    template_text: str,
    root_citekeys: list[str],
    root_item_keys: list[str] | None = None,
    include_descendants: bool = False,
    topic_excluded_names: set[str] | None = None,
) -> dict[Path, str]:
    # Build the root page and each collection page in the configured library directory.
    # Respect the requested root and descendant membership modes.
    topics_tree = render_topics_tree(roots, excluded_names=topic_excluded_names)
    writes: dict[Path, str] = {}

    root_path = library_dir / "paper library.md"
    root_existing = root_path.read_text(encoding="utf-8") if root_path.exists() else None
    writes[root_path] = make_note_text(
        root_existing,
        template_text,
        topics_tree,
        root_citekeys,
        root_item_keys or [],
        DataviewContext(name="Paper Library", include_descendants=True, is_root=True),
    )

    def visit(node: CollectionNode) -> None:
        path = library_dir / f"{node_stem(node)}.md"
        existing = path.read_text(encoding="utf-8") if path.exists() else None
        citekeys, item_keys = node_membership(node, include_descendants=include_descendants)
        writes[path] = make_note_text(
            existing,
            template_text,
            topics_tree,
            citekeys,
            item_keys,
            DataviewContext(
                name=node.name,
                zotero_collection_key=node.key,
                include_descendants=include_descendants,
            ),
        )
        for child in node.children:
            visit(child)

    for root in roots:
        visit(root)
    return writes


def union_citekeys(nodes: dict[str, CollectionNode]) -> list[str]:
    values: set[str] = set()
    for node in nodes.values():
        values.update(node.citekeys)
    return sorted(values)


def union_item_keys(nodes: dict[str, CollectionNode]) -> list[str]:
    values: set[str] = set()
    for node in nodes.values():
        values.update(node.item_keys)
    return sorted(values)


def count_unmapped_items(nodes: dict[str, CollectionNode]) -> int:
    return sum(len(node.unmapped_item_keys) for node in nodes.values())


def count_title_matched_items(nodes: dict[str, CollectionNode]) -> int:
    return sum(len(node.title_matched_item_keys) for node in nodes.values())


def aggregate_item_reports(
    nodes: dict[str, CollectionNode],
    attribute: str,
) -> list[dict[str, Any]]:
    # Group unresolved or title-matched items by key across all collection memberships.
    merged: dict[str, dict[str, Any]] = {}
    for node in nodes.values():
        for raw in getattr(node, attribute):
            item_key = raw["item_key"]
            report = merged.setdefault(
                item_key,
                {
                    key: value
                    for key, value in raw.items()
                    if key not in {"collection_key", "collection"}
                }
                | {"collections": []},
            )
            membership = {
                "key": raw["collection_key"],
                "name": raw["collection"],
            }
            if membership not in report["collections"]:
                report["collections"].append(membership)

    for report in merged.values():
        report["collections"].sort(key=lambda value: (value["name"].casefold(), value["key"]))
    return sorted(merged.values(), key=lambda value: (value.get("title", "").casefold(), value["item_key"]))


def duplicate_note_item_keys(records: list[NoteRecord]) -> list[dict[str, Any]]:
    # List all paths where several paper notes declare one item key.
    grouped: dict[str, list[NoteRecord]] = {}
    for record in records:
        grouped.setdefault(record.item_key, []).append(record)
    return [
        {
            "item_key": item_key,
            "notes": [
                {
                    "citekey": record.citekey,
                    "title": record.title or "",
                    "path": record.path or "",
                }
                for record in sorted(matches, key=lambda value: value.path or "")
            ],
        }
        for item_key, matches in sorted(grouped.items())
        if len(matches) > 1
    ]


def notes_without_collection_membership(
    records: list[NoteRecord],
    nodes: dict[str, CollectionNode],
) -> list[dict[str, Any]]:
    # List notes whose item key or recovered match is absent from the collection tree.
    collected_item_keys = set(union_item_keys(nodes))
    title_matched_citekeys = {
        item["matched_citekey"]
        for item in aggregate_item_reports(nodes, "title_matched_items")
        if item.get("matched_citekey")
    }
    return [
        {
            "item_key": record.item_key,
            "citekey": record.citekey,
            "title": record.title or "",
            "path": record.path or "",
            "represented_by_title_fallback": record.citekey in title_matched_citekeys,
        }
        for record in sorted(records, key=lambda value: (value.title or "").casefold())
        if record.item_key not in collected_item_keys
    ]


def orphan_node_files(library_dir: Path, nodes: dict[str, CollectionNode]) -> list[str]:
    # List existing collection pages with no corresponding node.
    expected = {f"{node_stem(node)}.md" for node in nodes.values()}
    return [
        str(path)
        for path in sorted(library_dir.glob("paper_node-*.md"))
        if path.name not in expected
    ]


def changed_writes(writes: dict[Path, str]) -> dict[Path, str]:
    changed: dict[Path, str] = {}
    for path, new_text in writes.items():
        old_text = path.read_text(encoding="utf-8") if path.exists() else None
        if old_text != new_text:
            changed[path] = new_text
    return changed


def write_files(changed: dict[Path, str]) -> None:
    # Replace changed collection pages atomically and preserve existing file modes.
    for path, text in changed.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
        try:
            temporary.write_text(text, encoding="utf-8", newline="\n")
            if path.exists():
                temporary.chmod(path.stat().st_mode & 0o7777)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def write_json_file(path: Path, payload: Any) -> None:
    write_files({path: json.dumps(payload, indent=2, ensure_ascii=False)})


def build_parser() -> argparse.ArgumentParser:
    # Default to the shared vault and a complete dry run. Accept snapshot, report,
    # preview-directory, membership and explicit write options.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vault-root", type=Path, default=default_vault_root())
    parser.add_argument("--snapshot-json", type=Path, help="Use a saved Zotero snapshot instead of calling the API")
    parser.add_argument("--write-snapshot", type=Path, help="Write the fetched Zotero snapshot to this JSON file")
    parser.add_argument("--report-json", type=Path, help="Write the complete reconciliation audit to JSON")
    parser.add_argument(
        "--preview-dir",
        type=Path,
        help="Write planned changed node files to a separate directory without changing the vault",
    )
    parser.add_argument(
        "--sample-limit",
        type=int,
        default=5,
        help="Maximum records from each audit category printed to the terminal. The JSON report remains complete.",
    )
    parser.add_argument("--write", action="store_true", help="Apply changes. Default is dry-run.")
    parser.add_argument(
        "--collection-limit",
        type=int,
        default=None,
        help="Optional maximum number of Zotero collections. Default fetches the complete hierarchy.",
    )
    parser.add_argument(
        "--root-citekeys",
        choices=["union", "empty", "keep"],
        default="empty",
        help="Which citekeys the root paper library table should contain. Default keeps root as a taxonomy-only page.",
    )
    parser.add_argument(
        "--node-citekeys",
        choices=["direct", "with-descendants"],
        default="direct",
        help="Use direct Zotero collection membership for each node, or aggregate descendant collections too",
    )
    return parser


def main() -> int:
    # Read a Zotero or saved snapshot and reconcile its items with paper-note frontmatter.
    # Build the collection pages under paths.COLLECTION_PAGES and compare their bytes.
    # Print planned changes and audit findings. Emit a snapshot, preview copies or JSON if requested.
    # Apply only changed pages on --write. Leave unmatched notes and stale pages for the audit.
    args = build_parser().parse_args()

    vault_root = args.vault_root.resolve()
    papers_dir = vault_root / paths.in_vault(paths.PAPERS)
    library_dir = vault_root / paths.in_vault(paths.COLLECTION_PAGES)
    template_path = vault_root / "template" / "Paper Library Template.md"

    if args.snapshot_json:
        snapshot = json.loads(args.snapshot_json.read_text(encoding="utf-8"))
    else:
        api_key, user_id = load_credentials()
        snapshot = fetch_zotero_snapshot(user_id, api_key, collection_limit=args.collection_limit)
        if args.write_snapshot:
            write_json_file(args.write_snapshot, snapshot)

    note_records = build_note_records(papers_dir)
    item_to_citekey: dict[str, str] = {}
    for record in note_records:
        item_to_citekey.setdefault(record.item_key, record.citekey)
    title_to_note = build_unique_title_index(note_records)
    roots, nodes, warnings = build_collection_nodes(
        snapshot.get("collections", []),
        snapshot.get("collection_items", {}),
        item_to_citekey,
        title_to_note,
    )

    template_text = load_template(template_path)
    if args.root_citekeys == "union":
        root_citekeys = union_citekeys(nodes)
        root_item_keys = union_item_keys(nodes)
    elif args.root_citekeys == "empty":
        root_citekeys = []
        root_item_keys = []
    else:
        root_path = library_dir / "paper library.md"
        current = root_path.read_text(encoding="utf-8") if root_path.exists() else ""
        root_citekeys = parse_js_set(current, TARGET_RE)
        root_item_keys = parse_js_set(current, ITEM_TARGET_RE)

    include_descendants = args.node_citekeys == "with-descendants"
    writes = plan_writes(
        roots,
        library_dir,
        template_text,
        root_citekeys,
        root_item_keys,
        include_descendants=include_descendants,
    )
    changed = changed_writes(writes)

    unmapped_items = aggregate_item_reports(nodes, "unmapped_items")
    title_matched_items = aggregate_item_reports(nodes, "title_matched_items")
    uncollected_notes = notes_without_collection_membership(note_records, nodes)
    duplicate_keys = duplicate_note_item_keys(note_records)
    orphan_nodes = orphan_node_files(library_dir, nodes)
    full_report = {
        "schema_version": 1,
        "summary": {
            "collections": len(nodes),
            "mapped_notes": len(item_to_citekey),
            "unmapped_zotero_items": len(unmapped_items),
            "title_matched_zotero_items": len(title_matched_items),
            "notes_without_collection_membership": len(uncollected_notes),
            "duplicate_note_item_keys": len(duplicate_keys),
            "orphan_node_files": len(orphan_nodes),
            "files_planned": len(writes),
            "files_changed": len(changed),
        },
        "unmapped_zotero_items": unmapped_items,
        "title_matched_zotero_items": title_matched_items,
        "notes_without_collection_membership": uncollected_notes,
        "duplicate_note_item_keys": duplicate_keys,
        "orphan_node_files": orphan_nodes,
        "files_changed": [str(path) for path in sorted(changed)],
    }
    if args.report_json:
        write_json_file(args.report_json, full_report)
    if args.preview_dir:
        args.preview_dir.mkdir(parents=True, exist_ok=True)
        write_files({args.preview_dir / path.name: text for path, text in changed.items()})

    sample_limit = max(0, args.sample_limit)
    print(
        json.dumps(
            {
                "mode": "write" if args.write else "dry-run",
                "vault_root": str(vault_root),
                "collections": len(nodes),
                "mapped_notes": len(item_to_citekey),
                "node_citekeys": args.node_citekeys,
                "root_citekeys": len(root_citekeys),
                "root_zotero_item_keys": len(root_item_keys),
                "unmapped_zotero_items": len(unmapped_items),
                "unmapped_zotero_memberships": count_unmapped_items(nodes),
                "unmapped_zotero_item_sample": unmapped_items[:sample_limit],
                "title_matched_zotero_items": len(title_matched_items),
                "title_matched_zotero_memberships": count_title_matched_items(nodes),
                "title_matched_zotero_item_sample": title_matched_items[:sample_limit],
                "notes_without_collection_membership": len(uncollected_notes),
                "notes_without_collection_membership_sample": uncollected_notes[:sample_limit],
                "duplicate_note_item_keys": len(duplicate_keys),
                "duplicate_note_item_key_sample": duplicate_keys[:sample_limit],
                "orphan_node_files": len(orphan_nodes),
                "orphan_node_file_sample": orphan_nodes[:sample_limit],
                "files_planned": len(writes),
                "files_changed": len(changed),
                "files_changed_sample": [str(path) for path in sorted(changed)[:sample_limit]],
                "report_json": str(args.report_json.resolve()) if args.report_json else None,
                "preview_dir": str(args.preview_dir.resolve()) if args.preview_dir else None,
                "warnings": warnings,
            },
            indent=2,
            ensure_ascii=False,
        )
    )

    if args.write:
        write_files(changed)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
