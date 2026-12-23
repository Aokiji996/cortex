import json
import os
import subprocess

import pytest

from scripts import check_read as check, vault_merge as merger, write_read as writer


FACTS = check.PaperFacts("PDFKEY", 3)
TEXT = "### Problem\n**Motivation:**\nA problem.\n### Method\n```mermaid\nflowchart TD\nA --> B\n```\n[Fig](zotero://open-pdf/library/items/PDFKEY?page=2)"
OUTPUTS = {"text": TEXT, "core_components": "- Example.", "ai_score": 8.5,
           "code_url": "None", "math_topics": []}
READ = "papers/Cite2026.md"
CHAPTER = "math/geometry/Projection.md"
OUTLINE = "learn/harmonics/index.md"
INDEX = ("# Harmonics\n\nAim: [goal.md](goal.md)\n\n"
         "- [ ] [Sum](01-sum.md): a function is a weighted sum.\n"
         "- [ ] [Bands](02-bands.md): band l has 2l+1 functions.\n")


def git(project, *args):
    return subprocess.run(["git", "-C", str(project), *args], check=True, capture_output=True, text=True).stdout


def put(project, doc, text):
    path = project / "openspec" / doc
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    git(project, "add", "-A")
    git(project, "commit", "-q", "-m", f"Write {doc}")


def drop(project, doc):
    git(project, "rm", "-q", f"openspec/{doc}")
    git(project, "commit", "-q", "-m", f"Remove {doc}")


def read_text(**changes):
    return writer.render_read(writer.Read("Cite2026", "KEY", "A Paper", FACTS, {**OUTPUTS, **changes}))


def note_text(review=True, project_url=True):
    # The note as the template makes it; project_url=False: a note made before the template held
    # that line, with the five lines of before.
    state = ("%%\n> status:: reading\n> rate:: 5\n> interesting_rate:: 2\n> ai_score:: 0\n> code_url:: None\n"
             + ("> project_url:: None\n" if project_url else "") + "%%\n")
    regions = [("core_components", "\n"), ("contents", "\n")]
    if review:
        regions.append(("review", "An old staged read.\n"))
    regions.append(("paper_state", state))
    return ('---\nzotero_item_key: "KEY"\n---\n# Paper\n## Highlights\nMaster\'s mark.\n' +
            "".join(f"%% begin {name} %%\n{body}%% end {name} %%\n" for name, body in regions))


def body(text, name):
    start, end = merger._regions(text)[name]
    return text[start:end]


@pytest.fixture
def places(tmp_path):
    # The project's main checkout, and a vault with its papers folder.
    project, vault = tmp_path / "library", tmp_path / "00-brain"
    (vault / "02-papers").mkdir(parents=True)
    (project / "openspec").mkdir(parents=True)
    git(project, "init", "-q")
    git(project, "config", "user.name", "Test")
    git(project, "config", "user.email", "test@example.org")
    (project / "README.md").write_text("# library\n")
    git(project, "add", "-A")
    git(project, "commit", "-q", "-m", "Start library")
    return project, vault


def states(results):
    return {result["doc"]: result["state"] for result in results}


def record(project):
    return json.loads((project / "vault-merged.json").read_text())["docs"]


def test_files_are_written_recorded_and_not_written_twice(places):
    project, vault = places
    put(project, CHAPTER, "---\nscope: s\n---\nBody\n")
    put(project, OUTLINE, INDEX)
    put(project, "learn/harmonics/goal.md", "# Harmonics\n")
    put(project, "learn/.gitkeep", "")
    results, state = merger.merge(project, vault)
    assert states(results) == {CHAPTER: "new", OUTLINE: "new", "learn/harmonics/goal.md": "new"}
    assert [result["to"] for result in results] == [
        "05-math/geometry/Projection.md", "04-learn/harmonics/goal.md", "04-learn/harmonics/index.md"]
    assert (vault / "05-math/geometry/Projection.md").read_text() == "---\nscope: s\n---\nBody\n"
    assert (vault / "04-learn/harmonics/index.md").read_text() == INDEX
    assert (vault / "04-learn/harmonics/index.md").stat().st_mode & 0o777 == (0o644 if os.name == "posix" else 0o666)
    assert state == "committed" and not git(project, "status", "--porcelain")
    assert git(project, "log", "-1", "--format=%s").strip() == "Record the merge to the vault"
    assert record(project)[CHAPTER]["file"] == "05-math/geometry/Projection.md"
    kept = (project / "vault-merged.json").read_bytes()
    results, state = merger.merge(project, vault)
    assert set(states(results).values()) == {"merged"} and state == "unchanged"
    assert (project / "vault-merged.json").read_bytes() == kept
    put(project, CHAPTER, "---\nscope: s\n---\nBody, revised\n")
    assert states(merger.merge(project, vault)[0])[CHAPTER] == "changed"
    assert (vault / "05-math/geometry/Projection.md").read_text().endswith("revised\n")


