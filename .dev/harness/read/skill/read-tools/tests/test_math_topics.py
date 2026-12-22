from concurrent.futures import ThreadPoolExecutor

import pytest

from scripts import math_index, math_topics


def proposal(name):
    return {"name": name, "scope": f"Scope of {name}."}


def file(math, topics, previous=()):
    return math_topics.file_topics(topics, math, note="02-papers/[Journal] Title.md",
                                  citekey="Paper2025", previously_filed=set(previous))


def test_appends_only_new_topics_and_preserves_original_bytes(tmp_path):
    math = tmp_path / "05-math"
    (math / "geometry").mkdir(parents=True)
    (math / "geometry/Projection.md").write_text("---\naliases:\n  - Mapping\n---\n")
    original = "# My topics\r\n\r\n+ [x] [[Gradient]] — existing scope\r\nPersonal text".encode()
    topics = math / "topics.md"
    topics.write_bytes(original)
    rows = list(map(proposal, ["Projection", "Mapping", "Gradients", "Integral", "Kernel", "Kernels"]))
    assert file(math, rows, ["Integrals"]) == ["Kernel"]
    updated = topics.read_bytes()
    assert updated.startswith(original + b"\n")
    assert b"[Paper2025](02-papers/%5BJournal%5D%20Title.md)" in updated
    assert math_index.read_topics(topics)[-1] == math_index.Topic("Kernel", "Scope of Kernel.", "Paper2025")
    assert file(math, rows, ["Integral"]) == [] and topics.read_bytes() == updated


def test_first_attribution_and_concurrent_writers(tmp_path):
    math = tmp_path / "05-math"
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: file(math, [proposal("Tensor")]), range(4)))
    assert sum(bool(result) for result in results) == 1
    assert (math / "topics.md").read_text().count("**Tensor**") == 1
    line = math_topics.topic_line(proposal("Tensor"), "02-papers/Paper.md", "Key")
    assert line.endswith("(from [[02-papers/Paper|Key]])")


def test_concurrent_manual_edit_is_kept(tmp_path, monkeypatch):
    real_install = math_topics._install
    def edit_first(root, path, before, after):
        if not path.exists():
            path.write_text("# My replacement\n")
        return real_install(root, path, before, after)
    monkeypatch.setattr(math_topics, "_install", edit_first)
    assert file(tmp_path, [proposal("Matrix")]) == ["Matrix"]
    assert (tmp_path / "topics.md").read_text().startswith("# My replacement\n")


@pytest.mark.parametrize("row", [{"name": "../X", "scope": "s"}, {"name": "Integral", "scope": "a\nb"}])
def test_invalid_batch_writes_nothing(tmp_path, row):
    with pytest.raises(ValueError):
        file(tmp_path, [proposal("Tensor"), row])
    assert not (tmp_path / "topics.md").exists()


def test_a_topic_filed_before_is_not_restored_and_one_with_no_paper_is_masters(tmp_path):
    math = tmp_path / "05-math"
    assert file(math, [proposal("Kernel")], ["Kernel"]) == []
    assert not (math / "topics.md").exists()
    assert math_topics.file_topics([proposal("Kernel")], math, note=None, citekey=None,
                                   previously_filed=set()) == ["Kernel"]
    assert math_index.read_topics(math / "topics.md")[0].source == "master"


def test_symlinked_topics_file_is_preserved(tmp_path):
    math = tmp_path / "05-math"
    math.mkdir()
    outside = tmp_path / "outside.md"
    outside.write_text("original")
    (math / "topics.md").symlink_to(outside)
    with pytest.raises(ValueError, match="Unsafe path"):
        file(math, [proposal("Kernel")])
    assert outside.read_text() == "original"


def test_unreadable_topic_text_is_left_intact(tmp_path):
    topics = tmp_path / "topics.md"
    topics.write_bytes(b"\xff")
    with pytest.raises(ValueError, match="Cannot read"):
        file(tmp_path, [proposal("Tensor")])
    assert topics.read_bytes() == b"\xff"
