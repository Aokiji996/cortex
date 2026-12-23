import io
import json

import pytest

from scripts import paths, publication as pub, zotero_upkeep as upkeep
from tests.test_zotero_upkeep import held, paper, record_of, run, under, zotero  # noqa: F401

TABLE = pub.resolver.render.load_table(paths.VENUE_TABLE)
CVPR = "2025 IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)"


def work(**more):
    return {"DOI": "10.1109/CVPR52734.2025.1", "title": ["DepthCrafter: Generating Consistent Depth"], "type": "proceedings-article",
            "container-title": [CVPR], "published": {"date-parts": [[2025, 6, 10]]}, "page": "2005-2015", "publisher": "IEEE",
            "author": [{"given": "Wenbo", "family": "Hu"}], **more}


def s2(venue=None, doi=None, **more):
    return {"title": "DepthCrafter", "venue": venue, "year": 2024, "externalIds": {"DOI": doi} if doi else {}, **more}


def asked(**more):
    return {"key": "K", "title": "DepthCrafter: generating consistent depth", "author": "hu", "arxiv": "2409.02095", "doi": "",
            "hollow": False, "comments": [], **more}


def test_the_year_is_never_semantic_scholars():
    got = pub.decide(asked(), {"s2": s2("Computer Vision and Pattern Recognition"), "crossref": pub.from_crossref(work())}, TABLE)
    assert (got["state"], got["venue"], got["year"], got["why"]) == ("confirmed", "CVPR", 2025, "")
    assert got["sources"] == ["Semantic Scholar", "Crossref"]
    assert got["set"] == {"itemType": "conferencePaper", "date": "2025-06-10", "DOI": "10.1109/CVPR52734.2025.1", "pages": "2005-2015",
                          "volume": "", "url": "https://doi.org/10.1109/CVPR52734.2025.1", "proceedingsTitle": CVPR,
                          "conferenceName": CVPR, "publisher": "IEEE", "ISBN": ""}


def test_a_volume_that_appears_a_year_later_keeps_the_years_conference():
    eccv = work(type="book-chapter", **{"container-title": ["Lecture Notes in Computer Science", "Computer Vision &#x2013; ECCV 2024"],
                                        "published": {"date-parts": [[2025]]}})
    got = pub.decide(asked(), {"s2": s2("European Conference on Computer Vision"), "crossref": pub.from_crossref(eccv)}, TABLE)
    assert (got["state"], got["year"], got["set"]["date"]) == ("confirmed", 2024, "2024")
    assert got["set"]["proceedingsTitle"] == "Computer Vision – ECCV 2024" and got["set"]["itemType"] == "conferencePaper"


def test_openreview_gives_the_year_where_there_is_no_doi():
    note = {"venue": "ICML 2025 poster", "venueid": "ICML.cc/2025/Conference", "year": 2025, "forum": "F1"}
    got = pub.decide(asked(), {"s2": s2("International Conference on Machine Learning"), "openreview": [note]}, TABLE)
    assert (got["state"], got["venue"], got["year"]) == ("confirmed", "ICML", 2025)
    assert got["set"]["url"] == "https://openreview.net/forum?id=F1" and got["set"]["DOI"] == "" and got["set"]["date"] == "2025"


@pytest.mark.parametrize("evidence, comments, state, why", [
    ({"s2": s2("Computer Vision and Pattern Recognition")}, [], "waiting", "only Semantic Scholar"),
    ({"s2": s2("Computer Vision and Pattern Recognition")}, ["Comment: Accepted to CVPR 2025"], "confirmed", ""),
    ({"s2": s2()}, ["Comment: Accepted to CVPR 2025"], "unsure", "only the authors' comment says so"),
    ({"s2": s2()}, ["Comment: Submitted to CVPR 2025"], "preprint", ""),
    ({"s2": s2("IEEE International Conference on Computer Vision"), "crossref": pub.from_crossref(work())}, [],
     "unsure", "Semantic Scholar says ICCV"),
    ({"s2": s2("Computer Vision and Pattern Recognition"), "crossref": pub.from_crossref(work())}, ["Comment: CVPR 2024"],
     "unsure", "the years differ: 2024, 2025"),
    # Another paper's record, and a preprint server's, prove nothing.
    ({"s2": s2("Computer Vision and Pattern Recognition"), "crossref": pub.from_crossref(work(title=["Another work"]))}, [], "waiting", "only"),
    ({"s2": s2("Computer Vision and Pattern Recognition"), "crossref": pub.from_crossref(work(author=[{"family": "Li"}]))}, [], "waiting", "only"),
    ({"s2": s2(), "crossref": pub.from_crossref(work(type="posted-content"))}, [], "preprint", ""),
    ({"s2": None}, [], "preprint", ""),
])
def test_what_is_proven_and_what_is_not(evidence, comments, state, why):
    got = pub.decide(asked(comments=comments), evidence, TABLE)
    assert got["state"] == state and why in got["why"] and bool(got["set"]) == (state in ("confirmed", "unsure"))


