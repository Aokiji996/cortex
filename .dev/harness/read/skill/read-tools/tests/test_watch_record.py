import json

import pytest

from scripts import venue_watch as watch


def test_console_watch_records_three_outcomes_and_manual_states(tmp_path, monkeypatch, capsys):
    record = tmp_path / "library" / "venue-watch.json"
    papers = [
        {"key": key, "title": title, "repository": "arXiv", "archiveID": "arXiv:" + arxiv,
         "date": ("2024", "02"), "itemType": "preprint"}
        for key, title, arxiv in (("A", "Splats", "2402.00001"), ("B", "Model Card", "2402.00002"),
                                  ("C", "Maps", "2402.00003"))
    ]
    monkeypatch.setattr(watch.render, "fetch_library", lambda url: papers)
    monkeypatch.setattr(watch.rv, "s2_key", lambda: "test-key")
    def scholar(items, url, key, interval):
        assert key == "test-key"
        return {"2402.00001": {"title": "Splats", "venue": "CVPR", "year": 2024}}
    monkeypatch.setattr(watch, "s2_lookup", scholar)
    monkeypatch.setattr(watch, "arxiv_lookup", lambda *args, **kwargs: ({}, "unavailable"))

    def run(*args):
        assert watch.main(["--record", str(record), *args]) == 0
        return json.loads(capsys.readouterr().out)

    report = run()
    assert report["published"] == [{"item_key": "A", "title": "Splats", "venue": "CVPR",
                                    "venue_year": 2024, "source": "s2", "mapped": True}]
    assert (report["reports"], report["watching"], report["unanswered"], report["arxiv"]) == (
        1, 1, 2, "unavailable")
    original = record.read_bytes()
    run("--items", "C", "--set-state", "ignored")
    assert record.with_suffix(".json.bak").read_bytes() == original
    papers.pop(1)
    run("--items", "A")
    entries = watch.load_record(record)
    assert entries["B"]["gone"] and entries["C"]["set_by"] == "master"
    assert all(len(entry["history"]) == 1 for entry in entries.values())
    run("--items", "C", "--set-state", "watch")
    run("--items", "C")
    entries = watch.load_record(record)
    assert len(entries["C"]["history"]) == 2
    assert entries["C"]["first_checked"] == entries["C"]["history"][0]["checked_at"]
    assert entries["C"]["last_checked"] == entries["C"]["history"][1]["checked_at"]


def test_failed_refresh_preserves_record_and_backup(tmp_path, monkeypatch):
    record = tmp_path / "record.json"
    record.write_text("{}")
    def unavailable(url):
        raise OSError("Zotero unavailable")
    monkeypatch.setattr(watch.render, "fetch_library", unavailable)
    with pytest.raises(OSError, match="Zotero unavailable"):
        watch.main(["--record", str(record)])
    assert record.read_text() == "{}" and not record.with_suffix(".json.bak").exists()
    record.write_text("broken")
    with pytest.raises(ValueError):
        watch.load_record(record)
