import copy
import json

import pytest

from scripts import paths, survey_add as survey, zotero_local, zotero_upkeep as upkeep
from tests.local_zotero import LocalZotero

KEY = "the-key-zotero-gave"
VAN = [{"creatorType": "author", "firstName": "Jianyuan", "lastName": "Wang"}]
LI = [{"creatorType": "author", "firstName": "Jiaman", "lastName": "Li"}]


@pytest.fixture
def zotero(tmp_path, monkeypatch):
    app = LocalZotero(tmp_path / "zotero", key=KEY)
    monkeypatch.setattr(paths, "ZOTERO_APP", app.address)
    monkeypatch.setattr(survey, "LOCK", tmp_path / "zotero.lock")
    paths.ZOTERO_WRITE_KEY.write_text(json.dumps({"local_api": {
        "key": KEY, "remember": True, "server_id": app.server_id}}))
    hold(app)
    yield app
    # Whatever a test did, nothing was erased.
    assert not [r for r in app.requests if r[0] == "DELETE"]
    app.close()


def paper(app, key, kind, title, day="2025-01-01", **data):
    app.hold(key, itemType=kind, title=title, dateAdded=f"{day}T00:00:00Z", dateModified=f"{day}T00:00:00Z",
             **{"creators": VAN, "collections": [], "tags": [], "relations": {}, **data})


def under(app, key, parent, kind, **data):
    day = "2025-01-01T00:00:00Z"
    app.hold(key, itemType=kind, parentItem=parent, tags=[], relations={}, dateAdded=day, dateModified=day, **data)


def pdf(app, key, parent, marks=0):
    under(app, key, parent, "attachment", contentType="application/pdf", title="PDF", filename="a.pdf")
    for n in range(marks):
        under(app, f"{key}M{n}", key, "annotation", annotationType="highlight", annotationText=f"mark {n}")


def hold(app):
    # A preprint and its published copy, by their arXiv number; two of one title; a paper alone.
    paper(app, "PUB", "conferencePaper", "UniK3D: Universal Camera", date="2025-06-10", DOI="10.1109/CVPR.1",
          proceedingsTitle="CVPR", extra="arXiv:2503.16591 [cs]", collections=["C3DV"],
          tags=[{"tag": "depth"}])
    pdf(app, "PUBPDF", "PUB")
    under(app, "PUBNOTE", "PUB", "note", note="<p>Comment: CVPR 2025</p>")
    paper(app, "PRE", "preprint", "UniK3D: universal camera", date="2025-03-20", DOI="10.48550/arXiv.2503.16591",
          collections=["C3DV", "WAIT"], tags=[{"tag": "depth", "type": 1}, {"tag": "cs.CV", "type": 1}])
    pdf(app, "PREPDF", "PRE")
    under(app, "PRENOTE", "PRE", "note", note="Comment:  CVPR 2025")
    under(app, "MYNOTE", "PRE", "note", note="<p>strange work</p>")
    paper(app, "BOOK", "bookSection", "Controllable synthesis", creators=LI, date="2025", bookTitle="ECCV 2024",
          DOI="10.1007/1")
    paper(app, "ARX", "preprint", "Controllable synthesis", creators=LI, date="2024-07-14", extra="arXiv: 2312.03913")
    paper(app, "WEB", "webpage", "Controllable synthesis", creators=[], url="https://lijiaman.github.io/chois/")
    paper(app, "ALONE", "preprint", "Another work", date="2025")


def run(capsys, *args):
    code = upkeep.main([str(a) for a in args])
    out = capsys.readouterr().out
    assert KEY not in out
    return code, out


@pytest.fixture
def plan(zotero, tmp_path, capsys):
    file = tmp_path / "plan.json"
    code, out = run(capsys, "plan", "duplicates", "--out", file)
    assert code == 0 and [w[0] for w in zotero.writes_made()] == ["POST"]   # the write of nothing, asked by connect
    return file, out


def held(app):
    return {k: upkeep.settled(copy.deepcopy(i["data"])) for k, i in app.items.items()}