def test_the_dry_run_writes_nothing_and_lists_what_waits(places, capsys):
    project, vault = places
    put(project, CHAPTER, "Body\n")
    put(project, "learn/harmonics/goal.md", "# Harmonics\n")
    merger.merge(project, vault)
    put(project, CHAPTER, "Body, revised\n")
    put(project, "learn/harmonics/goal.md", "# Harmonics, revised\n")
    put(project, OUTLINE, INDEX)
    put(project, READ, read_text())
    (vault / "04-learn/harmonics/goal.md").write_text("# Master's own aim\n")
    kept = (project / "vault-merged.json").read_bytes()
    head = git(project, "rev-parse", "HEAD")
    results = merger.plan(project, vault)
    assert states(results) == {READ: "new", CHAPTER: "changed", "learn/harmonics/goal.md": "edited", OUTLINE: "new"}
    assert results[0]["to"] is None and "the plugin makes it at the merge" in results[0]["why"]
    assert "project_page" not in results[0]
    assert (vault / "05-math/geometry/Projection.md").read_text() == "Body\n"
    assert not (vault / "04-learn/harmonics/index.md").exists() and not list((vault / "02-papers").iterdir())
    assert (project / "vault-merged.json").read_bytes() == kept and git(project, "rev-parse", "HEAD") == head
    assert merger.main(["plan", "--project", str(project), "--vault", str(vault)]) == 0
    out = capsys.readouterr().out
    assert "Would be written (3):" in out and "Would stop, master's in the vault (1):" in out
    assert "edited   learn/harmonics/goal.md -> 04-learn/harmonics/goal.md: master edited it in the vault" in out
    assert out.strip().endswith("In the vault already: 0")


def test_a_file_master_edited_stops_and_the_others_go_on(places):
    project, vault = places
    put(project, CHAPTER, "Body\n")
    put(project, "learn/harmonics/goal.md", "# Harmonics\n")
    merger.merge(project, vault)
    chapter = vault / "05-math/geometry/Projection.md"
    chapter.write_text("Body, with master's own line\n")
    # Nothing new in the project: master's file stands and nothing waits.
    assert states(merger.plan(project, vault))[CHAPTER] == "merged"
    put(project, CHAPTER, "Body, revised\n")
    put(project, "learn/harmonics/goal.md", "# Harmonics, revised\n")
    before = record(project)[CHAPTER]
    results, _ = merger.merge(project, vault)
    assert states(results) == {CHAPTER: "edited", "learn/harmonics/goal.md": "changed"}
    assert "master edited it in the vault since the last merge" in results[0]["why"]
    assert chapter.read_text() == "Body, with master's own line\n" and record(project)[CHAPTER] == before
    assert (vault / "04-learn/harmonics/goal.md").read_text() == "# Harmonics, revised\n"
    # Master's edit is brought into the project: the two agree, and the merge records it.
    put(project, CHAPTER, "Body, with master's own line\n")
    assert states(merger.merge(project, vault)[0])[CHAPTER] == "merged"
    put(project, CHAPTER, "Body, with master's own line, and more\n")
    assert states(merger.merge(project, vault)[0])[CHAPTER] == "changed"
    assert chapter.read_text() == "Body, with master's own line, and more\n"


def test_a_file_the_script_never_wrote_is_masters(places):
    project, vault = places
    chapter = vault / "05-math/geometry/Projection.md"
    chapter.parent.mkdir(parents=True)
    chapter.write_text("Master's chapter\n")
    put(project, CHAPTER, "Body\n")
    results, state = merger.merge(project, vault)
    assert states(results) == {CHAPTER: "edited"} and "did not write" in results[0]["why"]
    assert chapter.read_text() == "Master's chapter\n" and state == "unchanged"
    chapter.write_text("Body\n")
    assert states(merger.merge(project, vault)[0]) == {CHAPTER: "merged"}
    assert record(project)[CHAPTER]["file"] == "05-math/geometry/Projection.md"
    # An empty file, as Obsidian makes one when a link to it is clicked, counts as no file.
    sum_ = vault / "04-learn/harmonics/01-sum.md"
    sum_.parent.mkdir(parents=True)
    sum_.write_text("\n")
    put(project, "learn/harmonics/01-sum.md", "# Sum\n")
    assert states(merger.merge(project, vault)[0])["learn/harmonics/01-sum.md"] == "new"
    assert sum_.read_text() == "# Sum\n"


