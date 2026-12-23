import json

import pytest

from scripts import check_read as check, math_index, write_read as writer


FACTS = check.PaperFacts("PDFKEY", 3)
TEXT = "### Problem\n**Motivation:**\nA problem.\n### Method\n```mermaid\nflowchart TD\nA --> B\n```\n[Fig](zotero://open-pdf/library/items/PDFKEY?page=2)"
OUTPUTS = {"text": TEXT, "core_components": "- Example.", "ai_score": 8.5,
           "code_url": "None", "project_page": "", "math_topics": []}
PAGE = "https://example.org/paper/"


def read_text(**changes):
    return writer.render_read(writer.Read("Cite2026", "KEY", "A Paper", FACTS, {**OUTPUTS, **changes}))


def test_checks_math_paths_fences_and_warnings(tmp_path):
    math = tmp_path / "05-math"
    chapter = math / "geometry/projective/Plane.md"
    chapter.parent.mkdir(parents=True)
    chapter.write_text("---\naliases: [Planes]\n---\n")
    index = math_index.load(math)
    outputs = dict(OUTPUTS, text=TEXT + "\n[[05-math/geometry/projective/Plane]] [[05-math/New Topic]]",
                   math_topics=[{"name": "New Topic", "scope": "One scope."}])
    report = check.check_read(outputs, FACTS, check.RULE, index)
    assert not report.errors
    assert any(p.rule == "label" for p in report.warnings)
    for target in ("05-math/Plane", "05-math/elsewhere/Plane", "07-math/Plane", "05-math/Unknown"):
        bad = check.check_read(dict(outputs, text=TEXT + f"\n[[{target}]]"), FACTS, check.RULE, index)
        assert "math" in {p.rule for p in bad.errors}
    bad = check.check_read(dict(outputs, text=TEXT.replace("page=2", "page=4") + "\n[[Planes]]"), FACTS, check.RULE, index)
    assert "link" in {p.rule for p in bad.errors}
    assert {"bare", "topics"} <= {p.rule for p in bad.warnings}


@pytest.mark.parametrize("changes, rule", [
    ({"text": "preface\n" + TEXT}, "sections"),
    ({"text": TEXT.replace("flowchart TD", "XY")}, "mermaid"),
    ({"text": TEXT + "\n%% end contents %%"}, "markers"),
    ({"text": TEXT.replace("PDFKEY", "OTHER")}, "link"),
    ({"text": "a" * 60001}, "size"),
    ({"core_components": "a paragraph"}, "core_components"),
    ({"ai_score": True}, "ai_score"), ({"ai_score": 2.22}, "ai_score"),
    ({"code_url": "http://example/%%"}, "code_url"), ({"math_topics": [None]}, "math_topics"),
    ({"project_page": "None"}, "project_page"), ({"project_page": "example.org/paper"}, "project_page"),
    ({"project_page": "see https://example.org"}, "project_page"), ({"project_page": "http://example/%%"}, "project_page"),
    ({"project_page": None}, "project_page"),
    # The code repository is the code link, never the project page.
    ({"project_page": "https://example.org/code/", "code_url": "https://example.org/code"}, "project_page"),
    # A repository, an arXiv page or a DOI's address is never the project page, whatever the code link.
    ({"project_page": "https://github.com/hbb1/2d-gaussian-splatting"}, "project_page"),
    ({"project_page": "https://arxiv.org/abs/2403.17888"}, "project_page"),
    ({"project_page": "https://www.arxiv.org/abs/2403.17888v2"}, "project_page"),
    ({"project_page": "https://doi.org/10.1145/3641519.3657428"}, "project_page"),
    ({"math_topics": [{"name": "X", "scope": "%% end contents %%"}]}, "math_topics"),
])
def test_invalid_outputs(tmp_path, changes, rule):
    report = check.check_read({**OUTPUTS, **changes}, FACTS, check.RULE, math_index.load(tmp_path))
    assert rule in {p.rule for p in report.errors}


