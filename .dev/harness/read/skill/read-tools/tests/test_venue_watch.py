import importlib.util
import sys
from pathlib import Path

import pytest

from scripts import venue_watch as vw

rv = vw.rv
SCRIPTS = Path(vw.__file__).parent

ATOM = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2308.04079v3</id>
    <updated>2023-08-08T13:00:00Z</updated>
    <published>2023-08-08T13:00:00Z</published>
    <title>3D Gaussian Splatting for Real-Time Radiance Field Rendering</title>
    <author><name>Bernhard Kerbl</name></author>
    <author><name>Georgios Kopanas</name></author>
    <arxiv:comment xmlns:arxiv="http://arxiv.org/schemas/atom">https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/</arxiv:comment>
    <arxiv:journal_ref xmlns:arxiv="http://arxiv.org/schemas/atom">ACM Transactions on Graphics, volume 42(4), July 2023</arxiv:journal_ref>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2606.02800v4</id>
    <updated>2026-09-01T00:00:00Z</updated>
    <published>2026-06-03T00:00:00Z</published>
    <title>Cosmos 3</title>
    <author><name>A</name></author>
    <author><name>B</name></author>
    <author><name>C</name></author>
  </entry>
</feed>
"""


@pytest.fixture(scope="module")
def table():
    return rv.render.load_table(SCRIPTS.parent / "structure" / "venues.json")


def test_the_atom_feed_gives_each_papers_newest_version_refs_and_author_count():
    got = vw.parse_atom(ATOM)
    assert set(got) == {"2308.04079", "2606.02800"}
    gs = got["2308.04079"]
    assert (gs["version"], gs["date"], gs["authors"]) == ("v3", "2023-08-08", 2)
    assert gs["journal_ref"] == "ACM Transactions on Graphics, volume 42(4), July 2023"
    assert gs["comment"].startswith("https://")
    cosmos = got["2606.02800"]
    assert (cosmos["version"], cosmos["date"], cosmos["journal_ref"], cosmos["comment"]) == (
        "v4", "2026-09-01", None, None,
    )


def test_batches_cut_a_list_into_runs_of_n():
    assert list(vw.batches(list(range(7)), 3)) == [[0, 1, 2], [3, 4, 5], [6]]
    assert list(vw.batches([], 3)) == []


def test_a_journal_ref_maps_through_the_table_with_its_year(table):
    assert vw.journal_ref_venue("ACM Transactions on Graphics, volume 42(4), July 2023", table) == ("TOG", 2023)
    assert vw.journal_ref_venue("IEEE TPAMI 2024", table) == ("TPAMI", 2024)
    assert vw.journal_ref_venue("Journal of Obscure Results 12 (2020) 1-9", table) is None
    assert vw.journal_ref_venue("ACM Transactions on Graphics", table) is None
    assert vw.journal_ref_venue(None, table) is None


@pytest.mark.parametrize(
    "comment, expected",
    [
        ("Accepted at CVPR 2025", ("CVPR", 2025)),
        ("To appear in ICLR 2025", ("ICLR", 2025)),
        ("NeurIPS 2024 (spotlight)", ("NeurIPS", 2024)),
        ("Camera-ready version, ECCV 2024", ("ECCV", 2024)),
        ("Published in ICRA 2024. 8 pages", ("ICRA", 2024)),
        ("CVPR 2025", ("CVPR", 2025)),
        ("CVPR 2025 Workshop on Autonomous Driving", ("CVPRW", 2025)),
        ("Submitted to ICLR 2025", None),
        ("Under review at CVPR 2025", None),
        ("In submission", None),
        ("Rejected from NeurIPS 2024, will resubmit", None),
        ("Project page: https://example.org", None),
        ("Technical report, 42 pages", None),
        ("12 pages, 8 figures", None),
        ("Accepted at the Journal of Obscure Results 2024", None),
        (None, None),
    ],
)
def test_a_comment_counts_only_when_it_states_an_acceptance_of_a_mapped_venue(table, comment, expected):
    got = vw.comment_acceptance(comment, table)
    assert (got and got[:2]) == expected


def test_a_workshop_is_a_table_row_whose_match_keys_name_workshop(table):
    assert vw.is_workshop("CVPRW", table) and vw.is_workshop("ICCVW", table)
    assert not vw.is_workshop("CVPR", table) and not vw.is_workshop(None, table)


@pytest.mark.parametrize(
    "item_type, title, comment, authors, why",
    [
        ("report", "Something", None, 3, "item type report"),
        ("preprint", "Cosmos 3: a technical report", None, 3, "the title says technical report"),
        ("preprint", "Model Card for X", None, 3, "the title says model card"),
        ("preprint", "X", "Technical report of the Y team", 3, "the comment says technical report"),
        ("preprint", "X", None, 50, "50 authors"),
        ("preprint", "X", None, 49, None),
        ("preprint", "A technique for reports", "12 pages", 2, None),
    ],
)
def test_a_report_is_told_by_type_title_comment_or_author_count(item_type, title, comment, authors, why):
    assert vw.report_reason(item_type, title, comment, authors) == why


def s2(title, venue="", year=2024, authors=2, pv=None):
    return {
        "paperId": "s", "title": title, "venue": venue, "publicationVenue": pv, "year": year,
        "publicationDate": f"{year}-06-01", "journal": None, "externalIds": {},
        "authors": [{"name": f"A{i}"} for i in range(authors)],
    }


def atom(version="v2", journal_ref=None, comment=None, authors=2):
    return {"version": version, "date": "2025-01-02", "journal_ref": journal_ref, "comment": comment, "authors": authors, "title": "T"}


ITEM = {"item_key": "K1", "arxiv_id": "2501.00001", "title": "Splats", "item_type": "preprint", "year": 2025}


def test_rule_1_s2s_mapped_venue_publishes_the_paper(table):
    got = vw.decide(ITEM, s2("Splats", "CVPR"), atom(), table, first=True)
    assert (got["state"], got["venue"], got["venue_year"], got["mapped"], got["source"]) == (
        "published", "CVPR", 2024, True, "s2",
    )
    assert got["arxiv_version"] == "v2"


def test_rule_2_arxivs_journal_ref_publishes_when_s2_is_arxiv_only(table):
    got = vw.decide(ITEM, s2("Splats", "arXiv.org"), atom(journal_ref="ACM Trans. Graph. 42(4), 2023"), table, first=True)
    assert (got["state"], got["venue"], got["venue_year"], got["source"]) == ("published", "TOG", 2023, "arxiv-journal-ref")


def test_rule_3_an_accepting_comment_publishes_a_submitted_one_does_not(table):
    got = vw.decide(ITEM, None, atom(comment="Accepted at ICLR 2025"), table, first=True)
    assert (got["state"], got["venue"], got["venue_year"], got["source"]) == ("published", "ICLR", 2025, "arxiv-comment")
    got = vw.decide(ITEM, None, atom(comment="Submitted to ICLR 2025"), table, first=True)
    assert got["state"] == "watching" and got["venue"] is None


def test_rule_4_an_unmapped_s2_venue_publishes_with_its_raw_name(table):
    got = vw.decide(ITEM, s2("Splats", "Journal of Obscure Results"), atom(), table, first=True)
    assert (got["state"], got["venue"], got["mapped"], got["source"]) == ("published", "Journal of Obscure Results", False, "s2")


def test_rule_5_a_workshop_is_recorded_and_the_paper_keeps_watching(table):
    got = vw.decide(ITEM, s2("Splats", "CVPR Workshops"), atom(comment="CVPR 2025 Workshop on X"), table, first=True)
    assert (got["state"], got["workshop"], got["venue"]) == ("watching", "CVPRW 2024", None)
    # The main venue found beside a workshop wins.
    got = vw.decide(ITEM, s2("Splats", "CVPR Workshops"), atom(comment="Accepted at CVPR 2025"), table, first=True)
    assert (got["state"], got["venue"], got["workshop"]) == ("published", "CVPR", "CVPRW 2024")


def test_a_comment_accepting_at_a_main_venues_workshop_records_a_workshop(table):
    comment = "Accepted at ICRA 2026's Workshop MM-SpatialAI: Multi-Modal Spatial AI for Robust Navigation"
    got = vw.decide(ITEM, None, atom(comment=comment), table, first=True)
    assert (got["state"], got["venue"], got["workshop"]) == ("watching", None, "ICRA workshop 2026")


def test_an_unmapped_s2_venue_naming_a_workshop_records_a_workshop(table):
    raw = "International Workshop on Machine Learning for Signal Processing"
    got = vw.decide(ITEM, s2("Splats", raw), atom(), table, first=True)
    assert (got["state"], got["venue"], got["workshop"]) == ("watching", None, f"{raw} 2024")


def test_a_venue_the_table_maps_is_trusted_whatever_s2_calls_it(table):
    wacv = "IEEE Workshop/Winter Conference on Applications of Computer Vision"
    got = vw.decide(ITEM, s2("Splats", wacv), atom(), table, first=True)
    assert (got["state"], got["venue"], got["workshop"]) == ("published", "WACV", None)


def test_rule_6_a_report_is_decided_at_the_first_check_only_and_after_rules_1_to_4(table):
    got = vw.decide(ITEM, s2("Splats", authors=294), atom(authors=296), table, first=True)
    assert (got["state"], got["detail"]) == ("report", "296 authors")
    got = vw.decide(ITEM, s2("Splats", authors=294), atom(authors=296), table, first=False)
    assert got["state"] == "watching"
    got = vw.decide(ITEM, s2("Splats", "ICRA", authors=170), atom(authors=170), table, first=True)
    assert (got["state"], got["venue"]) == ("published", "ICRA")
    got = vw.decide({**ITEM, "item_type": "report"}, None, atom(), table, first=True)
    assert got["state"] == "report"


def test_rule_7_anything_else_keeps_watching_with_the_evidence(table):
    got = vw.decide(ITEM, s2("Another title entirely", "CVPR"), atom(), table, first=True)
    assert got["state"] == "watching" and "titles disagree" in got["detail"]
    got = vw.decide(ITEM, None, None, table, first=True)
    assert (got["state"], got["arxiv_version"], got["detail"]) == ("watching", None, "arxiv: unavailable")


class Refusing:
    """An opener whose every call is arXiv's 429."""

    def __init__(self):
        self.calls = []

    def open(self, request, timeout=None):
        self.calls.append(request.full_url)
        raise vw.urllib.error.HTTPError(request.full_url, 429, "Rate exceeded", {}, None)


def test_after_a_batch_fails_every_try_arxiv_is_not_asked_again_in_the_run(monkeypatch):
    opener = Refusing()
    monkeypatch.setattr(vw, "_OPENER", opener)
    monkeypatch.setattr(vw, "ARXIV_BATCH", 1)
    got, state = vw.arxiv_lookup(["2501.00001", "2501.00002", "2501.00003"], "http://arxiv.test", pause=0, timeout=1, backoff=(0, 0))
    assert (got, state) == ({}, "unavailable")
    assert len(opener.calls) == vw.ARXIV_TRIES
    assert all("2501.00001" in url for url in opener.calls)
