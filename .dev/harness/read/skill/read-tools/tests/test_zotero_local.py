import hashlib
import json
import shutil

import fitz
import pytest

from scripts import import_candidates as importer, paths, survey_add as survey, zotero_local
from tests.local_zotero import LocalZotero

KEY = "the-key-zotero-gave"
SURFELS = {"title": "Surfels: Surface Elements as Rendering Primitives", "authors": ["Hanspeter Pfister", "Matthias Zwicker"],
           "year": 2000, "doi": "10.1145/344779.344936", "pdf_url": "https://example.org/surfels.pdf", "used_as": "source"}
SPLATTING = {"title": "Surface splatting", "authors": ["Matthias Zwicker"], "year": 2001,
             "doi": "10.1145/383259.383300", "pdf_url": "https://example.org/splatting.pdf", "used_as": "source"}


@pytest.fixture
def zotero(tmp_path, monkeypatch):
    # The Zotero app of this test: the stand-in of its local API, and the key it gave, saved
    # where the Zotero MCP server saves it.
    app = LocalZotero(tmp_path / "zotero", key=KEY)
    monkeypatch.setattr(paths, "ZOTERO_APP", app.address)
    save_key(remember=True, server_id=app.server_id)
    yield app
    app.close()


def save_key(**local_api):
    paths.ZOTERO_WRITE_KEY.write_text(json.dumps({"semantic_search": {}, "local_api": {
        "key": KEY, "app_name": "Zotero MCP", **local_api}}))


@pytest.fixture
def pdf(tmp_path, monkeypatch):
    path = tmp_path / "open copy.pdf"
    with fitz.open() as doc:
        doc.new_page()
        doc.save(path)
    def download(url, folder, stem):
        folder.mkdir(parents=True, exist_ok=True)
        return shutil.copy(path, folder / f"{stem}.pdf")
    monkeypatch.setattr(importer, "download_pdf", download)
    return path


def test_a_zotero_that_may_be_written_to(zotero):
    zot, cannot = zotero_local.connect()
    assert cannot is None and zot.local_api_key == KEY and zot.server_id == zotero.server_id
    # Zotero was asked with a write of nothing, and nothing was written.
    assert zotero.writes_made() == [("POST", "/api/users/0/items")] and not zotero.items


@pytest.mark.parametrize("change, said", [
    (lambda app: paths.ZOTERO_WRITE_KEY.unlink(), zotero_local.ALLOW),
    (lambda app: save_key(remember=False, server_id=app.server_id), zotero_local.ALLOW),
    (lambda app: save_key(remember=True, server_id="ANOTHERDB"), zotero_local.AGAIN + ": the saved key is for another Zotero database"),
    (lambda app: app.keys.clear(), zotero_local.AGAIN + ": Zotero refuses the saved key (Invalid or expired API key)"),
    (lambda app: setattr(app, "writes", False), "update Zotero to version 10 or later: this one takes no writes from other programs"),
])
def test_what_stops_a_write_is_said_in_one_line(zotero, change, said):
    change(zotero)
    zot, cannot = zotero_local.connect()
    assert cannot == said and zot.local_api_key is None and KEY not in cannot


def test_a_zotero_that_cannot_be_read_stops_everything(zotero, monkeypatch):
    zotero.enabled = False
    with pytest.raises(ValueError, match="turn on Zotero's local API"):
        zotero_local.connect()
    zotero.close()
    with pytest.raises(ValueError, match="^start Zotero: nothing answers at 127.0.0.1:"):
        zotero_local.connect()


def run(tmp_path, capsys, works, *flags):
    file = tmp_path / "works.json"
    file.write_text(json.dumps(works))
    code = survey.main([str(file), *flags])
    out = capsys.readouterr().out
    assert KEY not in out
    return code, json.loads(out)


