import importlib
import json
from argparse import Namespace
from datetime import date
from pathlib import Path
from io import BytesIO
from urllib.error import HTTPError
from unittest.mock import MagicMock

import pytest

from scripts import import_candidates as importer

crawl = importlib.import_module("scripts.research-readlist-semantic-scholar")


def test_anchor_crawl_pages_dates_and_merges_provenance(tmp_path, monkeypatch):
    anchor = tmp_path / "interest.md"
    anchor.write_text('# Topic\n- ignore\n## Recently Read\n- 2025-01-01: "Seed" -- note\n## Known Papers\n- Seed\n')
    assert crawl.anchor_seeds(anchor) == ["Seed"]
    hit = {"paperId": "x", "title": "Related", "publicationDate": "2025-03-01", "externalIds": {"DOI": "10.1234/x"}}
    seed = {"paperId": "seed", "title": "Seed", "publicationDate": "2023-01-01"}
    def graph(url, params):
        if url.endswith("search"):
            return {"data": [seed]}
        if url.endswith("citations"):
            return {"data": [{"citingPaper": hit, "isInfluential": True}]}
        if url.endswith("references") and params["offset"] == 0:
            return {"data": [{"citedPaper": dict(hit, title="Old", publicationDate="2023-01-01")}], "next": 1}
        if url.endswith("references"):
            return {"data": [{"citedPaper": hit}]}
        assert "recommendations/" in url
        return {"recommendedPapers": [hit]}
    monkeypatch.setattr(crawl, "request_json", graph)
    result = crawl.run(Namespace(anchor=anchor, since=date(2025, 1, 1), until=date(2025, 3, 31)))
    assert result["complete"] and len(result["candidates"]) == 1
    paper = result["candidates"][0]
    assert len(paper["sources"]) == 3 and paper["doi"] == "10.1234/x" and "interest" in paper["why"]
    assert crawl._identifier("https://arxiv.org/pdf/2503.12345.pdf") == "ARXIV:2503.12345"
    with pytest.raises(ValueError, match="date unresolved"):
        crawl._in_window({"year": 2025}, date(2025, 3, 1), date(2025, 3, 31))


def test_rate_limit_every_attempt(monkeypatch):
    slots, sleeps = [], []
    responses = iter([HTTPError("https://example.test", 429, "rate limited", {"Retry-After": "2"}, None),
                      BytesIO(b'{"data": []}')])
    def open_fake(*args, **kwargs):
        value = next(responses)
        if isinstance(value, HTTPError):
            raise value
        return value
    monkeypatch.setattr(crawl.paths, "setting", lambda name: "fake")
    monkeypatch.setattr(crawl, "urlopen", open_fake)
    monkeypatch.setattr(crawl.s2_limiter, "wait_for_slot", lambda: slots.append(1))
    monkeypatch.setattr(crawl.time, "sleep", sleeps.append)
    assert crawl.request_json("https://example.test") == {"data": []}
    assert slots == [1, 1] and sleeps == [2]


def test_import_preview_selection_and_partial_retry(tmp_path, monkeypatch):
    zot = MagicMock()
    zot.everything.side_effect = lambda items: items
    zot.collections.return_value = [{"key": "C", "data": {"name": "Selected"}}]
    parents = []
    zot.items.side_effect = lambda **kwargs: parents
    def create(items):
        parents.extend({"key": item["key"], "data": item} for item in items)
        return {"successful": {"0": parents[-1]}}
    zot.create_items.side_effect = create
    children = []
    zot.children.side_effect = lambda key: children
    def upload(files, parentid):
        assert parentid == parents[0]["key"]
        children.append({"key": "PDF", "data": {"itemType": "attachment", "contentType": "application/pdf", "md5": "hash"}})
        return {"success": [{"key": "PDF"}]}
    zot.attachment_simple.side_effect = upload
    row = {"id": "a", "title": "One paper", "doi": "10.1234/a", "pdf_url": "https://example.test/paper"}
    other = dict(row, id="b", title="Another paper", doi="10.1234/b")
    plan = importer.preview(zot, [row, other], "Selected")
    assert not zot.create_items.called and plan[0]["status"] == "create"
    with pytest.raises(ValueError):
        importer.apply(zot, [dict(row, title="changed")], plan, "Selected", tmp_path, 0)
    monkeypatch.setattr(importer, "download_pdf", lambda *args: None)
    result = importer.apply(zot, [row], plan, "Selected", tmp_path, 0)[0]
    assert result["status"] == "incomplete" and result["item_key"] == plan[0]["item_key"]
    monkeypatch.setattr(importer, "download_pdf", lambda *args: tmp_path / "fixture.pdf")
    for _ in range(2):
        result = importer.apply(zot, [row], plan, "Selected", tmp_path, 0)[0]
        assert result["status"] == "imported" and result["pdf"] == "PDF"
    assert zot.create_items.call_count == zot.attachment_simple.call_count == 1
    assert importer.preview(zot, [dict(row, title="New spelling")], "Selected")[0]["status"] == "exists"
    zot.collections.return_value *= 2
    with pytest.raises(ValueError, match="ambiguous"):
        importer.preview(zot, [row], "Selected")