def test_master_ticks_are_kept_and_are_no_edit(places):
    project, vault = places
    put(project, OUTLINE, INDEX)
    merger.merge(project, vault)
    outline = vault / "04-learn/harmonics/index.md"
    outline.write_text(INDEX.replace("- [ ] [Bands]", "- [x] [Bands]"))
    assert states(merger.plan(project, vault)) == {OUTLINE: "merged"}
    # A newer outline: a line reworded, one added (ticked in the project by mistake), the order changed.
    newer = ("# Harmonics\n\nAim: [goal.md](goal.md)\n\n"
             "- [x] [Orthonormal](03-orthonormal.md): a coefficient is one integral.\n"
             "- [ ] [The bands](02-bands.md): band l has 2l+1 of them.\n"
             "- [ ] [Sum](01-sum.md): a function is a weighted sum.\n")
    put(project, OUTLINE, newer)
    assert states(merger.merge(project, vault)[0]) == {OUTLINE: "changed"}
    assert outline.read_text() == newer.replace("- [x] [Orth", "- [ ] [Orth").replace("- [ ] [The bands]", "- [x] [The bands]")
    outline.write_text(outline.read_text().replace("- [ ] [Sum]", "- [X] [Sum]"))
    assert states(merger.merge(project, vault)[0]) == {OUTLINE: "merged"}
    # A box and a word: the word is an edit.
    outline.write_text(outline.read_text().replace("weighted sum", "sum with weights"))
    put(project, OUTLINE, newer + "- [ ] [Colour](04-colour.md): the colour is that sum.\n")
    results, _ = merger.merge(project, vault)
    assert states(results) == {OUTLINE: "edited"} and "sum with weights" in outline.read_text()
    assert "- [X] [Sum]" in outline.read_text() and "Colour" not in outline.read_text()


def test_a_new_outline_takes_no_tick_from_the_project_and_a_chapter_keeps_its_boxes(places):
    project, vault = places
    put(project, OUTLINE, INDEX.replace("- [ ] [Sum]", "- [x] [Sum]"))
    put(project, "learn/harmonics/01-sum.md", "- [x] a task line of a chapter\n")
    merger.merge(project, vault)
    assert (vault / "04-learn/harmonics/index.md").read_text() == INDEX
    assert (vault / "04-learn/harmonics/01-sum.md").read_text() == "- [x] a task line of a chapter\n"
    assert merger.with_boxes(b"* [ ] plain\r\n- [ ] [a](b.md)\r\n", b"- [x] [other words](b.md)\n* [x] plain") == (
        b"* [x] plain\r\n- [x] [a](b.md)\r\n")


def test_a_file_master_removed_is_not_written_again_until_it_is_forgotten(places, capsys):
    project, vault = places
    put(project, CHAPTER, "Body\n")
    merger.merge(project, vault)
    chapter = vault / "05-math/geometry/Projection.md"
    chapter.unlink()
    results, _ = merger.merge(project, vault)
    assert states(results) == {CHAPTER: "edited"} and "removed or moved" in results[0]["why"]
    assert not chapter.exists()
    assert merger.main(["forget", "math/geometry", "--project", str(project)]) == 0
    assert "Forgotten: math/geometry/Projection.md" in capsys.readouterr().out
    assert CHAPTER not in record(project) and not git(project, "status", "--porcelain")
    assert states(merger.merge(project, vault)[0]) == {CHAPTER: "new"} and chapter.read_text() == "Body\n"
    with pytest.raises(ValueError, match="The record knows no doc under papers"):
        merger.forget(project, ["papers"])


def test_a_read_goes_into_its_note(places):
    project, vault = places
    note = vault / "02-papers/[arXiv - 2026 - 01]Paper.md"
    original = note_text().replace("\n", "\r\n")
    note.write_bytes(original.encode())
    topics = [{"name": "New Topic", "scope": "One scope."}]
    put(project, READ, read_text(text=TEXT + "\n[[05-math/New Topic]]", math_topics=topics, ai_score=9,
                                 code_url="https://example.org/code"))
    planned = merger.plan(project, vault)[0]
    assert planned["state"] == "new" and planned["parts"] == list(merger.PARTS[:4]) and planned["topics"] == ["New Topic"]
    assert note.read_bytes() == original.encode()
    result = merger.merge(project, vault)[0][0]
    assert result == {"doc": READ, "state": "new", "to": "02-papers/[arXiv - 2026 - 01]Paper.md",
                      "parts": list(merger.PARTS[:4]), "kept": [], "topics": ["New Topic"]}
    text = note.read_bytes().decode()
    assert body(text, "core_components") == "- Example.\r\n"
    assert body(text, "contents") == (TEXT + "\n[[05-math/New Topic]]").replace("\n", "\r\n") + "\r\n"
    assert "> ai_score:: 9\r\n> code_url:: https://example.org/code\r\n" in text
    # Master's own lines, his highlights and the unused review region are as they were.
    expected = original.replace("ai_score:: 0", "ai_score:: 9").replace("code_url:: None", "code_url:: https://example.org/code")
    for name in ("core_components", "contents"):
        start, end = merger._regions(expected)[name]
        expected = expected[:start] + body(text, name) + expected[end:]
    assert text == expected and "> status:: reading\r\n> rate:: 5\r\n> interesting_rate:: 2" in text
    assert body(text, "review") == "An old staged read.\r\n"
    filed = (vault / "05-math/topics.md").read_text()
    assert "**New Topic** — One scope." in filed and "Cite2026" in filed and "02-papers/%5BarXiv" in filed
    entry = record(project)[READ]
    assert entry["note"] == result["to"] and entry["topics"] == ["New Topic"]
    assert set(entry["owners"].values()) == {"read"}
    kept = note.read_bytes()
    assert states(merger.merge(project, vault)[0]) == {READ: "merged"} and note.read_bytes() == kept
    # A topic master deleted from the topics file is not filed again by a later merge.
    (vault / "05-math/topics.md").write_text("# Math topics\n")
    put(project, READ, read_text(text=TEXT + "\n[[05-math/New Topic]]", math_topics=topics, ai_score=7))
    result = merger.merge(project, vault)[0][0]
    assert (result["state"], result["parts"], result["topics"]) == ("changed", ["ai_score", "code_url"], [])
    assert "ai_score:: 7" in note.read_text() and (vault / "05-math/topics.md").read_text() == "# Math topics\n"


