"""Exercise the resolution CLI against in-memory Zotero and publication records."""

import contextlib
import io
import json
import sys
import urllib.error
import urllib.parse
from pathlib import Path

import pytest

from scripts import resolve_arxiv_venues as rv

S2_BLOCK = (
    "%% begin semantic_scholar_metadata %%\n"
    "Venue: Neural Information Processing Systems\n"
    "TLDR: a model.\n"
    "%% end semantic_scholar_metadata %%"
)


def item(key, title, arxiv, *, extra="", date="2023-11-02", doi=None, creators=None):
    """A Zotero preprint record as the local API serves it."""
    data = {
        "key": key,
        "version": 10,
        "itemType": "preprint",
        "title": title,
        "repository": "arXiv",
        "archiveID": f"arXiv:{arxiv}" if arxiv else "",
        "url": f"https://arxiv.org/abs/{arxiv}" if arxiv else "",
        "DOI": doi or (f"10.48550/arXiv.{arxiv}" if arxiv else ""),
        "extra": extra,
        "creators": creators
        or [{"creatorType": "author", "firstName": "Ada", "lastName": "Lovelace"}],
    }
    return {"key": key, "version": 10, "data": data, "meta": {"parsedDate": date}}


def paper(pid, title, venue="", year=2024, *, pv=None, journal=None, authors=("Ada Lovelace",)):
    return {
        "paperId": pid,
        "title": title,
        "venue": venue,
        "publicationVenue": pv,
        "year": year,
        "publicationDate": f"{year}-06-17" if year else None,
        "publicationTypes": ["Conference"] if venue else [],
        "journal": journal,
        "externalIds": {},
        "authors": [{"name": a} for a in authors],
    }


class World:
    """The stub server's state: the library, the S2 answers, the web API's items."""

    def __init__(self):
        self.records = {}
        self.notes = {}
        self.collections = {}
        self.s2 = {}
        self.matches = {}
        self.web = {}
        self.calls = []
        self.conflict = set()

    def add(self, record, s2=None, note=None, collection=None):
        self.records[record["key"]] = record
        web = json.loads(json.dumps(record["data"]))
        self.web[record["key"]] = web
        arxiv = record["data"]["archiveID"].removeprefix("arXiv:")
        if s2 is not None and arxiv:
            self.s2[f"ARXIV:{arxiv}"] = s2
        if note:
            path = self.tmp / note
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f"---\nzotero_item_key: {record['key']}\n---\n")
        if collection:
            record["data"]["collections"] = [collection]
            self.collections.setdefault(collection, []).append(record["key"])


class Response(io.BytesIO):
    def __init__(self, payload, status=200, headers=None):
        super().__init__(json.dumps(payload).encode() if payload is not None else b"")
        self.status = status
        self.headers = headers or {}