@pytest.mark.parametrize("data,valid", [(b"%PDF-1.7\nbody", True), (b"<html>", False)])
def test_download_only_pdf(tmp_path, monkeypatch, data, valid):
    monkeypatch.setattr(importer, "urlopen", lambda *args, **kwargs: BytesIO(data))
    pdf = importer.download_pdf("https://example.test/paper", tmp_path, "test")
    if valid:
        assert pdf.read_bytes() == data
    else:
        assert pdf is None and not list(tmp_path.iterdir())


def test_import_attaches_a_pdf_that_lies_on_this_machine(tmp_path, monkeypatch):
    # One source master gave as a file, for a lesson: one item in the one collection, with that
    # file as its PDF. Nothing is downloaded, and nothing is written for a file that is no PDF.
    zot = MagicMock()
    zot.everything.side_effect = lambda items: items
    zot.collections.return_value = [{"key": "ARCH", "data": {"name": "04-archives"}},
                                    {"key": "C", "data": {"name": "3DV"}}]
    parents, children = [], []
    zot.items.side_effect = lambda **kwargs: parents
    zot.children.side_effect = lambda key: children
    def create(items):
        parents.extend({"key": item["key"], "data": item} for item in items)
        return {"successful": {"0": parents[-1]}}
    zot.create_items.side_effect = create
    def upload(files, parentid):
        children.append({"key": "PDF", "data": {"itemType": "attachment", "contentType": "application/pdf", "md5": "hash"}})
        return {"success": [{"key": "PDF"}]}
    zot.attachment_simple.side_effect = upload
    def no_network(*args, **kwargs):
        raise AssertionError("a PDF that lies on this machine is not downloaded")
    monkeypatch.setattr(importer, "urlopen", no_network)
    pdf = tmp_path / "Stupid SH Tricks.pdf"
    pdf.write_bytes(b"%PDF-1.7\nbody")
    page = tmp_path / "page.html"
    page.write_bytes(b"<html>")
    row = {"id": "source", "title": "Stupid Spherical Harmonics Tricks", "authors": ["Peter-Pike Sloan"],
           "year": 2008, "pdf_path": str(pdf)}

    plan = importer.preview(zot, [row], "04-archives")
    assert not zot.create_items.called
    assert plan[0]["status"] == "create" and plan[0]["collection"] == "ARCH" and plan[0]["pdf_path"] == str(pdf)
    assert plan[0]["item"]["itemType"] == "document" and plan[0]["item"]["collections"] == ["ARCH"]
    # A row with a title alone, and a file that is no PDF or is not there, are skipped: nothing is made.
    skipped = importer.preview(zot, [{"id": "t", "title": "Only a title"},
                                     dict(row, id="h", title="A page", pdf_path=str(page)),
                                     dict(row, id="m", title="Not there", pdf_path=str(tmp_path / "missing.pdf"))], "04-archives")
    assert [entry["status"] for entry in skipped] == ["skip", "skip", "skip"]
    assert [entry["why"] for entry in skipped[1:]] == ["pdf_path names no PDF file"] * 2
    # A plan made for another file does not carry this one.
    with pytest.raises(ValueError, match="differs from preview"):
        importer.apply(zot, [dict(row, pdf_path=str(page))], plan, "04-archives", tmp_path / "downloads", 0)
    assert not zot.create_items.called

    result = importer.apply(zot, [row], plan, "04-archives", tmp_path / "downloads", 0)[0]
    assert result == {"candidate": "source", "status": "imported", "item_key": plan[0]["item_key"], "pdf": "PDF"}
    zot.create_items.assert_called_once()
    created = zot.create_items.call_args.args[0][0]
    assert created["collections"] == ["ARCH"] and created["key"] == plan[0]["item_key"]
    zot.attachment_simple.assert_called_once_with([str(pdf)], parentid=plan[0]["item_key"])
    assert pdf.read_bytes() == b"%PDF-1.7\nbody" and not (tmp_path / "downloads").exists()
    # Sent again, Zotero holds it: nothing is made a second time.
    assert importer.preview(zot, [row], "04-archives")[0]["status"] == "exists"
    # The file went away after the plan: the item stands and its PDF is said to be missing.
    parents.clear(), children.clear()
    later = dict(row, id="later", title="Another source")
    plan = importer.preview(zot, [later], "04-archives")
    pdf.unlink()
    result = importer.apply(zot, [later], plan, "04-archives", tmp_path / "downloads", 0)[0]
    assert result["status"] == "incomplete" and result["error"] == "PDF missing or invalid"
    assert result["item_key"] == plan[0]["item_key"] and zot.attachment_simple.call_count == 1