def old_form(text, ai_score, code_url):
    # A read approved before the paper state was the template's block: its two lines alone.
    return text.replace(writer.state_block(ai_score, code_url), f"- ai_score: {ai_score}\n- code_url: {code_url}")


@pytest.mark.parametrize("form", [lambda text, *_: text, old_form], ids=["block", "old"])
def test_a_read_of_either_form_writes_the_same_note(places, form):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_text(note_text())
    put(project, READ, form(read_text(ai_score=9, code_url="https://example.org/code"), "9", "https://example.org/code"))
    result = merger.merge(project, vault)[0][0]
    assert (result["state"], result["parts"]) == ("new", list(merger.PARTS[:4]))
    # The read's fields are written; master's three are never touched.
    assert body(note.read_text(), "paper_state") == ("%%\n> status:: reading\n> rate:: 5\n> interesting_rate:: 2\n"
                                                     "> ai_score:: 9\n> code_url:: https://example.org/code\n"
                                                     "> project_url:: None\n%%\n")
    if form is old_form:
        # The approved read brought to the new form: nothing new for the note.
        put(project, READ, read_text(ai_score=9, code_url="https://example.org/code"))
        kept = note.read_bytes()
        result = merger.merge(project, vault)[0][0]
        assert (result["state"], result["parts"]) == ("changed", []) and note.read_bytes() == kept


def test_a_read_that_sets_a_field_of_masters_is_not_merged(places):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_text(note_text())
    put(project, READ, read_text().replace("> status:: no read", "> status:: finished"))
    result = merger.merge(project, vault)[0][0]
    assert result["state"] == "failed" and "`status` is master's" in result["why"]
    assert note.read_text() == note_text()


def test_the_project_page_stands_first_in_the_components_of_the_note(places, capsys):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_bytes(note_text().replace("\n", "\r\n").encode())
    page = "https://example.org/paper/"
    put(project, READ, read_text(project_page=page, core_components="- A.\n- B."))
    # The dry run shows the page, and writes nothing.
    planned = merger.plan(project, vault)[0]
    assert planned["parts"] == ["core_components", "contents", "ai_score", "project_url"] and planned["project_page"] == page
    assert merger.main(["plan", "--project", str(project), "--vault", str(vault)]) == 0
    assert f"core_components, contents, ai_score, project_url; project page: {page}" in capsys.readouterr().out
    assert body(note.read_bytes().decode(), "core_components") == "\r\n"
    result = merger.merge(project, vault)[0][0]
    assert result["project_page"] == page
    text = note.read_bytes().decode()
    assert body(text, "core_components") == f"Project page: {page}\r\n\r\n- A.\r\n- B.\r\n"
    assert f"%% begin core_components %%\r\nProject page: {page}\r\n\r\n- A." in text
    assert f"> code_url:: None\r\n> project_url:: {page}\r\n%%" in text
    # A second merge changes nothing, in the note or in the record.
    kept, recorded = note.read_bytes(), (project / "vault-merged.json").read_bytes()
    results, state = merger.merge(project, vault)
    assert states(results) == {READ: "merged"} and state == "unchanged"
    assert note.read_bytes() == kept and (project / "vault-merged.json").read_bytes() == recorded
    # A read that changes elsewhere leaves the region, and the plan names no page to write.
    put(project, READ, read_text(project_page=page, core_components="- A.\n- B.", ai_score=7))
    planned = merger.plan(project, vault)[0]
    assert planned["parts"] == ["ai_score"] and "project_page" not in planned
    # A read that no longer holds the line: the region is the components alone, as before.
    put(project, READ, read_text(core_components="- A.\n- B."))
    result = merger.merge(project, vault)[0][0]
    assert result["parts"] == ["core_components", "project_url"] and "project_page" not in result
    assert body(note.read_bytes().decode(), "core_components") == "- A.\r\n- B.\r\n"
    assert "> project_url:: None\r\n%%" in note.read_bytes().decode()
    assert record(project)[READ]["owners"]["core_components"] == "read"


