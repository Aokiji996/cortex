import hashlib
import json
import shutil
from pathlib import Path
from unittest.mock import MagicMock

import fitz
import pytest

from scripts import import_candidates as importer, locks, survey_add as survey

# What a survey may call of Zotero: it reads, makes an item with its PDF, and removes only the
# item it made a moment before.
READS = {"everything", "collections", "top", "children", "last_modified_version", "item"}
WRITES = {"create_items", "attachment_simple", "delete_item"}


class Library:
    """A Zotero of one test: its papers, their attachments and its version, behind the client's calls."""

    def __init__(self, tmp_path):
        self.items, self.pdfs, self.version = [], {}, 10
        self.zot = zot = MagicMock()
        zot.everything.side_effect = lambda found: found
        zot.collections.return_value = [{"key": "WAIT", "data": {"name": "00-waitlist"}},
                                        {"key": "TEST", "data": {"name": "00-test"}},
                                        {"key": "C3DV", "data": {"name": "3DV"}}]
        zot.last_modified_version.side_effect = lambda: self.version
        zot.top.side_effect = lambda since=None: [i for i in self.items if since is None or i["version"] > since]
        zot.children.side_effect = lambda key: self.pdfs.get(key, [])
        zot.item.side_effect = lambda key: next(i for i in self.items if i["key"] == key)
        zot.create_items.side_effect = self.create
        zot.attachment_simple.side_effect = self.upload
        zot.delete_item.side_effect = self.delete
        self.uploaded, self.stored = tmp_path / "uploaded", {}

    def hold(self, key, **data):
        self.version += 1
        self.items.append({"key": key, "version": self.version, "data": {"itemType": "journalArticle", **data}})

    def create(self, items):
        for item in items:
            self.hold(item["key"], **{k: v for k, v in item.items() if k not in ("key", "version")})
        return {"successful": {"0": self.items[-1]}}

    def upload(self, files, parentid):
        # As the Zotero app stores a file: a copy in its storage folder, under the attachment.
        key = "PDF" + parentid[:5]
        self.stored[key] = self.uploaded / key / Path(files[0]).name
        self.stored[key].parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(files[0], self.stored[key])
        self.pdfs[parentid] = [{"key": key, "data": {
            "itemType": "attachment", "linkMode": "imported_file", "contentType": "application/pdf",
            "md5": hashlib.md5(self.stored[key].read_bytes()).hexdigest()}}]
        return {"success": [{"key": key}]}

    def delete(self, item):
        self.items.remove(item)
        self.pdfs.pop(item["key"], None)

    def calls(self):
        return {call[0].split(".")[0] for call in self.zot.method_calls}


@pytest.fixture
def pdf(tmp_path):
    # A real PDF of one page, as an open copy of a work would be.
    path = tmp_path / "open copy.pdf"
    with fitz.open() as doc:
        doc.new_page()
        doc.save(path)
    return path


@pytest.fixture
def library(tmp_path, monkeypatch, pdf):
    # No test reaches Zotero or the network: the client is this test's own, an address answers
    # from this test's files, and the lock lies in this test's folder.
    lib = Library(tmp_path)
    lib.open_copies = {"https://arxiv.org/pdf/2308.04079": pdf, "https://example.org/surfels.pdf": pdf}
    def no_network(*args, **kwargs):
        raise AssertionError("a test fetches nothing")
    def download(url, folder, stem):
        if url not in lib.open_copies:
            raise OSError("404")
        folder.mkdir(parents=True, exist_ok=True)
        return shutil.copy(lib.open_copies[url], folder / f"{stem}.pdf")
    monkeypatch.setattr(importer, "urlopen", no_network)
    monkeypatch.setattr(importer, "download_pdf", download)
    monkeypatch.setattr(survey.zotero_local, "connect", lambda: (lib.zot, None))
    monkeypatch.setattr(survey.zotero_local, "stored_file", lambda zot, key: lib.stored.get(key))
    monkeypatch.setattr(survey, "LOCK", tmp_path / "cache" / "survey_add.lock")
    return lib


