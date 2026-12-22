import json
from dataclasses import replace

import pytest

from scripts import math_chapter as chapter, math_index


@pytest.fixture
def first():
    return chapter.Chapter("Projection", "Maps onto a subspace.", "geometry/linear",
                           ("Projector",), ("Smith2025",), "# Projection\n\nDefinition.\n")


@pytest.fixture
def places(tmp_path):
    # The vault's math folder, and a worktree of the project.
    worktree = tmp_path / "math-projection"
    (worktree / "openspec/math").mkdir(parents=True)
    return tmp_path / "05-math", worktree


def write(c, worktree):
    path = worktree / "openspec/math" / c.category / (c.name + ".md")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(chapter.render_chapter(c))
    return path


def test_a_chapter_is_read_back_from_its_file_and_checked(places, first):
    math, worktree = places
    path = write(first, worktree)
    assert "category" not in path.read_text() and "written_by: math-distill" in path.read_text()
    assert chapter.read_chapter(path, worktree / "openspec/math") == first
    assert chapter.check_file(path, math) == {"item": "openspec/math/geometry/linear/Projection.md",
                                              "place": "05-math/geometry/linear/Projection.md",
                                              "errors": [], "moves": []}
    # The chapter of the worktree is in the index under the place it takes in the vault.
    entry = math_index.load(math, worktree / "openspec/math").exact("Projector")
    assert (entry.path, entry.category, entry.scope, entry.sources) == (
        "05-math/geometry/linear/Projection.md", "geometry/linear", first.scope, first.sources)


def test_a_file_off_its_form_is_named(places, first):
    math, worktree = places
    path = write(first, worktree)
    path.write_text("No frontmatter.\n")
    assert any(error.startswith("scope:") for error in chapter.check_file(path, math)["errors"])
    path.write_text("---\nscope: s\nsources: Key\n---\nBody %% here\n")
    errors = chapter.check_file(path, math)["errors"]
    assert {error.split(":")[0] for error in errors} == {"sources", "body"}
    top = worktree / "openspec/math/Projection.md"
    top.write_text(chapter.render_chapter(first))
    path.unlink()
    assert any(error.startswith("category:") for error in chapter.check_file(top, math)["errors"])
    with pytest.raises(ValueError, match="A chapter is openspec/math"):
        chapter.check_file(worktree / "openspec/Projection.md", math)


def test_a_chapter_the_vault_holds_elsewhere_is_a_move(places, first):
    math, worktree = places
    old = math / "algebra/Projection.md"
    old.parent.mkdir(parents=True)
    old.write_text(chapter.render_chapter(replace(first, category="algebra")))
    path = write(first, worktree)
    result = chapter.check_file(path, math)
    assert result["errors"] == [] and result["moves"] == ["05-math/algebra/Projection.md"]
    # Another chapter's alias in the vault still conflicts.
    (math / "algebra/Mapping.md").write_text('---\naliases:\n  - "Projector"\n---\n')
    assert any(error.startswith("aliases:") for error in chapter.check_file(path, math)["errors"])


@pytest.mark.parametrize(("changes", "field"), [
    ({"name": "../X"}, "name"), ({"category": "a/../bad"}, "category"), ({"category": "/tmp"}, "category"),
    ({"category": "a//b"}, "category"), ({"category": ""}, "category"), ({"body": " ---\nextra"}, "body"),
    ({"body": "x" * 60001}, "body"), ({"body": "abc %% def"}, "body"), ({"aliases": ("Four", "Fours")}, "aliases"),
    ({"aliases": ("X" * 61,)}, "aliases"), ({"sources": "Key"}, "sources"),
])
def test_invalid_inputs(first, changes, field):
    errors = chapter.check_chapter(replace(first, **changes), math_index.Index([], [], []))
    assert any(error.startswith(field + ":") for error in errors)


def test_link_paths_aliases_and_duplicate_names(places, first):
    math, _ = places
    (math / "geometry").mkdir(parents=True)
    (math / "geometry/Tensor.md").write_text('---\naliases:\n  - "Array"\n---\n')
    (math / "topics.md").write_text("- **Kernel** — a scope\n")
    index = math_index.load(math)
    for target in ("05-math/geometry/Tensor", "05-math/Kernel", "05-math/geometry/linear/Projection"):
        assert chapter.check_chapter(replace(first, body=f"[[{target}|label]]"), index) == []
    for target in ("Array", "05-math/Tensor", "05-math/elsewhere/Kernel", "07-math/geometry/Tensor"):
        assert chapter.check_chapter(replace(first, body=f"[[{target}]]"), index)
    assert chapter.check_chapter(replace(first, aliases=("Array",)), index)
    (math / "Tensor.md").write_text("duplicate name")
    assert chapter.check_chapter(replace(first, body="[[05-math/geometry/Tensor]]"), math_index.load(math))


def test_cli(places, first, capsys):
    math, worktree = places
    path = write(first, worktree)
    assert chapter.main(["check", str(path), "--math-dir", str(math)]) == 0
    assert json.loads(capsys.readouterr().out)["item"] == "openspec/math/geometry/linear/Projection.md"
    path.write_text(chapter.render_chapter(replace(first, body="[[05-math/Unknown]]")))
    assert chapter.main(["check", str(path), "--math-dir", str(math)]) == 1
    assert "unknown or ambiguous" in json.loads(capsys.readouterr().out)["errors"][0]
    with pytest.raises(SystemExit) as exit:
        chapter.main(["check", str(path.with_name("None.md")), "--math-dir", str(math)])
    assert exit.value.code == 2