def test_a_project_page_is_not_written_over_masters_components(places):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_text(note_text())
    put(project, READ, read_text())
    merger.merge(project, vault)
    assert body(note.read_text(), "core_components") == "- Example.\n"
    # The read gains a page: the region is still the read's, so the line is written above the components.
    put(project, READ, read_text(project_page="https://example.org/paper"))
    assert merger.merge(project, vault)[0][0]["parts"] == ["core_components", "project_url"]
    assert body(note.read_text(), "core_components") == "Project page: https://example.org/paper\n\n- Example.\n"
    # Master edits the region: a later page stays out of it, and the plan does not name it.
    text = note.read_text()
    start, end = merger._regions(text)["core_components"]
    note.write_text(text[:start] + "- Master's line.\n" + text[end:])
    put(project, READ, read_text(project_page="https://example.org/moved"))
    planned = merger.plan(project, vault)[0]
    assert (planned["parts"], planned["kept"]) == (["project_url"], ["core_components"]) and "project_page" not in planned
    merger.merge(project, vault)
    assert body(note.read_text(), "core_components") == "- Master's line.\n"
    assert "> project_url:: https://example.org/moved\n" in note.read_text()


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
@pytest.mark.parametrize("page", ["https://example.org/paper/", ""])
def test_a_note_of_five_lines_gains_project_url_after_code_url(places, newline, page):
    # About 640 notes were made before the template held project_url: their block has five lines.
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_bytes(note_text(project_url=False).replace("\n", newline).encode())
    put(project, READ, read_text(project_page=page, code_url="https://example.org/code"))
    planned = merger.plan(project, vault)[0]
    assert planned["parts"] == list(merger.PARTS) and note.read_bytes() == note_text(project_url=False).replace(
        "\n", newline).encode()
    result = merger.merge(project, vault)[0][0]
    assert result["parts"] == list(merger.PARTS)
    state = body(note.read_bytes().decode(), "paper_state")
    assert state == newline.join(["%%", "> status:: reading", "> rate:: 5", "> interesting_rate:: 2", "> ai_score:: 8.5",
                                  "> code_url:: https://example.org/code", f"> project_url:: {page or 'None'}", "%%", ""])
    # The note is otherwise as it was, and a second merge has nothing to do.
    assert note.read_bytes().decode().count("project_url") == 1
    assert states(merger.merge(project, vault)[0]) == {READ: "merged"}
    assert record(project)[READ]["owners"]["project_url"] == "read"


def test_a_merged_note_of_five_lines_gains_the_line_when_its_read_changes(places):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_text(note_text(project_url=False))
    put(project, READ, read_text())
    merger.merge(project, vault)
    # A record from before project_url names no owner for it; the line is added, and is the read's.
    entry = json.loads((project / "vault-merged.json").read_text())
    for field in ("owners", "written"):
        entry["docs"][READ][field].pop("project_url")
    (project / "vault-merged.json").write_text(json.dumps(entry))
    git(project, "commit", "-qam", "An older record")
    text = note.read_text().replace("> project_url:: None\n", "")
    note.write_text(text)
    assert states(merger.merge(project, vault)[0]) == {READ: "merged"} and note.read_text() == text
    put(project, READ, read_text(project_page="https://example.org/paper"))
    result = merger.merge(project, vault)[0][0]
    assert result["parts"] == ["core_components", "project_url"]
    assert "> code_url:: None\n> project_url:: https://example.org/paper\n%%" in note.read_text()


def test_a_project_url_master_set_in_the_note_stays_masters(places):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_text(note_text().replace("> project_url:: None", "> project_url:: https://example.org/masters"))
    put(project, READ, read_text(project_page="https://example.org/paper"))
    result = merger.merge(project, vault)[0][0]
    assert "project_url" in result["kept"] and "project_url" not in result["parts"]
    assert "> project_url:: https://example.org/masters\n" in note.read_text()
    assert record(project)[READ]["owners"]["project_url"] == "master"