def record_of(folder):
    file, = folder.glob("*.json")
    return file


def test_a_plan_finds_each_work_and_ticks_only_what_a_number_proves(plan):
    file, out = plan
    first, second = json.loads(file.read_text())["rows"]
    assert first["ticked"] and not second["ticked"]
    assert "stays: conference paper, CVPR, 2025-06-10, added 2025-01-01 [PUB]" in out
    assert "gains: 1 collection, 1 tag, 1 note" in out and "ALONE" not in out
    # The web page of a project is no copy that stays, and its address is kept.
    assert [s["key"] for s in second["steps"]][0] == "BOOK" and 'Project page: https://lijiaman.github.io/chois/' in out
    assert "  1 [x] " in out and "  2 [ ] " in out


def test_only_the_approved_row_is_written(zotero, plan, tmp_path, capsys):
    before = held(zotero)
    code, out = run(capsys, "apply", "--plan", plan[0], "--rows", "1", "--records", tmp_path / "records")
    assert code == 0 and "1 written: UniK3D" in out
    pub, pre = zotero.items["PUB"]["data"], zotero.items["PRE"]["data"]
    assert pub["collections"] == ["C3DV", "WAIT"] and {t["tag"] for t in pub["tags"]} == {"depth", "cs.CV"}
    assert pub["relations"] == {"dc:replaces": ["http://zotero.org/users/7/items/PRE"]}
    # The published copy's own fields stay, and so does its one PDF.
    for field in ("itemType", "title", "date", "DOI", "proceedingsTitle", "extra"):
        assert pub[field] == before["PUB"][field]
    assert zotero.items["PREPDF"]["data"]["parentItem"] == "PRE" and pre["deleted"] == 1
    # Master's note moved over; the note the published copy has already did not.
    assert zotero.items["MYNOTE"]["data"]["parentItem"] == "PUB" and zotero.items["PRENOTE"]["data"]["parentItem"] == "PRE"
    assert {k: v for k, v in held(zotero).items() if k in ("BOOK", "ARX", "WEB", "ALONE")} == \
           {k: before[k] for k in ("BOOK", "ARX", "WEB", "ALONE")}
    # Asked again, the group is gone.
    _, out = run(capsys, "plan", "duplicates", "--out", tmp_path / "again.json")
    assert "UniK3D" not in out and "Controllable" in out


def test_an_undo_brings_everything_back(zotero, plan, tmp_path, capsys):
    before = held(zotero)
    assert run(capsys, "apply", "--plan", plan[0], "--rows", "all", "--records", tmp_path / "records")[0] == 0
    assert "arXiv: 2312.03913\nProject page:" in zotero.items["BOOK"]["data"]["extra"]
    assert held(zotero) != before
    code, out = run(capsys, "undo", "--record", record_of(tmp_path / "records"))
    assert code == 0 and out.count("undone") == 2 and held(zotero) == before
    # Undone once, it is done.
    assert run(capsys, "undo", "--record", record_of(tmp_path / "records")) == (0, "")


def test_a_pdf_with_annotations_is_never_left_behind(zotero, tmp_path, capsys):
    under(zotero, "MARK", "PREPDF", "annotation", annotationType="highlight", annotationText="mine")
    file = tmp_path / "plan.json"
    _, out = run(capsys, "plan", "duplicates", "--out", file)
    assert "preprint, 2025-03-20, 1 annotation, " in out and "1 annotated PDF" in out
    run(capsys, "apply", "--plan", file, "--rows", "1", "--records", tmp_path / "records")
    assert zotero.items["PREPDF"]["data"]["parentItem"] == "PUB" and zotero.items["MARK"]["data"]["parentItem"] == "PREPDF"


def test_the_only_pdf_moves_to_the_copy_that_stays(zotero, plan, tmp_path, capsys):
    pdf(zotero, "ARXPDF", "ARX")
    file = tmp_path / "plan2.json"
    _, out = run(capsys, "plan", "duplicates", "--out", file)
    assert "1 PDF" in out
    run(capsys, "apply", "--plan", file, "--rows", "2", "--records", tmp_path / "records")
    assert zotero.items["ARXPDF"]["data"]["parentItem"] == "BOOK"