WHY = "  - Why: the gap of Motivation that a ray has no one depth; the Method's intersection step needs one plane."
CHAIN = [
    "  - From: Surface Splatting (2001) → 3D Gaussian Splatting (2023) → this paper",
    "    - Found by the survey: Zwicker et al., 2001, SIGGRAPH, https://doi.org/10.1145/383259.383300. Disks blended on the screen.",
    "    - Named by the paper ([p. 2](zotero://open-pdf/library/items/PDFKEY?page=2)): Kerbl et al., 2023, ACM TOG. Gaussians fitted to photos.",
    "    - This paper: carries over the disk and the fitting; new here: the disk itself is fitted.",
]
UNOPENED = "    - Named by Zwicker et al. (2001), not opened: Westover, 1990, \"Footprint Evaluation for Volume Rendering\"."
NO_SOURCE = "  - From: no earlier source found; looked in the paper's related work and the two works it cites for the loss."
GAP = "- A gap."


def problem(innovations, motivation=(GAP,)):
    # Line 2 is Motivation's label and line 3 its first point; with one point, line 8 is the
    # label of Core innovations and line 9 the first innovation.
    return TEXT.replace("A problem.", "\n".join([
        *motivation, "", "**Baselines:**", "- Inspired by nothing here: this is no Motivation.", "",
        "**Core innovations:**", *innovations]))


def warned(tmp_path, text, rule="innovation"):
    report = check.check_read({**OUTPUTS, "text": text}, FACTS, check.RULE, math_index.load(tmp_path))
    assert not report.errors
    return [(p.line, p.message) for p in report.warnings if p.rule == rule]


@pytest.mark.parametrize("innovations", [
    ["- A disk.", WHY, *CHAIN],
    ["- A disk.", WHY, *CHAIN, "- A loss.", WHY, NO_SOURCE],
    # A step the reader could not open stands in the chain, named by the work that names it.
    ["- A disk.", WHY, CHAIN[0].replace("Surface", "Footprints (1990) → Surface"), UNOPENED, *CHAIN[1:]],
    # The survey found no earlier source: the line says so and names where it looked.
    ["- A disk.", WHY, NO_SOURCE],
    # An idea of two descents holds a chain for each.
    ["- A disk.", WHY, *CHAIN, *CHAIN],
    ["- A disk.", "", WHY, *CHAIN[:2], "      A step's second line.", *CHAIN[2:]],
])
def test_an_innovation_says_why_it_is_made_and_where_it_comes_from(tmp_path, innovations):
    assert warned(tmp_path, problem(innovations)) == []
    assert warned(tmp_path, problem(innovations), "inspiration") == []


@pytest.mark.parametrize("innovations, found", [
    (["- A disk.", *CHAIN], [(9, "`- Why:")]),
    (["- A disk.", "  - Why:", *CHAIN], [(9, "`- Why:")]),
    (["- A disk.", WHY], [(9, "`- From:")]),
    (["- A disk."], [(9, "`- Why:"), (9, "`- From:")]),
    # Each innovation holds its own lines: those of the first do not stand for the second.
    (["- A disk.", WHY, *CHAIN, "- A loss.", WHY], [(15, "`- From:")]),
    # A lead at the top level is no line of the innovation above it: it is taken for an innovation.
    (["- A disk.", "- Why: a gap.", NO_SOURCE], [(9, "`- Why:"), (9, "`- From:"), (10, "`- Why:")]),
    (["- A disk.", WHY, "  - From: surface splatting."], [(11, "→")]),
    (["- A disk.", WHY, CHAIN[0].replace("→", "->")], [(11, "→")]),
    (["- A disk.", WHY, "  - From: no earlier source found."], [(11, "where the survey looked")]),
    (["- A disk.", WHY, CHAIN[0], "    - Zwicker et al., 2001: disks.", *CHAIN[2:]], [(12, "who names it")]),
    (["- A disk.", WHY, *CHAIN[:3]], [(13, "new here:")]),
    (["- A disk.", WHY, *CHAIN[:3], "    - This paper: carries over the disk."], [(14, "new here:")]),
    (["- A disk.", WHY, CHAIN[0]], [(11, "new here:")]),
    (["A disk, in prose."], [(8, "no `- ` bullet")]),
])
def test_an_innovation_without_its_lines_is_warned_about(tmp_path, innovations, found):
    warnings = warned(tmp_path, problem(innovations))
    assert [line for line, _ in warnings] == [line for line, _ in found]
    for (_, message), (_, words) in zip(warnings, found):
        assert words in message