SURFELS = {"title": "Surfels: Surface Elements as Rendering Primitives", "authors": ["Hanspeter Pfister", "Matthias Zwicker"],
           "year": 2000, "venue": "SIGGRAPH", "doi": "10.1145/344779.344936",
           "pdf_url": "https://example.org/surfels.pdf", "used_as": "source"}
SPLATTING = {"title": "Surface splatting", "authors": ["Matthias Zwicker"], "year": 2001,
             "doi": "https://doi.org/10.1145/383259.383300", "used_as": "source"}
GAUSSIANS = {"title": "3D Gaussian Splatting for Real-Time Radiance Field Rendering", "authors": ["Bernhard Kerbl"],
             "year": 2023, "arxiv_id": "2308.04079v2", "used_as": "baseline"}
CLOSED = {"title": "A Paper Behind a Wall", "authors": ["Ada Closed"], "year": 2019, "doi": "10.9999/wall", "used_as": "competitor"}


def run(tmp_path, capsys, works, *flags):
    file = tmp_path / "works.json"
    file.write_text(json.dumps(works))
    code = survey.main([str(file), *flags])
    return code, json.loads(capsys.readouterr().out)


def test_the_dry_run_prints_the_three_lists_and_writes_nothing(tmp_path, capsys, library):
    library.hold("HELD", title="Surface Splatting", DOI="10.1145/383259.383300", collections=["TEST"])
    code, out = run(tmp_path, capsys, [SURFELS, SPLATTING, GAUSSIANS, CLOSED])
    assert code == 0 and out["dry_run"] and out["collection"] == "00-waitlist" and out["write"] == "allowed"
    assert list(out)[0] == "write"
    # Zotero holds it, in a collection the pages leave out: it is named by the key it has there.
    assert out["in_zotero"] == [{"work": 2, "title": "Surface splatting", "used_as": "source",
                                 "item_key": "HELD", "matched_by": "doi"}]
    assert out["would_add"] == [
        {"work": 1, "title": SURFELS["title"], "used_as": "source", "pdf_from": "https://example.org/surfels.pdf"},
        {"work": 3, "title": GAUSSIANS["title"], "used_as": "baseline", "pdf_from": "https://arxiv.org/pdf/2308.04079"}]
    # No open PDF of it: it would not be added, and the line holds what master needs to add it by hand.
    assert out["not_added"] == [{"work": 4, "title": "A Paper Behind a Wall", "used_as": "competitor",
                                 "authors": ["Ada Closed"], "year": 2019, "link": "https://doi.org/10.9999/wall",
                                 "why": "no PDF found"}]
    assert library.calls() <= READS and len(library.items) == 1


def test_a_work_is_added_with_its_pdf_and_nothing_else_is_touched(tmp_path, capsys, library, pdf):
    library.hold("HELD", title="Surface Splatting", DOI="10.1145/383259.383300", collections=["C3DV"])
    before = json.dumps(library.items[0], sort_keys=True)
    code, out = run(tmp_path, capsys, [SURFELS, SPLATTING, GAUSSIANS, CLOSED], "--add")
    assert code == 0 and not out["dry_run"]
    assert [entry["item_key"] for entry in out["in_zotero"]] == ["HELD"]
    assert [entry["why"] for entry in out["not_added"]] == ["no PDF found"]
    surfels, gaussians = out["added"]
    made = {item["key"]: item["data"] for item in library.items[1:]}
    assert list(made) == [surfels["item_key"], gaussians["item_key"]]
    assert all(data["collections"] == ["WAIT"] for data in made.values())
    # Each new item holds its PDF, and the command looked at it after the write.
    md5 = hashlib.md5(pdf.read_bytes()).hexdigest()
    for entry in out["added"]:
        (attachment,) = library.pdfs[entry["item_key"]]
        assert attachment["key"] == entry["pdf"] and attachment["data"]["md5"] == md5
    assert surfels["pdf_from"] == "https://example.org/surfels.pdf"
    # Its file is named as the Zotero app names one it stores.
    assert library.stored[surfels["pdf"]].name == "Pfister and Zwicker - 2000 - Surfels Surface Elements as Rendering Primitives.pdf"
    # The paper Zotero held is as it was, in its own collection; nothing was removed.
    assert json.dumps(library.items[0], sort_keys=True) == before
    assert library.calls() <= READS | {"create_items", "attachment_simple"}
    # Run again, Zotero holds them: nothing is made a second time.
    code, out = run(tmp_path, capsys, [SURFELS, SPLATTING, GAUSSIANS], "--add")
    assert code == 0 and len(out["in_zotero"]) == 3 and not out["added"] and len(library.items) == 3