def test_a_survey_adds_its_work_through_the_zotero_app(tmp_path, capsys, monkeypatch, zotero, pdf):
    monkeypatch.setattr(survey, "LOCK", tmp_path / "survey_add.lock")
    zotero.hold("HELD", itemType="journalArticle", title="Surface Splatting", DOI="10.1145/383259.383300",
                collections=["C3DV"])
    code, out = run(tmp_path, capsys, [SURFELS, SPLATTING])
    assert code == 0 and out["write"] == "allowed" and len(out["would_add"]) == 1
    assert [(e["item_key"], e["matched_by"]) for e in out["in_zotero"]] == [("HELD", "doi")]
    assert zotero.writes_made() == [("POST", "/api/users/0/items")]

    code, out = run(tmp_path, capsys, [SURFELS, SPLATTING], "--add")
    assert code == 0 and not out["not_added"]
    (added,) = out["added"]
    item, attachment = zotero.items[added["item_key"]], zotero.items[added["pdf"]]
    assert item["data"]["collections"] == ["WAIT"] and item["data"]["title"] == SURFELS["title"]
    assert attachment["data"]["parentItem"] == added["item_key"]
    assert attachment["data"]["linkMode"] == "imported_file" and attachment["data"]["contentType"] == "application/pdf"
    # The PDF lies in Zotero's storage folder under its attachment, as the app stores a file.
    stored = zotero.storage / added["pdf"] / "Pfister and Zwicker - 2000 - Surfels Surface Elements as Rendering Primitives.pdf"
    assert stored.read_bytes() == pdf.read_bytes()
    assert attachment["data"]["md5"] == hashlib.md5(pdf.read_bytes()).hexdigest()
    assert len(zotero.items) == 3


def test_a_file_zotero_refuses_is_said_in_its_words_and_the_item_removed(tmp_path, capsys, monkeypatch, zotero, pdf):
    monkeypatch.setattr(survey, "LOCK", tmp_path / "survey_add.lock")
    zotero.refuse["file"] = (403, "File editing denied")
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert code == 1 and not out["added"] and not zotero.items
    (entry,) = out["not_added"]
    assert entry["failed"] and entry["why"] == ("Zotero answered 403: File editing denied; "
                                                "the new item was removed again")
    zotero.refuse = {"item": (400, "Unknown itemType 'preprint'")}
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert out["not_added"][0]["why"] == "Zotero refused the item: Unknown itemType 'preprint'" and not zotero.items


def test_with_no_right_to_write_nothing_is_fetched_or_written(tmp_path, capsys, monkeypatch, zotero, pdf):
    paths.ZOTERO_WRITE_KEY.unlink()
    code, out = run(tmp_path, capsys, [SURFELS])
    assert code == 0 and out["write"] == zotero_local.ALLOW and len(out["would_add"]) == 1
    monkeypatch.setattr(importer, "download_pdf", lambda *args: pytest.fail("nothing is fetched"))
    file = tmp_path / "works.json"
    with pytest.raises(SystemExit) as stop:
        survey.main([str(file), "--add"])
    assert stop.value.code == 1 and capsys.readouterr().err == zotero_local.ALLOW + "\n"
    assert not zotero.writes_made() and not zotero.items


def test_an_import_saves_its_source_through_the_zotero_app(tmp_path, capsys, zotero, pdf):
    zotero.collections.append({"key": "ARCH", "name": "04-archives"})
    rows, plan = tmp_path / "row.json", tmp_path / "plan.json"
    rows.write_text(json.dumps([{"id": "source", "title": "Lecture notes", "pdf_path": str(pdf)}]))
    assert importer.main(["--candidates", str(rows), "--collection", "04-archives", "--preview"]) == 0
    plan.write_text(capsys.readouterr().out)
    assert json.loads(plan.read_text())["write"] == "allowed"
    assert importer.main(["--candidates", str(rows), "--collection", "04-archives", "--apply", "--plan", str(plan)]) == 0
    (saved,) = json.loads(capsys.readouterr().out)["items"]
    assert saved["status"] == "imported" and zotero.items[saved["item_key"]]["data"]["collections"] == ["ARCH"]
    assert (zotero.storage / saved["pdf"] / pdf.name).read_bytes() == pdf.read_bytes()