def test_an_inspiration_left_under_motivation_is_sent_to_the_innovations(tmp_path):
    # The form of earlier reads: the warning names where such a point goes now.
    old = [GAP, "- Inspired by surface splatting: a disk has one depth per ray.", "- Inspired by: another."]
    text = problem(["- A disk.", WHY, *CHAIN], old)
    assert [(line, "Core innovations" in message and "`- From:`" in message)
            for line, message in warned(tmp_path, text, "inspiration")] == [(4, True)]
    assert warned(tmp_path, text) == []
    # A read approved in that form warns and still passes: no error stops its merge.
    earlier = TEXT.replace("A problem.", "\n".join(old) + "\n\n**Core innovations:**\n- A disk.")
    assert len(warned(tmp_path, earlier, "inspiration")) == 1 and len(warned(tmp_path, earlier)) == 2
    # A read with no Core innovations misses the label, and nothing more is asked of it.
    assert warned(tmp_path, TEXT) == [] and warned(tmp_path, TEXT, "label")


def test_the_skeleton_of_the_rule_holds_an_innovation_with_its_lines(tmp_path):
    rule = check.RULE.read_text().splitlines()
    skeleton = "\n".join(check._fenced(rule, rule.index(check.HEADING) + 1))
    lines = ("  - Why: …\n  - From: … → … → this paper\n    - Found by the survey: …\n"
             "    - Named by the paper: …\n    - This paper: …; new here: …\n")
    assert "**Motivation:**\n- …\n\n**Baselines:**" in skeleton
    assert "**Core innovations:**\n- …\n" + lines + "\n### Method" in skeleton
    report = check.validate(skeleton, check.RULE.read_text(), FACTS, math_index.load(tmp_path), [])
    assert not {"innovation", "inspiration", "label"} & {p.rule for p in report.warnings}
    # A rule whose skeleton shows no such lines asks for none.
    older = check.RULE.read_text().replace(lines, "")
    assert older != check.RULE.read_text()
    report = check.validate(problem(["- A disk."], [GAP, "- Inspired by a work: an idea."]), older, FACTS,
                            math_index.load(tmp_path), [])
    assert not {"innovation", "inspiration"} & {p.rule for p in report.warnings}


def test_the_innovation_the_skill_shows_passes_the_check(tmp_path):
    # The filled example of paper-read's contents.md is written in the form the check asks for.
    lines = (check.RULE.parents[1] / "skill/paper-read/references/contents.md").read_text().splitlines()
    start = next(i for i, line in enumerate(lines) if line.strip() == "```markdown")
    stop = next(i for i in range(start + 1, len(lines)) if lines[i].strip() == "```")
    example = [line[8:].replace("<ATTKEY>", "PDFKEY") for line in lines[start + 1:stop]]
    assert example[0].startswith("- ") and any(line.startswith("    - Named by ") and "not opened:" in line for line in example)
    report = check.check_read({**OUTPUTS, "text": problem(example)}, FACTS, check.RULE, math_index.load(tmp_path))
    assert not report.errors and not {"innovation", "inspiration"} & {p.rule for p in report.warnings}