@pytest.mark.parametrize("change, said", [
    (lambda app: app.change("PRE", {"title": "Another title"}), "PRE changed since the plan"),
    (lambda app: app.change("PRE", {"deleted": 1}), "PRE changed since the plan"),
    (lambda app: app.change("PREPDF", {"md5": "another file"}), "PREPDF changed since the plan"),
    (lambda app: under(app, "NEWMARK", "PREPDF", "annotation", annotationText="new"), "NEWMARK came under PREPDF since the plan"),
    (lambda app: under(app, "NEWNOTE", "PRE", "note", note="new"), "NEWNOTE came under PRE since the plan"),
])
def test_a_row_that_changed_since_the_plan_is_left(zotero, plan, tmp_path, capsys, change, said):
    change(zotero)
    before = held(zotero)
    code, out = run(capsys, "apply", "--plan", plan[0], "--rows", "1", "--records", tmp_path / "records")
    assert code == 1 and f"1 skipped: UniK3D: Universal Camera ({said})" in out and held(zotero) == before


def test_what_comes_while_a_run_writes_stops_its_row(zotero, plan, tmp_path, capsys, monkeypatch):
    write = upkeep.write
    def and_master_marks(zot, key, data, change, version):
        write(zot, key, data, change, version)
        if key == "PRE":        # the last write of the first row
            under(zotero, "NEWNOTE", "ARX", "note", note="new")
    monkeypatch.setattr(upkeep, "write", and_master_marks)
    code, out = run(capsys, "apply", "--plan", plan[0], "--rows", "all", "--records", tmp_path / "records")
    assert code == 1 and "1 written" in out and "2 skipped: Controllable synthesis (NEWNOTE came under ARX since the plan)" in out


def test_what_passes_by_itself_is_no_change(zotero, plan, tmp_path, capsys):
    zotero.change("PREPDF", {"lastRead": 1, "dateModified": "2026-01-01T00:00:00Z", "title": "PDF", "filename": "Wang - 2025.pdf"})
    assert run(capsys, "apply", "--plan", plan[0], "--rows", "1", "--records", tmp_path / "records")[0] == 0


def test_an_undo_leaves_what_master_changed_since(zotero, plan, tmp_path, capsys):
    run(capsys, "apply", "--plan", plan[0], "--rows", "all", "--records", tmp_path / "records")
    zotero.change("PUB", {"title": "Master's title"})
    after = {k: v for k, v in held(zotero).items() if k in ("PUB", "PRE", "MYNOTE")}
    code, out = run(capsys, "undo", "--record", record_of(tmp_path / "records"))
    assert code == 1 and "1 skipped: UniK3D: Universal Camera (PUB was changed since)" in out and "2 undone" in out
    assert {k: v for k, v in held(zotero).items() if k in after} == after


def test_an_item_gone_from_the_trash_is_said(zotero, plan, tmp_path, capsys):
    run(capsys, "apply", "--plan", plan[0], "--rows", "1", "--records", tmp_path / "records")
    del zotero.items["PRE"]
    code, out = run(capsys, "undo", "--record", record_of(tmp_path / "records"))
    assert code == 1 and "PRE is gone from Zotero's trash" in out and zotero.items["PUB"]["data"]["collections"] == ["C3DV", "WAIT"]


def test_a_merge_that_stops_half_way_lost_nothing_and_is_undone(zotero, plan, tmp_path, capsys, monkeypatch):
    before, patch = held(zotero), upkeep.write
    def stop(zot, key, data, change, version):
        if key == "PRE":
            raise ValueError("the network is gone")
        patch(zot, key, data, change, version)
    monkeypatch.setattr(upkeep, "write", stop)
    code, out = run(capsys, "apply", "--plan", plan[0], "--rows", "1", "--records", tmp_path / "records")
    assert code == 1 and "1 part: UniK3D: Universal Camera (the network is gone)" in out
    assert not zotero.items["PRE"]["data"].get("deleted")
    monkeypatch.setattr(upkeep, "write", patch)
    assert run(capsys, "undo", "--record", record_of(tmp_path / "records"))[0] == 0 and held(zotero) == before