@pytest.fixture
def world(tmp_path, monkeypatch):
    w = World()
    w.tmp = tmp_path
    base = "https://fake.invalid"
    settings = tmp_path / "env"
    settings.write_text("ZOTERO_API_KEY=secret\nZOTERO_LIBRARY_ID=7\nZOTERO_LIBRARY_TYPE=user\n")
    monkeypatch.setattr(rv.paths, "SETTINGS", settings)
    monkeypatch.setattr(rv, "WEB_PAUSE_S", 0)
    w.args = ["--vault", str(tmp_path), "--zotero", base + "/zotero", "--s2", base + "/s2",
              "--zotero-web", base + "/web", "--s2-state", str(tmp_path / "s2.state"),
              "--s2-interval", "0"]

    def open_request(request, timeout):
        url = urllib.parse.urlsplit(request.full_url)
        assert url.netloc == "fake.invalid"
        query = dict(urllib.parse.parse_qsl(url.query))
        method = request.get_method()
        body = json.loads(request.data) if request.data else {}
        if method != "PATCH":
            w.calls.append((method, url.path))
        if url.path == "/zotero/api/users/0/items/top":
            start = int(query["start"])
            items = list(w.records.values())
            return Response(items[start:start + 100], headers={"Total-Results": str(len(items))})
        if url.path == "/zotero/api/users/0/collections":
            return Response([{"key": key, "data": {}} for key in w.collections])
        if url.path.startswith("/s2/"):
            w.last_s2_key = request.get_header("X-api-key")
            if method == "POST":
                return Response([w.s2.get(i) for i in body["ids"]])
            match = w.matches.get(query["query"])
            if match:
                return Response({"data": [match]})
            raise urllib.error.HTTPError(request.full_url, 404, "missing", {}, io.BytesIO())
        if url.path.startswith("/web/users/7/items/"):
            assert request.get_header("Zotero-api-key") == "secret"
            key = url.path.rsplit("/", 1)[1]
            data = w.web[key]
            if method == "GET":
                return Response({"version": data["version"], "data": data})
            assert method == "PATCH"
            w.calls.append((method, key, body))
            if key in w.conflict or int(request.get_header("If-unmodified-since-version")) != data["version"]:
                return Response({}, 412)
            data.update(body)
            w.records[key]["data"].update(body)
            data["version"] += 1
            return Response(None, 204, {"Last-Modified-Version": str(data["version"])})
        raise AssertionError(request.full_url)

    monkeypatch.setattr(rv._OPENER, "open", open_request)
    monkeypatch.setattr(rv.render.urllib.request, "urlopen", open_request)
    return w


def run(world, *argv):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = rv.main([*world.args, *argv])
    return code, out.getvalue()


def preview(world, *argv):
    plan = world.tmp / "plan.json"
    code, out = run(world, "--plan-out", str(plan), *argv)
    assert code == 0, out
    return json.loads(plan.read_text()), out


def rows_by_key(plan):
    return {r["item_key"]: r for r in plan["rows"]}


def library(world):
    world.add(
        item("PUB00001", "Gaussian Splats for Everyone", "2311.00001"),
        paper(
            "s1",
            "Gaussian splats for everyone.",
            "Computer Vision and Pattern Recognition",
            pv={"name": "Computer Vision and Pattern Recognition", "type": "conference"},
        ),
        note="02-papers/[arXiv - 2023 - 11]Gaussian Splats for Everyone.md",
    )
    world.add(
        item("UNM00002", "A Rare Venue Paper", "2311.00002"),
        paper(
            "s2",
            "A Rare Venue Paper",
            "Workshop on Rare Things",
            pv={"name": "Workshop on Rare Things", "type": "conference"},
        ),
    )
    world.add(
        item("AMB00003", "Disagreeing Titles Here", "2311.00003"),
        paper("s3", "Something Else Entirely", "CVPR"),
    )
    world.add(
        item("AMB00004", "Two Venues Paper", "2311.00004"),
        paper("s4", "Two Venues Paper", "ICCV", pv={"name": "ECCV", "type": "conference"}),
    )
    world.add(
        item("PRE00005", "Still a Preprint", "2311.00005"),
        paper(
            "s5",
            "Still a Preprint",
            "arXiv.org",
            journal={"name": "ArXiv", "volume": "abs/2311.00005"},
        ),
    )
    world.add(item("MIS00006", "Unknown to S2", "2311.00006"), None)
    world.add(
        item(
            "UNC00007",
            "Already Resolved",
            "2311.00007",
            extra="arXiv:2311.00007\nVenue: NeurIPS 2024",
        ),
        paper("s7", "Already Resolved", "Neural Information Processing Systems"),
    )
    world.add(
        item("FAR00008", "Far Year Paper", "2311.00008", date="2015-01-01"),
        paper("s8", "Far Year Paper", "CVPR", year=2024),
    )