def test_a_part_master_edited_stays_masters(places):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_text(note_text(review=False))
    put(project, READ, read_text(ai_score=9))
    merger.merge(project, vault)
    text = note.read_text().replace("ai_score:: 9", "ai_score:: 6").replace("rate:: 5", "rate:: 4")
    start, end = merger._regions(text)["core_components"]
    note.write_text(text[:start] + "- Master's line.\n" + text[end:])
    put(project, READ, read_text(ai_score=8, core_components="- Revised.", text=TEXT + "\nMore."))
    planned = merger.plan(project, vault)[0]
    assert (planned["parts"], planned["kept"]) == (["contents"], ["core_components", "ai_score"])
    result = merger.merge(project, vault)[0][0]
    assert (result["state"], result["parts"], result["kept"]) == ("changed", ["contents"], ["core_components", "ai_score"])
    text = note.read_text()
    assert body(text, "core_components") == "- Master's line.\n" and "ai_score:: 6" in text and "rate:: 4" in text
    assert body(text, "contents") == TEXT + "\nMore.\n"
    owners = record(project)[READ]["owners"]
    assert owners == {"core_components": "master", "contents": "read", "ai_score": "master", "code_url": "read",
                      "project_url": "read"}
    # Master sets the score back to the read's old value: it is still master's.
    note.write_text(text.replace("ai_score:: 6", "ai_score:: 8"))
    put(project, READ, read_text(ai_score=3, core_components="- Revised.", text=TEXT + "\nMore."))
    result = merger.merge(project, vault)[0][0]
    assert (result["parts"], result["kept"]) == ([], ["core_components", "ai_score"])
    assert "ai_score:: 8" in note.read_text()


def test_the_first_merge_takes_only_blank_parts(places):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    text = note_text().replace("code_url:: None", "code_url:: https://example.org/old")
    start, end = merger._regions(text)["core_components"]
    note.write_text(text[:start] + "- Existing component.\n" + text[end:])
    put(project, READ, read_text())
    result = merger.merge(project, vault)[0][0]
    assert (result["parts"], result["kept"]) == (["contents", "ai_score"], ["core_components", "code_url"])
    assert record(project)[READ]["owners"] == {"core_components": "master", "contents": "read",
                                               "ai_score": "read", "code_url": "master", "project_url": "read"}
    assert "- Existing component." in note.read_text() and "code_url:: https://example.org/old" in note.read_text()


def test_a_missing_note_is_made_by_the_plugin_or_the_paper_is_left(places, monkeypatch):
    project, vault = places
    put(project, READ, read_text())
    put(project, CHAPTER, "Body\n")
    calls = []

    def broken(citekey, papers):
        calls.append((citekey, papers))
        raise ValueError("Aokiji import: error: no item")

    monkeypatch.setattr(merger, "_import_note", broken)
    results, _ = merger.merge(project, vault)
    assert states(results) == {READ: "failed", CHAPTER: "new"} and "no item" in results[0]["why"]
    assert calls == [("Cite2026", vault / "02-papers")] and READ not in record(project)
    note = vault / "02-papers/[arXiv - 2026 - 01]Paper.md"
    monkeypatch.setattr(merger, "_import_note", lambda citekey, papers: note.write_text(note_text()))
    result = merger.merge(project, vault)[0][0]
    assert (result["state"], result["to"]) == ("new", "02-papers/[arXiv - 2026 - 01]Paper.md")
    assert body(note.read_text(), "contents") == TEXT + "\n"
    (vault / "02-papers/Duplicate.md").write_text(note_text())
    put(project, READ, read_text(ai_score=2))
    results, _ = merger.merge(project, vault)
    assert results[0]["state"] == "failed" and "Multiple notes for KEY" in results[0]["why"]


def test_a_read_off_its_check_or_a_broken_note_is_left(places):
    project, vault = places
    note = vault / "02-papers/Paper.md"
    note.write_text(note_text())
    put(project, READ, read_text(text=TEXT.replace("page=2", "page=9")))
    results, _ = merger.merge(project, vault)
    assert results[0]["state"] == "failed" and "Page 9 is outside this PDF" in results[0]["why"]
    assert note.read_text() == note_text()
    put(project, READ, read_text())
    note.write_text(note_text() + "%% end contents %%\n")
    results, _ = merger.merge(project, vault)
    assert results[0]["state"] == "failed" and "Unmatched end" in results[0]["why"]
    note.write_text(note_text().replace("> ai_score:: 0\n", ""))
    results, state = merger.merge(project, vault)
    assert "Expected one ai_score line" in results[0]["why"] and state == "unchanged"
    assert body(note.read_text(), "contents") == "\n"


def obsidian(tmp_path, monkeypatch, vaults, base_paths):
    # vaults: Obsidian's list, id -> folder; base_paths: id -> the folder Obsidian answers for it.
    config = tmp_path / "obsidian.json"
    config.write_text(json.dumps({"vaults": {vid: {"path": str(path), "ts": 1} for vid, path in vaults.items()}}))
    monkeypatch.setattr(merger.paths, "OBSIDIAN", config)
    calls = []

    def run(command, **_):
        assert command[0] == "obsidian" and command[2] == "eval"
        vid, code = command[1].removeprefix("vault="), command[3].removeprefix("code=")
        calls.append((vid, code))
        if code == "app.vault.adapter.basePath":
            answer = base_paths[vid]
        elif "runImport" in code:
            answer = "started"
        elif "?? 'lost'" in code:
            answer = "done"
        else:
            answer = "true"
        return subprocess.CompletedProcess(command, 0, f"=> {answer}\n", "")

    monkeypatch.setattr(merger.subprocess, "run", run)
    return calls