def test_a_workshop_is_never_taken_for_its_conference():
    def note(venue, venueid, year, forum):
        return {"venue": venue, "venueid": venueid, "year": year, "forum": forum}
    iclr, shop = s2("International Conference on Learning Representations"), note("ICLR 2020 Workshop ODE/PDE+DL Poster", "ICLR.cc/2020/Workshop/DeepDiffEq", 2020, "W")
    got = pub.decide(asked(), {"s2": iclr, "openreview": [shop]}, TABLE)
    assert (got["state"], got["venue"]) == ("unsure", "ICLR workshop")
    said = pub.decide(asked(comments=["Comment: Published in ICLR 2020 Deep Differential Equations Workshop"]), {"s2": iclr, "openreview": [shop]}, TABLE)
    assert said["state"] == "unsure"
    # A workshop's record beside the conference's changes nothing.
    main = note("ICLR 2024 spotlight", "ICLR.cc/2024/Conference", 2024, "M")
    got = pub.decide(asked(), {"s2": iclr, "openreview": [note("FMDM@NeurIPS2023", "NeurIPS.cc/2023/Workshop/FMDM", 2023, "W"), main]}, TABLE)
    assert (got["state"], got["venue"], got["year"]) == ("confirmed", "ICLR", 2024) and got["set"]["url"].endswith("id=M")


def test_a_name_cut_short_and_a_shared_doi_are_one_venue():
    robotics = pub.from_crossref(work(type="journal-article", **{"container-title": ["Science Robotics"]}))
    assert pub.decide(asked(), {"s2": s2("Sci. Robotics"), "crossref": robotics}, TABLE)["state"] == "confirmed"
    assert pub.decide(asked(), {"s2": s2("Symposium on Solid Modeling"), "crossref": robotics}, TABLE)["state"] == "unsure"
    same = s2("Symposium on Solid Modeling", doi="10.1109/cvpr52734.2025.1")
    assert pub.decide(asked(), {"s2": same, "crossref": robotics}, TABLE)["state"] == "confirmed"
    # A venue the table knows is not overruled by the DOI: the paper may have come out twice.
    known = s2("Robotics: Science and Systems", doi="10.1109/cvpr52734.2025.1")
    assert pub.decide(asked(), {"s2": known, "crossref": robotics}, TABLE)["state"] == "unsure"


def test_a_workshop_waits_for_master():
    shop = work(**{"container-title": ["2025 IEEE/CVF Conference on Computer Vision and Pattern Recognition Workshops (CVPRW)"]})
    got = pub.decide(asked(), {"s2": s2(doi="10.1109/x"), "crossref": pub.from_crossref(shop)}, TABLE)
    assert (got["state"], got["venue"]) == ("unsure", "CVPRW")


def test_a_venue_the_table_does_not_know_is_told_by_its_name():
    journal = work(type="journal-article", volume="44", issue="2", ISSN=["0167-7055"], **{"container-title": ["Computer Graphics Forum"]})
    got = pub.decide(asked(), {"s2": s2("Computer graphics forum (Print)"), "crossref": pub.from_crossref(journal)}, TABLE)
    assert got["state"] == "confirmed" and got["set"]["itemType"] == "journalArticle"
    assert got["set"]["publicationTitle"] == "Computer Graphics Forum" and got["set"]["issue"] == "2"


