import json
import sys

import pytest

from scripts.math_index import (
    Ambiguous, Topic, fold, index_lines, load, main, name_problem, near, read_topics, topic_lines,
)


@pytest.mark.parametrize(
    "name",
    ["Transformer", "Vision Transformer", "Self-Attention", "Mixture of Experts", "3D Gaussian Splatting", "U-Net"],
)
def test_a_title_case_name_passes(name):
    assert name_problem(name) is None


@pytest.mark.parametrize(
    "name",
    ["", "vision transformer", "Vision transformer", "Transformer!", "Two  Spaces", " Leading",
     "Trailing-", "of Experts", "X" * 61, 7],
)
def test_a_name_off_the_rule_is_named(name):
    assert name_problem(name)


def test_the_fold_drops_case_punctuation_and_a_plural():
    assert fold("Transformers") == fold("transformer") == "transformer"
    assert fold("Vision-Transformer") == fold("vision transformer")
    assert fold("ViT") == "vit"


@pytest.mark.parametrize(
    "a, b, close",
    [
        ("Vision Transformer", "Transformer", True),
        ("Self-Attention", "Attention", True),
        ("Denoising Diffusion", "Diffusion Model", False),
        ("Denoising Diffusion", "Denoising Score Matching", False),
        ("Neural Radiance Field", "Radiance Field", True),
        ("Kalman Filter", "Transformer", False),
    ],
)
def test_near_is_half_the_words_shared_or_one_name_inside_the_other(a, b, close):
    assert near(a, b) is close and near(b, a) is close


MASTER = """# Math topics

Some words of mine.

- **Volume Rendering** — accumulating colour along a ray (from [[03-papers/2DGS|huang2024]])
- [ ] **Spherical Harmonics**: view-dependent colour
- [[07-math/EWA Splatting]] — the footprint of a Gaussian
- TSDF Fusion - fusing depth maps
- Distortion Loss
  - a nested note, not an entry
* A sentence master wrote that is far too long to be the name of any topic at all, really
## Not an entry
"""


def test_the_entries_are_the_top_level_items_by_their_leading_name(tmp_path):
    path = tmp_path / "topics.md"
    path.write_text(MASTER)
    got = read_topics(path)
    assert [t.name for t in got] == [
        "Volume Rendering",
        "Spherical Harmonics",
        "EWA Splatting",
        "TSDF Fusion",
        "Distortion Loss",
    ]
    assert got[0] == Topic(
        "Volume Rendering",
        "accumulating colour along a ray",
        "huang2024",
    )
    assert got[0].scope == "accumulating colour along a ray"
    assert (got[0].source, got[1].source) == ("huang2024", "")
    assert (got[1].scope, got[3].scope, got[4].scope) == (
        "view-dependent colour",
        "fusing depth maps",
        "",
    )


def test_recursive_index_and_links(tmp_path, monkeypatch, capsys):
    root = tmp_path / "05-math"
    for category in ("algebra", "geometry/projective"):
        folder = root / category
        folder.mkdir(parents=True)
        (folder / "Projection.md").write_text("A chapter")
    note = root / "Transformer.md"
    note.write_text("---\naliases: [ViT, Model]\nscope: attention\nsources:\n  - paper1\n---\nBody")
    (root / "topics.md").write_text("- **Kalman Filter** — estimation (from [Paper](Note.md))")
    (root / "algebra" / "topics.md").write_text("A chapter with the same filename as the root list")

    index = load(root)
    entry = index.exact("Transformers")
    assert entry.category is None and entry.sources == ("paper1",)
    assert index.exact("Model") == index.bare("ViT") == index.resolve("[[vit]]") == entry
    assert index.resolve("[[02-papers/Transformer]]") is None
    assert index.resolve("[[07-math/old/Transformer#Heading|text]]") == entry
    assert index.resolve("[[05-math/ViT]]") is None
    assert index.exact("topics").category == "algebra"
    assert index.topic("Kalman Filters") == Topic("Kalman Filter", "estimation", "Paper")
    assert index.resolve("[[05-math/Kalman Filter]]") == index.topic("Kalman Filter")
    assert index.resolve("[[Kalman Filter]]") is None
    assert index.near("Extended Kalman Filter") == ["Kalman Filter"]
    assert index.near("Transformers") == []
    ambiguous = index.exact("Projection")
    assert isinstance(ambiguous, Ambiguous)
    assert ambiguous == index.resolve("[[05-math/algebra/Projection]]")
    assert index.bare("Projection") == ambiguous
    assert all(path in index.problems[0] for path in ambiguous.paths)
    assert any("uncategorized" in line and "ViT" in line for line in index_lines(index))
    assert topic_lines(index) == ["- [[05-math/Kalman Filter]]: estimation"]

    monkeypatch.setattr(sys, "argv", ["math_index.py", "--math-dir", str(root)])
    assert main() == 0
    result = json.loads(capsys.readouterr().out)
    assert len(result["chapters"]) == 4 and len(result["topics"]) == 1 and result["problems"]
    (root / "algebra" / "Projection.md").unlink()
    assert load(root).resolve("[[07-math/Projection]]").category == "geometry/projective"
    assert not load(root).problems
    monkeypatch.setattr(sys, "argv", [*sys.argv, "--lines"])
    assert main() == 0 and "Kalman Filter" in capsys.readouterr().out


def test_a_checkouts_chapters_stand_for_the_vaults_of_the_same_name(tmp_path):
    vault, project = tmp_path / "05-math", tmp_path / "worktree/openspec/math"
    for root, category, scope in ((vault, "algebra", "old"), (vault, "geometry", "kept"), (project, "analysis", "new")):
        folder = root / category
        folder.mkdir(parents=True)
        name = "Tensor" if scope == "kept" else "Projection"
        (folder / f"{name}.md").write_text(f"---\nscope: {scope}\n---\nBody")
    (vault / "topics.md").write_text("- **Kalman Filter** — estimation")
    (project / "topics.md").write_text("no chapter")
    index = load(vault, project)
    assert [(entry.path, entry.scope) for entry in index.chapters] == [
        ("05-math/analysis/Projection.md", "new"), ("05-math/geometry/Tensor.md", "kept")]
    assert not index.problems and index.topic("Kalman Filter")
    assert index.resolve("[[05-math/analysis/Projection]]").category == "analysis"
    assert [entry.path for entry in load(vault).chapters] == [
        "05-math/algebra/Projection.md", "05-math/geometry/Tensor.md"]
    assert load(vault, tmp_path / "none").chapters == load(vault).chapters