@pytest.mark.parametrize("held, by", [
    # The same DOI, however it is written.
    ({"title": "Another title", "DOI": "10.1145/344779.344936"}, "doi"),
    ({"title": "Another title", "url": "https://doi.org/10.1145/344779.344936", "doi": "DOI: 10.1145/344779.344936"}, "doi"),
    # A published paper Zotero holds by its DOI, with the title in its own case and marks.
    ({"title": "{Surfels}: surface elements as \\textit{rendering} primitives.", "DOI": "10.1000/other",
      "creators": [{"creatorType": "author", "firstName": "H.", "lastName": "Pfister"}], "date": "2001-03"}, "title"),
    # No author on Zotero's side: the year decides, a year apart at most.
    ({"title": "Surfels - Surface Elements as Rendering Primitives", "date": "2001"}, "title"),
    ({"title": "SURFELS: SURFACE ELEMENTS AS RENDERING PRIMITIVES"}, "title"),
])
def test_a_work_zotero_holds_is_found_and_never_added(tmp_path, capsys, library, held, by):
    library.hold("HELD", collections=["WAIT"], **held)
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert code == 0 and not out["added"] and not out["not_added"]
    assert [(entry["item_key"], entry["matched_by"]) for entry in out["in_zotero"]] == [("HELD", by)]
    assert library.calls() <= READS


@pytest.mark.parametrize("held", [
    {"extra": "arXiv: 2308.04079"}, {"url": "https://arxiv.org/abs/2308.04079v1"},
    {"DOI": "10.48550/arXiv.2308.04079"}, {"archiveID": "arXiv:2308.04079v5"},
])
def test_every_version_of_a_preprint_is_one_work(tmp_path, capsys, library, held):
    library.hold("HELD", title="3DGS", **held)
    code, out = run(tmp_path, capsys, [GAUSSIANS], "--add")
    assert [(entry["item_key"], entry["matched_by"]) for entry in out["in_zotero"]] == [("HELD", "arxiv")]
    assert library.calls() <= READS


@pytest.mark.parametrize("held", [
    {"title": "Surfels: Surface Elements as Rendering Primitives", "creators": [{"lastName": "Other"}], "date": "2000"},
    {"title": "Surfels: Surface Elements as Rendering Primitives", "date": "2010"},
    {"title": "Surfels"},
])
def test_another_work_of_a_like_title_is_not_taken_for_it(tmp_path, capsys, library, held):
    library.hold("HELD", **held)
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert code == 0 and not out["in_zotero"] and len(out["added"]) == 1


def test_a_file_that_is_no_pdf_adds_nothing(tmp_path, capsys, library, pdf):
    # A page of a site under a PDF's name, an empty file, a cut file, an address that answers
    # nothing: no item is made for any of them.
    page, empty, cut = tmp_path / "page.pdf", tmp_path / "empty.pdf", tmp_path / "cut.pdf"
    page.write_bytes(b"<html><body>Sign in to read</body></html>")
    empty.write_bytes(b"")
    cut.write_bytes(b"%PDF-1.7\n")
    library.open_copies["https://example.org/page.pdf"] = page
    works = [dict(CLOSED, title=f"Work {n}", doi=f"10.9999/{n}", **source) for n, source in enumerate([
        {"pdf_path": str(page)}, {"pdf_path": str(empty)}, {"pdf_path": str(cut)},
        {"pdf_path": str(tmp_path / "missing.pdf")}, {"pdf_url": "https://example.org/page.pdf"},
        {"pdf_url": "https://example.org/gone.pdf"}])]
    code, out = run(tmp_path, capsys, works, "--add")
    assert code == 0 and not out["added"] and [entry["why"] for entry in out["not_added"]] == ["no PDF found"] * 6
    assert not library.items and library.calls() <= READS
    # A file that is no PDF gives way to an address that holds one.
    code, out = run(tmp_path, capsys, [dict(SURFELS, pdf_path=str(page))], "--add")
    assert [entry["pdf_from"] for entry in out["added"]] == ["https://example.org/surfels.pdf"]
    code, out = run(tmp_path, capsys, [dict(CLOSED, pdf_path=str(pdf))], "--add")
    assert [entry["pdf_from"] for entry in out["added"]] == [str(pdf)]