def test_the_two_commands_that_save_one_source(tmp_path, monkeypatch, capsys):
    # As the skill `zotero-read` gives them: --preview into a plan file, then --apply --plan.
    zot = MagicMock()
    zot.everything.side_effect = lambda items: items
    zot.collections.return_value = [{"key": "ARCH", "data": {"name": "04-archives"}}]
    parents, children = [], []
    zot.items.side_effect = lambda **kwargs: parents
    zot.children.side_effect = lambda key: children
    def create(items):
        parents.extend({"key": item["key"], "data": item} for item in items)
        return {"successful": {"0": parents[-1]}}
    zot.create_items.side_effect = create
    def upload(files, parentid):
        children.append({"key": "PDF", "data": {"itemType": "attachment", "contentType": "application/pdf", "md5": "hash"}})
        return {"success": [{"key": "PDF"}]}
    zot.attachment_simple.side_effect = upload
    monkeypatch.setattr(importer.zotero_local, "connect", lambda: (zot, None))
    pdf = tmp_path / "notes.pdf"
    pdf.write_bytes(b"%PDF-1.7\nbody")
    rows, plan = tmp_path / "row.json", tmp_path / "plan.json"
    rows.write_text(json.dumps([{"id": "source", "title": "Lecture notes", "pdf_path": str(pdf)}]))

    assert importer.main(["--candidates", str(rows), "--collection", "04-archives", "--preview"]) == 0
    plan.write_text(capsys.readouterr().out)
    assert json.loads(plan.read_text())["write"] == "allowed"
    assert json.loads(plan.read_text())["items"][0]["status"] == "create" and not zot.create_items.called
    assert importer.main(["--candidates", str(rows), "--collection", "04-archives", "--apply", "--plan", str(plan)]) == 0
    saved = json.loads(capsys.readouterr().out)["items"]
    assert saved == [{"candidate": "source", "status": "imported", "item_key": parents[0]["key"], "pdf": "PDF"}]
    # Zotero has no collection of that name: the script stops, and makes none.
    zot.collections.return_value = []
    with pytest.raises(SystemExit) as stop:
        importer.main(["--candidates", str(rows), "--collection", "04-archives", "--preview"])
    assert stop.value.code == 1 and "Missing or ambiguous Zotero collection: 04-archives" in capsys.readouterr().err
    assert not zot.create_collections.called and zot.create_items.call_count == 1
    # With no right to write, the preview says what master must do first, and the save stops
    # before it fetches or writes anything.
    zot.collections.return_value = [{"key": "ARCH", "data": {"name": "04-archives"}}]
    allow = importer.zotero_local.ALLOW
    monkeypatch.setattr(importer.zotero_local, "connect", lambda: (zot, allow))
    assert importer.main(["--candidates", str(rows), "--collection", "04-archives", "--preview"]) == 0
    assert json.loads(capsys.readouterr().out)["write"] == allow
    zot.reset_mock()
    with pytest.raises(SystemExit) as stop:
        importer.main(["--candidates", str(rows), "--collection", "04-archives", "--apply", "--plan", str(plan)])
    assert stop.value.code == 1 and capsys.readouterr().err == allow + "\n" and not zot.method_calls


def test_a_candidate_with_no_pdf_path_is_planned_as_before(tmp_path):
    # The Console's import: a row that names no file keeps its item type and its plan's keys.
    zot = MagicMock()
    zot.everything.side_effect = lambda items: items
    zot.collections.return_value = [{"key": "C", "data": {"name": "3DV"}}]
    zot.items.side_effect = lambda **kwargs: []
    entry = importer.preview(zot, [{"id": "a", "title": "A page", "url": "https://example.test/page"}], "3DV")[0]
    assert entry["item"]["itemType"] == "webpage" and entry["pdf_url"] is None
    assert set(entry) == {"candidate", "title", "collection", "metadata", "status", "item_key", "item", "pdf_url"}


def test_partial_crawl_retains_good_hits_and_reports_failed_sources(tmp_path, monkeypatch):
    anchor = tmp_path / "topic.md"
    anchor.write_text("## Known papers\n- Seed\n")
    seed = {"paperId": "x", "title": "Seed"}
    monkeypatch.setattr(crawl, "resolve_seed", lambda title: seed)
    def respond(url, params):
        if url.endswith("references"):
            return {"data": [{"citedPaper": {"paperId": "ok", "title": "Kept", "publicationDate": "2025-01-02"}},
                             {"citedPaper": {"paperId": "miss", "title": "Uncertain", "year": 2025}}]}
        if url.endswith("miss"):
            return {"title": "Uncertain", "year": 2025}
        if url.endswith("citations"):
            raise OSError("temporary outage")
        return {"recommendedPapers": []}
    monkeypatch.setattr(crawl, "request_json", respond)
    result = crawl.run(Namespace(anchor=anchor, since=date(2025, 1, 1), until=date(2025, 1, 31)))
    assert not result["complete"]
    assert [p["title"] for p in result["candidates"]] == ["Kept"]
    assert "date unresolved" in result["errors"][0]["error"] and "temporary outage" in result["errors"][0]["error"]