@pytest.mark.parametrize("topics", [[], [{"name": "New Topic", "scope": "Scope: a detail."}]])
@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_the_file_reads_back_what_was_rendered(tmp_path, topics, newline):
    # A fenced block of the Contents may hold the file's own headings.
    text = TEXT + "\n\n```markdown\n## Paper state\n\n- ai_score: 1\n# A title\n```"
    outputs = {**OUTPUTS, "text": text, "core_components": "- A.\n- B.", "math_topics": topics}
    assert not check.check_read(outputs, FACTS, check.RULE, math_index.load(tmp_path)).errors
    rendered = read_text(**outputs)
    read = writer.parse_read(rendered.replace("\n", newline))
    assert (read.citekey, read.item_key, read.title, read.facts) == ("Cite2026", "KEY", "A Paper", FACTS)
    assert read.outputs == {**outputs, "ai_score": "8.5", "project_url": "None"}
    assert rendered.splitlines()[read.contents_line - 1] == "### Problem"
    assert writer.render_read(read) == rendered


def test_the_file_as_the_rule_shows_it():
    text = ("---\ncitekey: Cite2026\nitem_key: KEY\nattachment_key: PDFKEY\npages: 3\n---\n# A Paper\n\n"
            "## Core components\n\n- Example.\n\n## Contents\n\n" + TEXT + "\n\n"
            "## Paper state\n\n%%\n> status:: no read\n> rate:: 0\n> interesting_rate:: 0\n"
            "> ai_score:: 8.5\n> code_url:: None\n> project_url:: None\n%%\n")
    assert read_text() == text
    assert writer.parse_read(text + "\n## Math topics\n\n- New Topic: One scope.\n").outputs["math_topics"] == [
        {"name": "New Topic", "scope": "One scope."}]


def test_the_project_page_stands_between_the_title_and_the_components(tmp_path):
    outputs = {**OUTPUTS, "project_page": PAGE, "code_url": "https://example.org/code"}
    assert not check.check_read(outputs, FACTS, check.RULE, math_index.load(tmp_path)).errors
    rendered = read_text(**outputs)
    assert f"---\n# A Paper\n\nProject page: {PAGE}\n\n## Core components\n\n- Example.\n" in rendered
    read = writer.parse_read(rendered)
    assert read.outputs["project_page"] == PAGE and read.outputs["core_components"] == "- Example."
    # The one value fills the line and the paper state's project_url.
    assert f"> code_url:: https://example.org/code\n> project_url:: {PAGE}\n%%" in rendered
    assert read.outputs["project_url"] == PAGE
    assert writer.render_read(read) == rendered
    assert rendered.splitlines()[read.contents_line - 1] == "### Problem"
    # A paper with no project page has no such line, and the read holds an empty value.
    assert "Project page" not in read_text() and writer.parse_read(read_text()).outputs["project_page"] == ""
    assert "> project_url:: None\n" in read_text() and writer.parse_read(read_text()).outputs["project_url"] == "None"
    # The line may stand right under the title.
    assert writer.parse_read(rendered.replace("# A Paper\n\n", "# A Paper\n")).outputs["project_page"] == PAGE


@pytest.mark.parametrize("change, words", [
    (lambda t: t.replace("# A Paper\n", f"# A Paper\n\nProject page: {PAGE}\nProject page: {PAGE}\n"), "line 10: a second `Project page:` line"),
    (lambda t: t.replace("# A Paper\n", f"Project page: {PAGE}\n# A Paper\n"), "line 7: the line `Project page: <link>` stands below the title"),
    (lambda t: t.replace("# A Paper\n", "# A Paper\n\nProject page:\n"), "line 9: expected exactly `Project page: <link>`"),
    (lambda t: t.replace("# A Paper\n", f"# A Paper\n\nproject page: {PAGE}\n"), "expected exactly `Project page: <link>`"),
    (lambda t: t.replace("# A Paper\n", f"# A Paper\n\nProject page:{PAGE}\n"), "expected exactly `Project page: <link>`"),
    (lambda t: t.replace("# A Paper\n", f"# A Paper\n\nProject page: {PAGE}\n\nMore on the page.\n"), "line 11: unexpected text before"),
    (lambda t: t.replace("# A Paper\n", f"# A Paper\n\n[Project page]({PAGE})\n"), "only the line `Project page: <link>` may stand there"),
    (lambda t: t.replace("item_key: KEY", f"item_key: KEY\nProject page: {PAGE}"), "holds exactly"),
])
def test_a_project_page_line_off_its_place_or_its_form_is_named(change, words):
    with pytest.raises(ValueError, match=words):
        writer.parse_read(change(read_text()))