@pytest.mark.parametrize("fault", ["upload refused", "upload raises", "another file", "no attachment", "a page"])
def test_an_item_that_did_not_get_its_pdf_is_removed_again(tmp_path, capsys, library, fault):
    def upload(files, parentid):
        if fault == "upload refused":
            return {"failure": [{"key": "X"}]}
        if fault == "upload raises":
            raise OSError("connection lost")
        child = {"key": "PDFX", "data": {"itemType": "attachment", "contentType": "application/pdf", "md5": "0" * 32}}
        if fault == "a page":
            child["data"].update(contentType="text/html", md5=hashlib.md5(open(files[0], "rb").read()).hexdigest())
        library.pdfs[parentid] = [] if fault == "no attachment" else [child]
        return {"success": [{"key": "PDFX"}]}
    library.zot.attachment_simple.side_effect = upload
    code, out = run(tmp_path, capsys, [SURFELS, GAUSSIANS], "--add")
    assert code == 1 and not out["added"] and not out["in_zotero"]
    assert all(entry["failed"] and "the new item was removed again" in entry["why"] for entry in out["not_added"])
    # Each item was made, and each is gone again: none stands without its PDF.
    assert library.zot.create_items.call_count == library.zot.delete_item.call_count == 2
    assert not library.items and not library.pdfs


def test_an_item_that_cannot_be_removed_is_named_for_master(tmp_path, capsys, library):
    library.zot.attachment_simple.side_effect = OSError("connection lost")
    library.zot.delete_item.side_effect = OSError("still lost")
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    key = library.items[0]["key"]
    assert code == 1 and f"the new item {key} has no PDF and could not be removed" in out["not_added"][0]["why"]
    assert "remove it by hand" in out["not_added"][0]["why"]


def test_zotero_refusing_an_item_fails_that_work_alone(tmp_path, capsys, library):
    accept = library.create
    def create(items):
        if items[0]["title"] == SURFELS["title"]:
            return {"failed": {"0": {"code": 403}}}
        return accept(items)
    library.zot.create_items.side_effect = create
    code, out = run(tmp_path, capsys, [SURFELS, GAUSSIANS], "--add")
    assert code == 1 and [entry["title"] for entry in out["added"]] == [GAUSSIANS["title"]]
    assert out["not_added"][0]["why"] == "Zotero refused the item" and not library.zot.delete_item.called
    # Zotero's own words, where it gives them, stand in the why.
    library.zot.create_items.side_effect = lambda items: {"failed": {"0": {"code": 403, "message": "Write access denied"}}}
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert out["not_added"][0]["why"] == "Zotero refused the item: Write access denied"


def test_a_work_another_survey_added_meanwhile_is_not_added_twice(tmp_path, capsys, library):
    # Another reader's survey adds the same work after this one looked at the library and
    # before it writes: the look right before the write finds it.
    def download(url, folder, stem):
        library.hold("THEIRS", title="Surfels: surface elements as rendering primitives",
                     creators=[{"lastName": "Pfister"}], collections=["WAIT"])
        folder.mkdir(parents=True, exist_ok=True)
        return shutil.copy(library.open_copies[url], folder / f"{stem}.pdf")
    importer.download_pdf = download  # the fixture's monkeypatch puts the module's own back
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert code == 0 and not out["added"] and not library.zot.create_items.called
    assert [(entry["item_key"], entry["matched_by"]) for entry in out["in_zotero"]] == [("THEIRS", "title")]
    library.zot.top.assert_called_with(since=10)