def test_openreview_takes_only_an_accepted_record_of_this_paper():
    def note(title, venue, venueid, author="Wenbo Hu"):
        return {"id": "N", "forum": "F", "content": {"title": {"value": title}, "venue": {"value": venue}, "venueid": {"value": venueid},
                                                     "authors": {"value": [author]}}}
    title = asked()["title"]
    answers = [{"notes": [note(title, "ICLR 2027 Conference Submission", "ICLR.cc/2027/Conference/Submission"),
                          note(title, "Submitted to ICLR 2025", "ICLR.cc/2025/Conference/Rejected_Submission"),
                          note(title, "CoRR 2024", "dblp.org/journals/CORR/2024"),
                          note("Another work of depth", "ICLR 2025 poster", "ICLR.cc/2025/Conference"),
                          note(title, "ICLR 2025 poster", "ICLR.cc/2025/Conference", author="Ada Li")]},
               {"notes": [note(title, "NeurIPS 2024 poster", "NeurIPS.cc/2024/Conference")]}]
    got = pub.openreview(asked(), get=lambda url: answers.pop(0))
    assert [(n["venue"], n["year"]) for n in got] == [("NeurIPS 2024 poster", 2024)]


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    monkeypatch.setattr(pub, "PAUSE_S", 0)


def test_a_source_that_asks_to_wait_is_waited_for(monkeypatch):
    waits, answers = [], [429, 429, None]
    def urlopen(request, timeout):
        if code := answers.pop(0):
            raise pub.urllib.error.HTTPError(request.full_url, code, "slow down", {"Retry-After": "7"} if not waits else {}, None)
        return io.BytesIO(b'{"ok": 1}')
    monkeypatch.setattr(pub.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(pub.time, "sleep", waits.append)
    assert pub.fetch("https://example.org") == {"ok": 1} and waits == [7, 20]


def test_a_source_that_is_down_is_left_alone(monkeypatch):
    papers = [asked(key=f"K{n}") for n in range(9)]
    evidence = {p["key"]: {"s2": s2("Computer Vision and Pattern Recognition")} for p in papers}
    calls, said = [], []
    def down(url):
        calls.append(url)
        raise OSError("down")
    pub.gather(papers, evidence, TABLE, None, lambda: None, said.append, get=down)
    assert len(calls) == 5 and any("Crossref stopped answering" in line for line in said) and "9 still to ask" in said[-2]


def test_a_run_that_stops_goes_on_where_it_was(monkeypatch):
    calls, papers = [], [asked(), asked(key="L", arxiv="", title="Another"), asked(key="M", arxiv="", title="A third")]
    def answer(method, url, body=None, **how):
        calls.append(url.split("/paper/")[1][:12])
        if "third" in url and len(calls) < 4:
            raise pub.resolver.S2Error("HTTP 429 after 3 tries")
        found = s2("Computer Vision and Pattern Recognition", doi="10.1109/CVPR52734.2025.1")
        return [found] if method == "POST" else {"data": [found]}
    monkeypatch.setattr(pub.resolver, "s2_request", answer)
    def down(url):
        raise OSError("down")
    evidence, said = {}, []
    pub.gather(papers, evidence, TABLE, None, lambda: None, said.append, get=down)
    # What was answered is kept, the title of another paper is no answer, and the rest waits.
    assert set(evidence) == {"K", "L"} and evidence["L"] == {"s2": None} and "crossref" not in evidence["K"]
    assert "run this again later" in said[0]
    pub.gather(papers, evidence, TABLE, None, lambda: None, said.append, get=lambda url: {"message": {"items": [work()]}})
    assert len(calls) == 4 and evidence["M"] == {"s2": None} and evidence["K"]["crossref"]["pages"] == "2005-2015"


def test_the_authors_word_is_looked_up_where_semantic_scholar_is_silent():
    papers = [asked(key="A", comments=["Comment: Accepted to ICLR 2025"]), asked(key="B", comments=["Comment: Accepted to ICRA 2025"]), asked(key="C")]
    evidence, calls = {p["key"]: {"s2": s2()} for p in papers}, []
    def get(url):
        calls.append(url)
        return {"notes": []} if "openreview" in url else {"message": {"items": []}}
    pub.gather(papers, evidence, TABLE, None, lambda: None, lambda line: None, get=get)
    assert "openreview" in evidence["A"] and "crossref" in evidence["B"] and evidence["C"] == {"s2": s2()}
    assert len(calls) == 3


@pytest.fixture
def library(zotero, tmp_path):  # noqa: F811
    hu = [{"creatorType": "author", "firstName": "Wenbo", "lastName": "Hu"}]
    paper(zotero, "DEPTH", "preprint", "DepthCrafter: generating consistent depth", creators=hu, date="2024-09-03", repository="arXiv",
          archiveID="arXiv:2409.02095", DOI="10.48550/arXiv.2409.02095", url="http://arxiv.org/abs/2409.02095",
          citationKey="huDepthCrafter2024", extra="TLDR: depth", collections=["C3DV"], tags=[{"tag": "depth"}])
    under(zotero, "SAID", "DEPTH", "note", note="<p>Comment: CVPR 2025</p>")
    paper(zotero, "HOLLOW", "journalArticle", "An empty article", creators=hu, publicationTitle="", language="en")
    evidence = {"DEPTH": {"s2": s2("Computer Vision and Pattern Recognition"), "crossref": pub.from_crossref(work(ISBN=["9783032373557"]))},
                "HOLLOW": {"s2": {"title": "An empty article", "externalIds": {"ArXiv": "2501.00001"}, "publicationDate": "2025-01-02"}},
                # Evidence on a published paper changes nothing: it is never brought up to date.
                "PUB": {"s2": s2("ICCV"), "crossref": pub.from_crossref(work())}}
    file = tmp_path / "evidence.json"
    file.write_text(json.dumps(evidence))
    return zotero, file


def test_a_preprint_becomes_what_it_was_published_as_and_comes_back(library, tmp_path, capsys):
    zotero, evidence = library  # noqa: F811
    before, file = held(zotero), tmp_path / "plan.json"
    code, out = run(capsys, "plan", "published", "--evidence", evidence, "--out", file)
    assert code == 0 and "1 [x] DepthCrafter" in out and "2 [ ] An empty article" in out and "UniK3D" not in out
    assert "becomes: conference paper, CVPR 2025, pages 2005-2015, DOI 10.1109/CVPR52734.2025.1" in out
    assert "becomes: preprint, arXiv, DOI 10.48550/arXiv.2501.00001" in out and "None" not in out
    assert "says: Semantic Scholar, Crossref, the authors' comment" in out and "not asked" in out
    assert run(capsys, "apply", "--plan", file, "--rows", "all", "--records", tmp_path / "records")[0] == 0
    got = zotero.items["DEPTH"]["data"]
    assert (got["itemType"], got["date"], got["proceedingsTitle"]) == ("conferencePaper", "2025-06-10", CVPR)
    assert got["ISBN"] == "978-3-03237355-7"
    # Its key, its arXiv number, its citation key and all that is master's stay; nothing litters Extra.
    assert got["extra"] == "TLDR: depth\narXiv: 2409.02095" and "repository" not in got and "archiveID" not in got
    assert got["citationKey"] == "huDepthCrafter2024" and got["collections"] == ["C3DV"] and got["tags"] == [{"tag": "depth"}]
    assert zotero.items["SAID"]["data"]["parentItem"] == "DEPTH"
    assert zotero.items["HOLLOW"]["data"]["itemType"] == "preprint" and zotero.items["HOLLOW"]["data"]["archiveID"] == "arXiv:2501.00001"
    assert upkeep.settled(zotero.items["PUB"]["data"]) == before["PUB"]
    # Brought up to date, it is a published paper: no later plan holds it.
    assert "DepthCrafter" not in run(capsys, "plan", "published", "--evidence", evidence, "--out", tmp_path / "again.json")[1]
    assert run(capsys, "undo", "--record", record_of(tmp_path / "records"))[0] == 0 and held(zotero) == before


def test_the_plan_published_needs_its_evidence(library, tmp_path, capsys):
    for args in (["published"], ["duplicates", "--evidence", library[1]]):
        with pytest.raises(SystemExit):
            run(capsys, "plan", *args, "--out", tmp_path / "p.json")
        assert "takes --evidence" in capsys.readouterr().err