@pytest.mark.parametrize("change, words", [
    (lambda t: t.removeprefix("---\n"), "starts with a frontmatter"),
    (lambda t: t.replace("pages: 3\n", ""), "missing pages"),
    (lambda t: t.replace("pages: 3", "pages: many"), "number of pages"),
    (lambda t: t.replace("item_key: KEY", "item_key: KEY\nzotero_item_key: KEY"), "holds exactly"),
    (lambda t: t.replace("# A Paper\n", ""), "the paper's title"),
    (lambda t: t.replace("# A Paper\n", "# A Paper\n\nA preface.\n"), "unexpected text before"),
    (lambda t: t.replace("## Paper state", "## State"), "expected the sections"),
    (lambda t: t.replace("## Contents", "## Contents\n\n## More"), "expected the sections"),
    (lambda t: t.replace("### Method", "# Method"), "a second `# ` heading"),
    (lambda t: t.replace("> code_url:: None\n", ""), "line 32: expected `> code_url:: <value>`"),
    # A read holds the six lines: the block of five, as notes made before project_url hold it, is refused.
    (lambda t: t.replace("> project_url:: None\n", ""), "line 33: expected `> project_url:: <value>`"),
    (lambda t: t.replace("> project_url:: None", "> project_url::None"), "line 33: expected `> project_url:: <value>`"),
    (lambda t: t.replace("> code_url:: None\n> project_url:: None", "> project_url:: None\n> code_url:: None"),
     "line 32: expected `> code_url:: <value>`"),
    (lambda t: t.replace("> ai_score:: 8.5", "- ai_score: 8.5"), "line 31: expected `> ai_score:: <value>`"),
    (lambda t: t.replace("> rate:: 0", "> rate::0"), "line 29: expected `> rate:: <value>`"),
    (lambda t: t.replace("> rate:: 0", "> rate::  0"), "line 29: expected `> rate:: <value>`"),
    (lambda t: t.replace("> rate:: 0", "> Rate:: 0"), "line 29: expected `> rate:: <value>`"),
    (lambda t: t.replace("> status:: no read\n", ""), "line 28: expected `> status:: <value>`"),
    (lambda t: t.replace("%%\n> status", "> status"), "line 27: expected `%%`"),
    (lambda t: t.replace("None\n%%\n", "None\n"), "line 34: `## Paper state` holds exactly the template's block"),
    (lambda t: t.replace("None\n%%\n", "None\n%%\nA word.\n"), "line 35: `## Paper state` holds exactly the template's block"),
    (lambda t: t.replace("%%\n> status", "%%\n\n> status"), "line 28: expected `> status:: <value>`"),
    (lambda t: t.replace("> interesting_rate:: 0\n> ai_score", "> ai_score:: 8.5\n> interesting_rate:: 0\n> ai"),
     "expected `> interesting_rate:: <value>`"),
    # A read of the old form holds its two lines exactly.
    (lambda t: t.replace(writer.state_block("8.5", "None"), "- ai_score: 8.5"), "line 27: `## Paper state` in the old form"),
    (lambda t: t.replace(writer.state_block("8.5", "None"), "- ai_score: 8.5\n- code_url:"), "in the old form holds exactly"),
    (lambda t: t + "\n## Math topics\n\nNew Topic\n", "one `- <Name>: <scope>` line"),
    (lambda t: t + "\n## Math topics\n", "left out"),
])
def test_a_file_off_its_format_is_named(change, words):
    with pytest.raises(ValueError, match=words):
        writer.parse_read(change(read_text()))