def test_the_last_look_and_the_write_are_made_under_one_lock(tmp_path, capsys, library):
    # Two surveys on this machine: the second waits at the lock until the first has written,
    # so its own last look sees what the first made.
    seen = []
    def locked():
        with survey.LOCK.open("a") as other:
            if not locks.take(other, wait=False):
                return True
            locks.give(other)
            return False
    top, create = library.zot.top.side_effect, library.create
    def looked(since=None):
        seen.append(("look", since, survey.LOCK.exists() and locked()))
        return top(since=since)
    def made(items):
        seen.append(("write", None, locked()))
        return create(items)
    library.zot.top.side_effect, library.zot.create_items.side_effect = looked, made
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert code == 0 and len(out["added"]) == 1
    assert seen == [("look", None, False), ("look", 10, True), ("write", None, True)] and not locked()


def test_only_a_work_the_read_uses_is_added_and_only_once(tmp_path, capsys, library):
    hit = dict(SURFELS, title="A search hit", doi="10.1234/hit", used_as=None)
    twin = dict(SURFELS, title="Surfels", used_as="baseline")
    bare = {"title": "Only a title", "used_as": "competitor"}
    code, out = run(tmp_path, capsys, [hit, SURFELS, twin, bare], "--add")
    assert code == 0 and [entry["work"] for entry in out["added"]] == [2]
    assert [entry["why"] for entry in out["not_added"]] == [
        "used_as names no use in the read: baseline, source, competitor", "the same work as row 2",
        "no title, or nothing that says where the work is"]
    assert library.zot.create_items.call_count == 1


def test_nothing_is_done_without_the_collection(tmp_path, capsys, library):
    file = tmp_path / "works.json"
    file.write_text(json.dumps([SURFELS]))
    library.zot.collections.return_value = [{"key": "C3DV", "data": {"name": "3DV"}}]
    with pytest.raises(SystemExit) as stop:
        survey.main([str(file), "--add"])
    assert stop.value.code == 1 and "Missing or ambiguous Zotero collection: 00-waitlist" in capsys.readouterr().err
    assert not library.calls() & (WRITES | {"create_collections"})
    file.write_text(json.dumps({"works": []}))
    with pytest.raises(SystemExit):
        survey.main([str(file)])
    assert "Expected a list of rows" in capsys.readouterr().err


def test_a_file_zotero_holds_outside_its_storage_folder_is_no_pdf_of_the_item(tmp_path, capsys, library):
    # The attachment says it holds the file, and Zotero's storage folder has none, or another.
    upload = library.upload
    def elsewhere(files, parentid):
        answer = upload(files, parentid)
        library.stored.clear()
        return answer
    library.zot.attachment_simple.side_effect = elsewhere
    code, out = run(tmp_path, capsys, [SURFELS], "--add")
    assert code == 1 and not out["added"] and not library.items
    assert out["not_added"][0]["why"] == ("Zotero does not hold the PDF in its storage folder under the new item; "
                                          "the new item was removed again")


def test_with_no_right_to_write_the_dry_run_says_so_first_and_the_add_stops(tmp_path, capsys, library, monkeypatch):
    allow = survey.zotero_local.ALLOW
    monkeypatch.setattr(survey.zotero_local, "connect", lambda: (library.zot, allow))
    code, out = run(tmp_path, capsys, [SURFELS, GAUSSIANS])
    assert code == 0 and list(out)[0] == "write" and out["write"].startswith("allow writes in Zotero: ")
    assert len(out["would_add"]) == 2
    # The add stops before it looks at Zotero or fetches anything, and says what master must do.
    library.zot.reset_mock()
    importer.download_pdf = lambda *args: pytest.fail("nothing is fetched")
    file = tmp_path / "works.json"
    file.write_text(json.dumps([SURFELS]))
    with pytest.raises(SystemExit) as stop:
        survey.main([str(file), "--add"])
    assert stop.value.code == 1 and capsys.readouterr().err == allow + "\n"
    assert not library.zot.method_calls


def test_nothing_is_done_without_the_zotero_app(tmp_path, capsys):
    # Nothing answers at the app's address in a test: the command says to start Zotero.
    file = tmp_path / "works.json"
    file.write_text(json.dumps([SURFELS]))
    with pytest.raises(SystemExit) as stop:
        survey.main([str(file)])
    assert stop.value.code == 1 and capsys.readouterr().err.startswith("start Zotero: nothing answers at 127.0.0.1:")