def test_zotero_refusing_is_said_and_a_wrong_row_or_database_writes_nothing(zotero, plan, tmp_path, capsys):
    before = held(zotero)
    zotero.refuse["change"] = (403, "Library is not editable")
    code, out = run(capsys, "apply", "--plan", plan[0], "--rows", "1", "--records", tmp_path / "records")
    assert code == 1 and "1 failed: UniK3D: Universal Camera (Zotero answered 403: Library is not editable)" in out
    with pytest.raises(SystemExit):
        run(capsys, "apply", "--plan", plan[0], "--rows", "1,9", "--records", tmp_path / "none")
    assert "The plan has no row 9" in capsys.readouterr().err
    other = tmp_path / "other.json"
    other.write_text(json.dumps({**json.loads(plan[0].read_text()), "server": "ANOTHER"}))
    with pytest.raises(SystemExit):
        run(capsys, "apply", "--plan", other, "--rows", "1", "--records", tmp_path / "none")
    assert "another Zotero database" in capsys.readouterr().err
    assert held(zotero) == before and not (tmp_path / "none").exists()


def test_without_the_right_to_write_a_plan_says_so_and_an_apply_stops(zotero, plan, tmp_path, capsys):
    paths.ZOTERO_WRITE_KEY.unlink()
    code, out = run(capsys, "plan", "duplicates", "--out", tmp_path / "p.json")
    assert code == 0 and zotero_local.ALLOW in out
    with pytest.raises(SystemExit):
        run(capsys, "apply", "--plan", plan[0], "--rows", "1", "--records", tmp_path / "records")
    assert zotero_local.ALLOW in capsys.readouterr().err and not (tmp_path / "records").exists()


def test_the_reading_times_are_saved_and_leave_with_the_add_ons_item(zotero, tmp_path, capsys):
    log = lambda key, **pages: f'<p>{key} {{"readingTime":{{"page":9,"data":{json.dumps({k[1:]: v for k, v in pages.items()})}}}}}</p>'
    paper(zotero, "ADDON", "computerProgram", "Addon item", creators=[])
    under(zotero, "LOG1", "ADDON", "note", note=log("ALONEKEY", p0=60, p1=30))
    paper(zotero, "ALONEKEY", "preprint", "A | paper", date="2024")
    day = {"dateAdded": "2024-09-14T00:00:00Z", "dateModified": "2026-03-24T00:00:00Z", "tags": [], "relations": {}}
    zotero.hold("LOG2", itemType="note", note=log("ALONEKEY", p0=120), **day)
    zotero.hold("LOG3", itemType="note", note=log("GONEKEY1", p0=30), **day)
    zotero.hold("MINE", itemType="note", note="<p>excellent work!!!</p>", **day)
    before, file, records = held(zotero), tmp_path / "plan.json", tmp_path / "records"
    _, out = run(capsys, "plan", "reading-times", "--out", file)
    assert "3 notes, and its own item \"Addon item\" [ADDON] to the trash" in out
    assert run(capsys, "apply", "--plan", file, "--rows", "all", "--records", records)[0] == 0
    table = (records / "reading-times.md").read_text()
    assert "| 2.5 | 2 | A \\| paper | ALONEKEY |" in table and "| 0.5 | 1 | (no longer in the library) | GONEKEY1 |" in table
    assert {k for k, i in zotero.items.items() if i["data"].get("deleted")} == {"ADDON", "LOG2", "LOG3"}
    assert run(capsys, "undo", "--record", record_of(records))[0] == 0 and held(zotero) == before