def test_each_class_and_what_its_row_shows(world):
    library(world)
    plan, out = preview(world)
    rows = rows_by_key(plan)
    assert {k: r["class"] for k, r in rows.items()} == {
        "PUB00001": "published",
        "UNM00002": "unmapped",
        "AMB00003": "ambiguous",
        "AMB00004": "ambiguous",
        "PRE00005": "preprint",
        "MIS00006": "preprint",
        "UNC00007": "unchanged",
        "FAR00008": "ambiguous",
    }
    assert plan["counts"] == {
        "published": 1,
        "unmapped": 1,
        "title_only": 0,
        "ambiguous": 3,
        "preprint": 2,
        "unchanged": 1,
    }
    pub = rows["PUB00001"]
    assert pub["selected"] is True and pub["mapped_venue"] == "CVPR"
    assert pub["evidence"] == {
        "basis": "arxiv",
        "s2_id": "s1",
        "s2_title": "Gaussian splats for everyone.",
        "raw_venue": "Computer Vision and Pattern Recognition",
        "type": "conference",
        "year": 2024,
    }
    assert pub["current"]["repository"] == "arXiv" and pub["line"] == "Venue: CVPR 2024"
    assert pub["before"] == {"extra": "", "version": 10}
    assert pub["after"] == {"extra": "Venue: CVPR 2024"}
    assert pub["note"] == {
        "path": "02-papers/[arXiv - 2023 - 11]Gaussian Splats for Everyone.md",
        "after": "02-papers/[CVPR - 2024 - 11]Gaussian Splats for Everyone.md",
        "expected": "02-papers/[arXiv - 2023 - 11]Gaussian Splats for Everyone.md",
    }
    unm = rows["UNM00002"]
    assert unm["selected"] is False and unm["mapped_venue"] == "Workshop on Rare Things"
    assert unm["after"] == {"extra": "Venue: Workshop on Rare Things 2024"}
    assert "titles disagree" in rows["AMB00003"]["reason"]
    assert "ICCV" in rows["AMB00004"]["reason"] and "ECCV" in rows["AMB00004"]["reason"]
    assert "year" in rows["FAR00008"]["reason"]
    for key in ("AMB00003", "PRE00005", "MIS00006", "UNC00007"):
        assert rows[key]["after"] is None and rows[key]["selected"] is False
    assert rows["MIS00006"]["reason"] == "not found on Semantic Scholar"
    assert "published 1" in out and "ambiguous 3" in out


def test_one_batch_call_per_500_ids(world):
    for n in range(501):
        world.add(item(f"K{n:07d}", f"Paper {n}", f"2311.{n:05d}"), None)
    preview(world)
    assert [c for c in world.calls if c == ("POST", "/s2/graph/v1/paper/batch")] == [
        ("POST", "/s2/graph/v1/paper/batch")
    ] * 2


def test_a_collection_or_one_paper_narrows_the_scope(world):
    library(world)
    world.collections["COLL0001"] = ["PUB00001", "UNM00002"]
    for key in world.collections["COLL0001"]:
        world.records[key]["data"]["collections"] = ["COLL0001"]
    plan, _ = preview(world, "--collection", "COLL0001")
    assert sorted(rows_by_key(plan)) == ["PUB00001", "UNM00002"]
    plan, _ = preview(world, "--item", "UNM00002")
    assert sorted(rows_by_key(plan)) == ["UNM00002"]


def test_a_paper_without_ids_is_matched_by_title_only_with_year_and_first_author(world):
    world.add(item("TTL00009", "Found By Title", None, doi=""), None)
    world.matches["Found By Title"] = paper("s9", "Found by title", "ICLR", year=2024)
    world.add(item("TTL00010", "Wrong Author", None, doi=""), None)
    world.matches["Wrong Author"] = paper("s10", "Wrong Author", "ICLR", authors=("Bob Babbage",))
    rows = rows_by_key(preview(world)[0])
    assert rows["TTL00009"]["class"] == "title_only" and rows["TTL00009"]["selected"] is False
    assert rows["TTL00009"]["evidence"]["basis"] == "title"
    assert rows["TTL00009"]["after"] == {"extra": "Venue: ICLR 2024"}
    assert rows["TTL00010"]["class"] == "preprint"