def test_the_import_targets_the_vault_of_the_papers_folder_by_its_id(tmp_path, monkeypatch):
    old, new = tmp_path / "old/00-brain", tmp_path / "new/00-brain"
    papers = new / "02-papers"
    papers.mkdir(parents=True)
    old.mkdir(parents=True)
    calls = obsidian(tmp_path, monkeypatch, {"oldid": old, "newid": new}, {"oldid": str(old), "newid": str(new)})
    merger._import_note("Cite2026", papers)
    assert {vid for vid, _ in calls} == {"newid"}
    assert any('runImport("Aokiji", "Cite2026", 1)' in code for _, code in calls)
    calls = obsidian(tmp_path, monkeypatch, {"oldid": old}, {"oldid": str(old)})
    with pytest.raises(ValueError, match="Obsidian knows no vault at"):
        merger._import_note("Cite2026", papers)
    assert calls == []
    calls = obsidian(tmp_path, monkeypatch, {"newid": new}, {"newid": str(old)})
    with pytest.raises(ValueError, match="nothing was imported"):
        merger._import_note("Cite2026", papers)
    assert not any("runImport" in code for _, code in calls)


def test_a_chapter_that_moved_takes_its_old_place_with_it(places):
    project, vault = places
    put(project, CHAPTER, "Body\n")
    merger.merge(project, vault)
    git(project, "mv", "openspec/math/geometry", "openspec/math/algebra")
    git(project, "commit", "-q", "-m", "Move Projection to algebra")
    old, new = vault / "05-math/geometry/Projection.md", vault / "05-math/algebra/Projection.md"
    planned = merger.plan(project, vault, ["math/algebra/Projection.md"])
    assert states(planned) == {"math/algebra/Projection.md": "new", CHAPTER: "gone"}
    assert "would be moved to the vault's .trash" in planned[1]["why"] and old.exists() and not new.exists()
    results, _ = merger.merge(project, vault, ["math/algebra/Projection.md"])
    assert states(results) == {"math/algebra/Projection.md": "new", CHAPTER: "gone"}
    assert new.read_text() == "Body\n" and not old.exists() and not old.parent.exists()
    assert (vault / ".trash/05-math/geometry/Projection.md").read_text() == "Body\n"
    assert set(record(project)) == {"math/algebra/Projection.md"}
    # Moved again, and master edited the chapter in the vault meanwhile: nothing moves.
    new.write_text("Body, master's\n")
    git(project, "mv", "openspec/math/algebra", "openspec/math/analysis")
    git(project, "commit", "-q", "-m", "Move Projection to analysis")
    results, _ = merger.merge(project, vault)
    assert states(results) == {"math/analysis/Projection.md": "edited", "math/algebra/Projection.md": "gone"}
    assert "05-math/algebra/Projection.md, which is master's" in results[0]["why"]
    assert "new place was not written, so this one stays" in results[1]["why"]
    assert new.read_text() == "Body, master's\n" and not (vault / "05-math/analysis").exists()
    assert set(record(project)) == {"math/algebra/Projection.md"}


def test_the_old_place_of_a_moved_chapter_stays_while_the_new_one_is_masters(places):
    project, vault = places
    put(project, CHAPTER, "Body\n")
    merger.merge(project, vault)
    own = vault / "05-math/algebra/Projection.md"
    own.parent.mkdir()
    own.write_text("Master's own chapter\n")
    git(project, "mv", "openspec/math/geometry", "openspec/math/algebra")
    git(project, "commit", "-q", "-m", "Move Projection to algebra")
    results, _ = merger.merge(project, vault)
    assert states(results) == {"math/algebra/Projection.md": "edited", CHAPTER: "gone"}
    assert "did not write" in results[0]["why"] and "so this one stays" in results[1]["why"]
    assert (vault / "05-math/geometry/Projection.md").read_text() == "Body\n" and not (vault / ".trash").exists()
    assert own.read_text() == "Master's own chapter\n" and set(record(project)) == {CHAPTER}
    # Master renames the file; the move goes through.
    own.rename(own.with_name("Projection of Mine.md"))
    results, _ = merger.merge(project, vault)
    assert states(results) == {"math/algebra/Projection.md": "new", CHAPTER: "gone"}
    assert own.with_name("Projection.md").read_text() == "Body\n" and not (vault / "05-math/geometry").exists()