def test_an_item_that_holds_more_than_the_logs_stays(zotero, tmp_path, capsys):
    paper(zotero, "ADDON", "computerProgram", "Addon item", creators=[])
    under(zotero, "LOG1", "ADDON", "note", note='ALONEKEY {"readingTime":{"data":{"0":60}}}')
    under(zotero, "MORE", "ADDON", "note", note="master's own")
    file = tmp_path / "plan.json"
    run(capsys, "plan", "reading-times", "--out", file)
    planned, = json.loads(file.read_text())["rows"]
    assert [s["key"] for s in planned["steps"]] == ["LOG1"]


def test_a_paper_in_no_collection_goes_to_the_waitlist(zotero, tmp_path, capsys):
    paper(zotero, "LOST", "preprint", "Filed in a collection that is gone", collections=["GONE"])
    paper(zotero, "TOOL", "computerProgram", "Addon item")
    before, file = held(zotero), tmp_path / "plan.json"
    _, out = run(capsys, "plan", "waitlist", "--out", file)
    titles = [r["text"].split("\n")[0] for r in json.loads(file.read_text())["rows"]]
    assert titles == ["Another work", "Controllable synthesis", "Controllable synthesis", "Filed in a collection that is gone"]
    assert "web page" not in out and "Addon item" not in out and "into 00-waitlist" in out
    assert run(capsys, "apply", "--plan", file, "--rows", "all", "--records", tmp_path / "records")[0] == 0
    assert zotero.items["ALONE"]["data"]["collections"] == ["WAIT"] and zotero.items["LOST"]["data"]["collections"] == ["GONE", "WAIT"]
    assert run(capsys, "plan", "waitlist", "--out", tmp_path / "again.json")[1].startswith("Nothing to do.")
    assert run(capsys, "undo", "--record", record_of(tmp_path / "records"))[0] == 0 and held(zotero) == before


def test_cleaning_is_by_category_and_never_touches_masters_words(zotero, tmp_path, capsys):
    shot = {"contentType": "text/html", "title": "Snapshot"}
    under(zotero, "SHOT", "PUB", "attachment", **shot)
    under(zotero, "ONLYSHOT", "ALONE", "attachment", **shot)                       # all the paper has
    under(zotero, "NOTEDSHOT", "PUB", "attachment", note="<p>mine</p>", **shot)
    paper(zotero, "BORN", "preprint", "Born with its comment", day="2025-03-03", collections=["C3DV"])
    def loose(key, note, day):
        zotero.hold(key, itemType="note", note=note, tags=[], relations={}, dateAdded=f"{day}T00:00:00Z", dateModified=f"{day}T00:00:00Z")
    loose("HOME", "<p>Comment: Accepted by ICRA</p>", "2025-03-03")
    loose("AGAIN", "Comment: Accepted by ICRA", "2025-04-04")                      # no paper of that second
    loose("MANY", "Comment: 8 pages", "2025-01-01")                                # several papers of that second
    loose("MINE", "excellent work!!!", "2025-03-03")
    pdf(zotero, "LONEPDF", None)
    before, file = held(zotero), tmp_path / "plan.json"
    _, out = run(capsys, "plan", "clean", "--out", file)
    rows = json.loads(file.read_text())["rows"]
    assert not any(r["ticked"] for r in rows)
    assert [[s["key"] for s in r["steps"]] for r in rows] == [["SHOT"], ["HOME"], ["WEB"]]
    listed = out.split("Only listed, never written:")[1]
    assert all(k in listed for k in ("AGAIN", "MANY", "MINE", "LONEPDF")) and "HOME" not in listed
    assert run(capsys, "apply", "--plan", file, "--rows", "1,2", "--records", tmp_path / "records")[0] == 0
    assert zotero.items["HOME"]["data"]["parentItem"] == "BORN" and not zotero.items["WEB"]["data"].get("deleted")
    assert {k for k, i in zotero.items.items() if i["data"].get("deleted")} == {"SHOT"}
    assert run(capsys, "undo", "--record", record_of(tmp_path / "records"))[0] == 0 and held(zotero) == before