def test_the_line_goes_outside_every_block_and_other_lines_stay_byte_identical(world):
    extra = "arXiv:2311.00001\r\n" + S2_BLOCK + "\nTLDR: kept"
    world.add(
        item("PUB00001", "Gaussian Splats", "2311.00001", extra=extra),
        paper("s1", "Gaussian Splats", "CVPR"),
    )
    row = rows_by_key(preview(world)[0])["PUB00001"]
    assert row["after"]["extra"] == extra + "\nVenue: CVPR 2024"


@pytest.mark.parametrize(
    "extra, expected",
    [
        ("", "Venue: CVPR 2024"),
        ("arXiv:1\n", "arXiv:1\nVenue: CVPR 2024\n"),
        ("Venue: ICCV 2023\nTLDR: x", "Venue: CVPR 2024\nTLDR: x"),
        (S2_BLOCK, S2_BLOCK + "\nVenue: CVPR 2024"),
        ("Venue: CVPR\nnote", "Venue: CVPR\nnote\nVenue: CVPR 2024"),
    ],
)
def test_with_line_replaces_the_hub_line_in_place_or_appends_it_last(extra, expected):
    assert rv.with_line(extra, "Venue: CVPR 2024") == expected
    assert rv.hub_line(expected) == "Venue: CVPR 2024"


def test_a_dated_line_inside_a_block_is_never_the_hub_line():
    extra = "%% begin x %%\nVenue: CVPR 2024\n%% end x %%"
    assert rv.hub_line(extra) is None
    assert rv.with_line(extra, "Venue: ICCV 2023") == extra + "\nVenue: ICCV 2023"


def test_two_hub_lines_make_the_row_ambiguous(world):
    world.add(
        item("TWO00011", "Two Lines", "2311.00011", extra="Venue: CVPR 2024\nVenue: ICCV 2023"),
        paper("s11", "Two Lines", "CVPR"),
    )
    row = rows_by_key(preview(world)[0])["TWO00011"]
    assert row["class"] == "ambiguous" and "two Venue lines" in row["reason"]


def test_unchanged_is_decided_by_the_hub_line_alone(world):
    world.add(
        item(
            "UNC00007",
            "Already Resolved",
            "2311.00007",
            extra="TLDR: since edited\nVenue: CVPR 2024\nmore lines",
        ),
        paper("s7", "Already Resolved", "CVPR"),
    )
    assert rows_by_key(preview(world)[0])["UNC00007"]["class"] == "unchanged"
    world.add(
        item("UPD00012", "Year Moved", "2311.00012", extra="Venue: CVPR 2023"),
        paper("s12", "Year Moved", "CVPR", year=2024),
    )
    row = rows_by_key(preview(world)[0])["UPD00012"]
    assert row["class"] == "published"
    assert row["after"] == {"extra": "Venue: CVPR 2024"}


def apply(world, plan, *argv):
    plan_path = world.tmp / "plan.json"
    plan_path.write_text(json.dumps(plan))
    result = world.tmp / "result.json"
    code, out = run(world, "--apply-plan", str(plan_path), "--result-out", str(result), *argv)
    assert code == 0, out
    return json.loads(result.read_text()), out


def test_apply_writes_only_the_ticked_rows_and_re_previews_them_unchanged(world):
    library(world)
    plan, _ = preview(world)
    rows = rows_by_key(plan)
    rows["UNM00002"]["selected"] = True
    result, out = apply(world, plan)
    patched = [c[1] for c in world.calls if c[0] == "PATCH"]
    assert patched == ["PUB00001", "UNM00002"]
    assert world.web["PUB00001"]["extra"] == "Venue: CVPR 2024"
    assert world.web["UNM00002"]["extra"] == "Venue: Workshop on Rare Things 2024"
    got = rows_by_key(result)
    assert got["PUB00001"]["state"] == "applied"
    assert (got["PUB00001"]["version_before"], got["PUB00001"]["version_after"]) == (10, 11)
    assert got["PUB00001"]["before"] == {"extra": ""} and got["PUB00001"]["after"] == {
        "extra": "Venue: CVPR 2024"
    }
    assert result["verify"] == {"unchanged": 2}
    assert "applied 2" in out
    # Only extra is written: no other field.
    assert all(set(c[2]) == {"extra"} for c in world.calls if c[0] == "PATCH")


