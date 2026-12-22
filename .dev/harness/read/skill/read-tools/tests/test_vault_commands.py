import importlib
import json
from pathlib import Path
import sys

import fitz

from scripts import parse_pdf, rename_notes


def test_image_extraction_and_uncached_parse(tmp_path, monkeypatch, capsys):
    source = tmp_path / "test.pdf"
    with fitz.open() as doc:
        page = doc.new_page()
        image = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 8, 8), False)
        image.clear_with(127)
        page.insert_image(fitz.Rect(0, 0, 8, 8), stream=image.tobytes("png"))
        doc.save(source)
    monkeypatch.setattr(sys, "argv", ["parse_pdf.py", str(source)])
    assert parse_pdf.main() == 0
    assert json.loads(capsys.readouterr().out)["pageCount"] == 1
    assert list(tmp_path.iterdir()) == [source]
    out = tmp_path / "figures"
    monkeypatch.setattr(sys, "argv", ["extract-images.py", str(source), str(out)])
    assert importlib.import_module("scripts.extract-images").main() == 0
    files = [Path(p) for p in json.loads(capsys.readouterr().out)]
    assert {p.stem for p in files} == {"page_1_img_1", "page_1_preview"}
    assert all(p.parent == out and p.stat().st_size for p in files)


def test_sync_preview_apply_and_rerun(tmp_path, monkeypatch):
    sync = importlib.import_module("scripts.sync-zotero-collections-to-obsidian")
    papers = tmp_path / "02-papers"
    papers.mkdir()
    note = papers / "note.md"
    contents = "---\nzotero_item_key: K\ncitekey: paper1\n---\nHuman note"
    note.write_text(contents)
    snapshot = tmp_path / "snapshot.json"
    snapshot.write_text(json.dumps({"collections": [{"data": {"name": "Geometry", "key": "G"}}],
                                    "collection_items": {"G": [{"data": {"key": "K", "itemType": "book"}}]}}))
    report = tmp_path / "audit.json"
    argv = ["sync", "--vault-root", str(tmp_path), "--snapshot-json", str(snapshot), "--report-json", str(report)]
    monkeypatch.setattr(sys, "argv", argv)
    assert sync.main() == 0 and not (papers / "library").exists()
    monkeypatch.setattr(sys, "argv", argv + ["--write"])
    assert sync.main() == 0
    pages = list((papers / "library").glob("*.md"))
    assert len(pages) == 2 and any("paper1" in page.read_text() for page in pages)
    assert note.read_text() == contents
    monkeypatch.setattr(sys, "argv", argv)
    assert sync.main() == 0 and json.loads(report.read_text())["summary"]["files_changed"] == 0


def test_rename_preview_ticked_apply_and_collision(tmp_path, monkeypatch):
    papers = tmp_path / "02-papers"
    papers.mkdir()
    old = papers / "original.md"
    original = "---\nzotero_item_key: A\n---\nMy notes."
    old.write_text(original)
    items = [{"key": "A", "title": "Paper", "date": ("2024", "06"), "itemType": "book"}]
    monkeypatch.setattr(rename_notes.render, "fetch_library", lambda url: items)
    rename_notes.paths.OBSIDIAN.write_text(json.dumps({"vaults": {"other": {"path": "/elsewhere"},
                                                                 "vault-id": {"path": str(tmp_path)}}}))
    vaults = []
    def move(cli, vault, source, target):
        vaults.append(vault)
        (tmp_path / source).rename(tmp_path / target)
    monkeypatch.setattr(rename_notes, "move", move)
    plan, selected, result = (tmp_path / (name + ".json") for name in ("plan", "selected", "result"))
    command = ["--vault", str(tmp_path)]
    preview = command + ["--plan-out", str(plan)]
    apply = command + ["--apply-plan", str(plan), "--selected", str(selected), "--result-out", str(result)]
    assert rename_notes.main(preview) == 0
    target = tmp_path / json.loads(plan.read_text())["rows"][0]["to"]
    selected.write_text("[]")
    assert rename_notes.main(apply) == 0 and old.exists()
    selected.write_text('["A"]')
    old.write_text(original + " edit")
    assert rename_notes.main(apply) == 0 and json.loads(result.read_text())["rows"][0]["state"] == "skipped_changed"
    old.write_text(original)
    target.write_text("occupied")
    assert rename_notes.main(preview) == 0 and json.loads(plan.read_text())["rows"][0]["class"] == "blocked"
    target.unlink()
    (papers / "other.md").write_text(original.replace("key: A", "key: B"))
    items.append({**items[0], "key": "B"})
    assert rename_notes.main(preview) == 0 and json.loads(plan.read_text())["counts"]["blocked"] == 2
    items.pop()
    assert rename_notes.main(preview) == 0
    assert rename_notes.main(apply) == 0 and target.read_text() == original and not old.exists()
    # Obsidian is told the vault by its id, never by the folder's name another vault can share.
    assert vaults == ["vault-id"]


def test_figure_link_preview_and_selected_writes(tmp_path, monkeypatch, capsys):
    from scripts import zotero_figure_links as figures
    from unittest.mock import Mock

    pdf = tmp_path / "paper.pdf"
    with fitz.open() as doc:
        page = doc.new_page()
        pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 8, 8), False)
        pix.clear_with(64)
        xref = page.insert_image(fitz.Rect(0, 0, 40, 40), stream=pix.tobytes("png"))
        (tmp_path / "figure.png").write_bytes(doc.extract_image(xref)["image"])
        doc.save(pdf)
    original = ("zotero://open-pdf/library/items/ABCDEFGH\n%% begin contents %%\n"
                "![[figure.png]]\n%% end contents %%\nAfter the figure.\n")
    note = tmp_path / "paper.md"
    note.write_text(original)
    monkeypatch.setattr(figures, "load_credentials", lambda: ("fixture-key", "7"))
    client = Mock()
    client.items.return_value = []
    client.create_items.return_value = {"successful": {"0": {"data": {"key": "ANNOT"}}}}
    monkeypatch.setattr(figures, "get_zotero_client", lambda *args: client)
    base = ["--note", str(note), "--pdf", str(pdf), "--vault-root", str(tmp_path)]
    assert figures.main(base) == 0
    link = json.loads(capsys.readouterr().out)["figures"][0]
    assert link["url"].endswith("ABCDEFGH?page=1") and not client.mock_calls
    assert note.read_text() == original
    assert figures.main([*base, "--write", "--replace-note-embeds"]) == 0
    link = json.loads(capsys.readouterr().out)["figures"][0]
    assert link["annotation_key"] == "ANNOT"
    client.create_items.assert_called_once()
    assert note.read_text() == original.replace("![[figure.png]]", link["markdown"])