@pytest.fixture
def worktree(tmp_path):
    top = tmp_path / "read-Cite2026"
    (top / "openspec").mkdir(parents=True)
    return top


def test_new_writes_the_frame_once(worktree, monkeypatch, capsys):
    options = ["new", "--citekey", "Cite2026", "--key", "KEY", "--att-key", "PDFKEY", "--pages", "3",
               "--title", "A  Paper"]
    monkeypatch.chdir(worktree / "openspec")
    assert writer.main(options) == 0
    file = worktree / "openspec/papers/Cite2026.md"
    assert json.loads(capsys.readouterr().out) == {"state": "made", "file": str(file),
                                                   "item": "openspec/papers/Cite2026.md"}
    read = writer.parse_read(file.read_text())
    assert (read.title, read.facts) == ("A Paper", FACTS) and read.outputs["text"] == "### Problem\n\n### Method"
    # The frame's paper state is the template's block, with the template's values.
    assert file.read_text().endswith("## Paper state\n\n%%\n> status:: no read\n> rate:: 0\n"
                                     "> interesting_rate:: 0\n> ai_score:: 0\n> code_url:: None\n"
                                     "> project_url:: None\n%%\n")
    # The frame holds no project page, so its project_url is None: the reader writes both once
    # it has seen the page.
    assert "Project page" not in file.read_text() and read.outputs["project_page"] == ""
    assert read.outputs["project_url"] == "None"
    file.write_text(read_text())
    assert writer.main([*options, "--project", str(worktree)]) == 0
    assert json.loads(capsys.readouterr().out)["state"] == "there" and file.read_text() == read_text()
    monkeypatch.chdir(worktree.parent)
    with pytest.raises(SystemExit) as exit:
        writer.main(options)
    assert exit.value.code == 1 and "inside the worktree" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        writer.main([*options[:-1], " ", "--project", str(worktree)])
    assert "the paper's title" in capsys.readouterr().err
    # Nobody works in the main checkout, whose .git is a folder.
    file.unlink()
    (worktree / ".git").mkdir()
    with pytest.raises(SystemExit):
        writer.main([*options, "--project", str(worktree)])
    assert "is the project's main checkout" in capsys.readouterr().err and not file.exists()