def test_a_row_changed_since_preview_or_in_zotero_is_skipped(world):
    library(world)
    plan, _ = preview(world)
    rows_by_key(plan)["UNM00002"]["selected"] = True
    world.web["PUB00001"]["extra"] = "edited by hand"
    world.conflict.add("UNM00002")
    result, _ = apply(world, plan)
    got = rows_by_key(result)
    assert got["PUB00001"]["state"] == "skipped_changed"
    assert got["PUB00001"]["reason"] == "changed since preview"
    assert got["UNM00002"]["state"] == "skipped_conflict"
    assert got["UNM00002"]["reason"] == "changed in Zotero"
    assert world.web["PUB00001"]["extra"] == "edited by hand"


def test_an_apply_never_writes_an_unselected_or_unwritable_row(world):
    library(world)
    plan, _ = preview(world)
    for r in plan["rows"]:
        r["selected"] = True
    apply(world, plan)
    patched = sorted(c[1] for c in world.calls if c[0] == "PATCH")
    assert patched == ["PUB00001", "UNM00002"]


def test_undo_restores_before_and_refuses_a_row_edited_since(world):
    library(world)
    plan, _ = preview(world)
    rows_by_key(plan)["UNM00002"]["selected"] = True
    result, _ = apply(world, plan)
    (world.tmp / "applied.json").write_text(json.dumps(result))
    world.web["UNM00002"]["extra"] = "Venue: Workshop on Rare Things 2024\nmine"
    undo = world.tmp / "undo.json"
    code, out = run(
        world, "--undo-plan", str(world.tmp / "applied.json"), "--result-out", str(undo)
    )
    assert code == 0, out
    got = rows_by_key(json.loads(undo.read_text()))
    assert got["PUB00001"]["state"] == "undone" and world.web["PUB00001"]["extra"] == ""
    assert got["UNM00002"]["state"] == "skipped_changed"
    assert got["UNM00002"]["reason"] == "edited since the apply"
    assert world.web["UNM00002"]["extra"].endswith("mine")


def test_undo_of_chosen_papers_only(world):
    library(world)
    plan, _ = preview(world)
    rows_by_key(plan)["UNM00002"]["selected"] = True
    result, _ = apply(world, plan)
    (world.tmp / "applied.json").write_text(json.dumps(result))
    code, out = run(
        world,
        "--undo-plan",
        str(world.tmp / "applied.json"),
        "--item",
        "UNM00002",
        "--result-out",
        str(world.tmp / "undo.json"),
    )
    assert code == 0, out
    assert world.web["PUB00001"]["extra"] == "Venue: CVPR 2024"
    assert world.web["UNM00002"]["extra"] == ""


def test_the_expected_path_self_check_flags_a_note_off_its_computed_path(world):
    world.add(
        item("PUB00001", "Gaussian Splats", "2311.00001"),
        paper("s1", "Gaussian Splats", "CVPR"),
        note="02-papers/renamed by hand.md",
    )
    row = rows_by_key(preview(world)[0])["PUB00001"]
    assert row["note"]["expected"] == "02-papers/[arXiv - 2023 - 11]Gaussian Splats.md"
    assert row["note"]["path"] != row["note"]["expected"]
    assert row["note"]["mismatch"] is True


def test_the_s2_key_is_sent_and_never_printed(world, monkeypatch):
    library(world)
    with rv.paths.SETTINGS.open("a") as handle:
        handle.write("SEMANTIC_SCHOLAR_API_KEY=s2-secret-key\n")
    plan, out = preview(world)
    assert world.last_s2_key == "s2-secret-key"
    assert "s2-secret-key" not in out and "s2-secret-key" not in json.dumps(plan)


def test_a_usage_error_exits_2():
    with pytest.raises(SystemExit) as e:
        rv.main([])
    assert e.value.code == 2