def test_a_doc_removed_in_the_project_leaves_the_vault_by_the_trash(places):
    project, vault = places
    put(project, "learn/harmonics/goal.md", "# Harmonics\n")
    put(project, "learn/harmonics/01-sum.md", "# Sum\n")
    put(project, READ, read_text())
    (vault / "02-papers/Paper.md").write_text(note_text())
    merger.merge(project, vault)
    (vault / ".trash/04-learn/harmonics").mkdir(parents=True)
    (vault / ".trash/04-learn/harmonics/01-sum.md").write_text("An older one\n")
    drop(project, "learn/harmonics/01-sum.md")
    drop(project, READ)
    results, state = merger.merge(project, vault)
    assert states(results) == {"learn/harmonics/goal.md": "merged", "learn/harmonics/01-sum.md": "gone", READ: "gone"}
    assert not (vault / "04-learn/harmonics/01-sum.md").exists() and (vault / "04-learn/harmonics/goal.md").exists()
    assert sorted(path.read_text() for path in (vault / ".trash/04-learn/harmonics").iterdir()) == ["# Sum\n", "An older one\n"]
    assert body((vault / "02-papers/Paper.md").read_text(), "contents") == TEXT + "\n"
    assert set(record(project)) == {"learn/harmonics/goal.md"} and state == "committed"
    assert set(states(merger.merge(project, vault)[0]).values()) == {"merged"}


def test_only_the_named_docs_are_merged(places):
    project, vault = places
    put(project, CHAPTER, "Body\n")
    put(project, "learn/harmonics/goal.md", "# Harmonics\n")
    put(project, "learn/fourier/goal.md", "# Fourier\n")
    assert states(merger.merge(project, vault, ["openspec/learn/harmonics/", "math/geometry/Projection"])[0]) == {
        CHAPTER: "new", "learn/harmonics/goal.md": "new"}
    assert not (vault / "04-learn/fourier").exists()
    assert states(merger.plan(project, vault, ["learn"])) == {"learn/fourier/goal.md": "new", "learn/harmonics/goal.md": "merged"}
    with pytest.raises(ValueError, match="Nothing finished under papers/None2026"):
        merger.plan(project, vault, ["papers/None2026"])


def test_only_the_main_checkout_with_nothing_uncommitted_is_merged(places, tmp_path, capsys):
    project, vault = places
    put(project, CHAPTER, "Body\n")
    worktree = tmp_path / "math-projection"
    git(project, "worktree", "add", "-q", "-b", "math-projection", str(worktree))
    with pytest.raises(ValueError, match="is a worktree, not the project's main checkout"):
        merger.merge(worktree, vault)
    with pytest.raises(ValueError, match="is no project"):
        merger.plan(tmp_path, vault)
    with pytest.raises(ValueError, match="The vault is not there"):
        merger.plan(project, tmp_path / "none")
    (project / "openspec" / CHAPTER).write_text("Body, not committed\n")
    with pytest.raises(ValueError, match="uncommitted changes under openspec/"):
        merger.merge(project, vault)
    with pytest.raises(SystemExit) as exit:
        merger.main(["merge", "--project", str(project), "--vault", str(vault)])
    assert exit.value.code == 1 and "uncommitted changes" in capsys.readouterr().err
    assert not (vault / "05-math").exists() and not (project / "vault-merged.json").exists()


def test_a_link_out_of_the_vault_is_refused(places, tmp_path):
    project, vault = places
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    (vault / "05-math").mkdir()
    (vault / "05-math/geometry").symlink_to(outside)
    put(project, CHAPTER, "Body\n")
    put(project, "learn/harmonics/goal.md", "# Harmonics\n")
    results, _ = merger.merge(project, vault)
    assert states(results) == {CHAPTER: "failed", "learn/harmonics/goal.md": "new"}
    assert "Unsafe path" in results[0]["why"] and not list(outside.iterdir())


def test_cli_merges_and_says_what_it_did(places, monkeypatch, capsys):
    project, vault = places
    (vault / "02-papers/Paper.md").write_text(note_text())
    put(project, READ, read_text())
    put(project, CHAPTER, "Body\n")
    monkeypatch.chdir(project / "openspec")
    assert merger.main(["merge", "--vault", str(vault)]) == 0
    out = capsys.readouterr().out
    assert "Written (2):" in out and "The record: committed" in out
    assert "new      papers/Cite2026.md -> 02-papers/Paper.md: core_components, contents, ai_score" in out
    assert merger.main(["plan", "--vault", str(vault), "--json"]) == 0
    assert json.loads(capsys.readouterr().out) == {"docs": [
        {"doc": READ, "state": "merged", "to": "02-papers/Paper.md"},
        {"doc": CHAPTER, "state": "merged", "to": "05-math/geometry/Projection.md"}]}