def test_check_cli_takes_the_file_and_the_chapters_of_its_checkout(worktree, tmp_path, capsys):
    math = tmp_path / "05-math"
    file = worktree / "openspec/papers/Cite2026.md"
    file.parent.mkdir()
    # A chapter the worktree holds is linked by the place it takes in the vault.
    chapter = worktree / "openspec/math/geometry/Plane.md"
    chapter.parent.mkdir(parents=True)
    chapter.write_text("---\nscope: planes\n---\nBody\n")
    file.write_text(read_text(text=TEXT + "\n[[05-math/geometry/Plane]] [[05-math/New Topic]]",
                              math_topics=[{"name": "New Topic", "scope": "One scope."}]))
    assert check.main([str(file), "--math", str(math)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert not report["errors"] and report["warnings"]
    chapter.unlink()
    assert check.main([str(file), "--math", str(math)]) == 1
    error = json.loads(capsys.readouterr().out)["errors"][0]
    # The line is the file's: the link stands on the last line of the Contents.
    assert "05-math/geometry/Plane" in error["message"]
    assert file.read_text().splitlines()[error["line"] - 1].startswith("[[05-math/geometry/Plane]]")


def test_check_cli_names_a_wrong_format_and_a_wrong_name(worktree, tmp_path, capsys):
    file = worktree / "openspec/papers/Other2026.md"
    file.parent.mkdir()
    file.write_text(read_text())
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 1
    errors = json.loads(capsys.readouterr().out)["errors"]
    assert errors[0]["rule"] == "file" and "openspec/papers/<citekey>.md" in errors[0]["message"]
    file.write_text(read_text().replace("## Core components", "## Components"))
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 1
    errors = json.loads(capsys.readouterr().out)["errors"]
    assert len(errors) == 1 and "expected the sections" in errors[0]["message"]
    # A project page that is no link is named as a wrong code link is; a second line is the file's format.
    file = file.with_name("Cite2026.md")
    file.write_text(read_text(project_page="None"))
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 1
    assert json.loads(capsys.readouterr().out)["errors"] == [
        {"rule": "project_page", "line": None,
         "message": "Expected an HTTP(S) URL; the line is left out when the paper has no project page"}]
    file.write_text(read_text(project_page=PAGE).replace("## Core", f"Project page: {PAGE}\n\n## Core"))
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 1
    errors = json.loads(capsys.readouterr().out)["errors"]
    assert len(errors) == 1 and errors[0]["rule"] == "file" and "line 11: a second `Project page:` line" in errors[0]["message"]
    file.write_text(read_text(project_page=PAGE))
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 0
    capsys.readouterr()
    with pytest.raises(SystemExit) as exit:
        check.main([str(file.with_name("none.md"))])
    assert exit.value.code == 2


def test_the_read_the_rule_shows_is_a_read_the_script_takes():
    # The first fenced block of rules/paper-note.md is the example of a read's file.
    rule = check.RULE.read_text().splitlines()
    example = "\n".join(check._fenced(rule, rule.index("## The read: `openspec/papers/<citekey>.md`")))
    read = writer.parse_read(example)
    assert read.citekey == "huang2DGaussianSplatting2024" and read.facts == check.PaperFacts("PDFKEY12", 14)
    assert read.outputs["math_topics"][0]["name"] == "Surface Splatting"
    assert read.outputs["project_page"] == "https://surfsplatting.github.io/"
    assert writer.render_read(read) == example + "\n"


@pytest.mark.parametrize("page, url, words", [
    # A line with no project_url's link, a project_url with no line, and two links that differ.
    (PAGE, "None", f"The line `Project page: {PAGE}` and `> project_url:: None` disagree"),
    ("", PAGE, f"no line `Project page: <link>` and its paper state holds `> project_url:: {PAGE}`"),
    (PAGE, "https://example.org/other/", "and `> project_url:: https://example.org/other/` disagree"),
    (PAGE, PAGE.rstrip("/"), f"and `> project_url:: {PAGE.rstrip('/')}` disagree"),
])
def test_the_project_url_agrees_with_the_line(worktree, tmp_path, capsys, page, url, words):
    file = worktree / "openspec/papers/Cite2026.md"
    file.parent.mkdir()
    file.write_text(read_text(project_page=page).replace(f"> project_url:: {page or 'None'}\n", f"> project_url:: {url}\n"))
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 1
    errors = json.loads(capsys.readouterr().out)["errors"]
    assert [e["rule"] for e in errors] == ["project_url"] and words in errors[0]["message"]


@pytest.mark.parametrize("changes", [
    {"project_url": "example.org/paper"}, {"project_url": "http://example/%%"}, {"project_url": ""},
    {"project_url": "https://example.org/paper/", "project_page": ""},
])
def test_a_project_url_that_is_no_link_or_names_no_line_is_an_error(tmp_path, changes):
    report = check.check_read({**OUTPUTS, **changes}, FACTS, check.RULE, math_index.load(tmp_path))
    assert "project_url" in {p.rule for p in report.errors}


def test_the_rules_on_what_is_no_project_page_still_hold_with_the_block():
    # A repository named in both places is still no project page; the two agree, so the line alone is named.
    page = "https://github.com/hbb1/2d-gaussian-splatting"
    report = check.check_read({**OUTPUTS, "project_page": page, "project_url": page}, FACTS, check.RULE,
                              math_index.load(None))
    assert [p.rule for p in report.errors] == ["project_page"]


def test_a_project_page_on_a_site_of_its_own_is_taken():
    # A page GitHub serves for a project (github.io) is a project page; its repository is not.
    assert check.not_a_page("https://surfsplatting.github.io/") is None
    assert check.not_a_page("https://vgg-t.github.io") is None
    assert check.not_a_page("https://github.com/facebookresearch/vggt") == "a code repository"


def test_the_paper_state_is_the_block_of_the_template():
    # The block stands in the read as the template writes it in the note's region paper_state.
    template = (check.RULE.parents[1] / "skill/read-tools/template/Zotero.md").read_text()
    region = template.split('{% if not _retained.paper_state %}\n', 1)[1].split("{% endif %}", 1)[0]
    assert region == writer.state_block("0", "None") + "\n"
    read = writer.parse_read(read_text(code_url="https://example.org/code"))
    assert (read.outputs["ai_score"], read.outputs["code_url"]) == ("8.5", "https://example.org/code")
    assert read.master == {"status": ("no read", 28), "rate": ("0", 29), "interesting_rate": ("0", 30)}
    assert read.old_state == 0


def test_a_read_of_the_old_form_is_read_and_written_in_the_new():
    old = read_text().replace(writer.state_block("8.5", "None"), "- ai_score: 8.5\n- code_url: None")
    read = writer.parse_read(old)
    assert (read.outputs["ai_score"], read.outputs["code_url"], read.master, read.old_state) == ("8.5", "None", {}, 25)
    assert read.outputs["project_url"] == "None"
    assert writer.render_read(read) == read_text()
    # The old form holds no project_url: the project page's line alone says it.
    paged = read_text(project_page=PAGE).replace(writer.state_block("8.5", "None", PAGE), "- ai_score: 8.5\n- code_url: None")
    read = writer.parse_read(paged)
    assert read.outputs["project_url"] == PAGE and writer.render_read(read) == read_text(project_page=PAGE)


@pytest.mark.parametrize("name, value, line", [("status", "reading", 28), ("rate", "7", 29),
                                               ("interesting_rate", "3", 30), ("rate", "00", 29)])
def test_the_check_refuses_a_field_of_masters_set_by_the_read(worktree, tmp_path, capsys, name, value, line):
    file = worktree / "openspec/papers/Cite2026.md"
    file.parent.mkdir()
    file.write_text(read_text().replace(f"> {name}:: {writer.MASTER[name]}\n", f"> {name}:: {value}\n"))
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 1
    errors = json.loads(capsys.readouterr().out)["errors"]
    assert [(e["rule"], e["line"]) for e in errors] == [("paper_state", line)]
    assert f"`{name}` is master's, set in Obsidian" in errors[0]["message"]
    assert f"`> {name}:: {writer.MASTER[name]}`" in errors[0]["message"]


def test_the_check_warns_on_the_old_form_and_passes_it(worktree, tmp_path, capsys):
    file = worktree / "openspec/papers/Cite2026.md"
    file.parent.mkdir()
    file.write_text(read_text().replace(writer.state_block("8.5", "None"), "- ai_score: 8.5\n- code_url: None"))
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 0
    warnings = [w for w in json.loads(capsys.readouterr().out)["warnings"] if w["rule"] == "paper_state"]
    assert [w["line"] for w in warnings] == [25]
    assert "old two lines" in warnings[0]["message"] and "`> status:: no read`" in warnings[0]["message"]
    file.write_text(read_text())
    assert check.main([str(file), "--math", str(tmp_path / "05-math")]) == 0
    assert not [w for w in json.loads(capsys.readouterr().out)["warnings"] if w["rule"] == "paper_state"]