def test_an_html_entity_in_s2s_venue_is_unescaped(world):
    world.add(
        item("ENT00013", "Entity Paper", "2311.00013"),
        paper("s13", "Entity Paper", "Journal of AI &amp; Control"),
    )
    row = rows_by_key(preview(world)[0])["ENT00013"]
    assert row["line"] == "Venue: Journal of AI & Control 2024"


def test_s2_calls_pass_the_one_limiter(world, monkeypatch):
    library(world)
    calls = []
    real = rv.s2_limiter.wait_for_slot
    monkeypatch.setattr(rv.s2_limiter, "wait_for_slot", lambda s=1.0: calls.append(s) or real(s))
    preview(world)
    assert calls == [0.0]
    assert (world.tmp / "s2.state").exists()


def test_the_key_comes_from_settings(tmp_path, monkeypatch):
    env = tmp_path / "env"
    monkeypatch.setattr(rv.paths, "SETTINGS", env)
    assert rv.s2_key() is None
    env.write_text("# keys\nOTHER=1\nSEMANTIC_SCHOLAR_API_KEY = 'from-file'\n")
    assert rv.s2_key() == "from-file"


def test_the_panels_rows_and_report_and_the_ticked_apply(world):
    library(world)
    rows_path, report_path = world.tmp / "rows.json", world.tmp / "report.json"
    plan, _ = preview(world, "--rows-out", str(rows_path), "--report-out", str(report_path))
    rows = {r["id"]: r for r in json.loads(rows_path.read_text())}
    assert set(rows) == {"PUB00001", "UNM00002", "AMB00003", "AMB00004", "FAR00008"}
    assert rows["PUB00001"] == {
        "id": "PUB00001",
        "title": "Gaussian Splats for Everyone",
        "class": "published",
        "change": "Venue: CVPR 2024; note → 02-papers/[CVPR - 2024 - 11]Gaussian Splats for Everyone.md",
        "detail": "Computer Vision and Pattern Recognition",
        "selected": True,
    }
    assert rows["UNM00002"]["selected"] is False and rows["AMB00003"]["selected"] is False
    summary = json.loads(report_path.read_text())["summary"]
    assert (summary["papers"], summary["published"], summary["ambiguous"]) == (8, 1, 3)
    ticked = world.tmp / "selected.json"
    ticked.write_text(json.dumps(["UNM00002", "AMB00003"]))
    result, _ = apply(world, plan, "--selected", str(ticked))
    assert [r["item_key"] for r in result["rows"]] == ["UNM00002"]
    assert world.web["PUB00001"]["extra"] == ""


def test_the_undo_preview_lists_what_an_apply_wrote_and_the_ticked_undo(world):
    library(world)
    plan, _ = preview(world)
    rows_by_key(plan)["UNM00002"]["selected"] = True
    result, _ = apply(world, plan)
    applied = world.tmp / "applied.json"
    applied.write_text(json.dumps(result))
    world.web["UNM00002"]["extra"] += "\nmine"
    rows_path = world.tmp / "undo-rows.json"
    code, out = run(world, "--undo-preview", str(applied), "--rows-out", str(rows_path))
    assert code == 0, out
    rows = {r["id"]: r for r in json.loads(rows_path.read_text())}
    assert rows["PUB00001"] == {
        "id": "PUB00001",
        "title": "Gaussian Splats for Everyone",
        "class": "undoable",
        "change": "remove Venue: CVPR 2024",
        "selected": True,
    }
    assert (rows["UNM00002"]["class"], rows["UNM00002"]["selected"]) == ("edited", False)
    ticked = world.tmp / "selected.json"
    ticked.write_text(json.dumps(["PUB00001"]))
    code, out = run(
        world,
        "--undo-plan",
        str(applied),
        "--selected",
        str(ticked),
        "--result-out",
        str(world.tmp / "undone.json"),
    )
    assert code == 0, out
    assert world.web["PUB00001"]["extra"] == ""
