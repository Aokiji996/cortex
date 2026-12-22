"""Tests for scripts/render-note-path-template.py."""

import contextlib
import importlib
import os
from unittest.mock import patch
import io
import json
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


render = importlib.import_module("scripts.render-note-path-template")

BASE_TABLE = {
    "undated": None,
    "fields": ["publicationTitle", "itemType"],
    "venues": [{"abbrev": "CVPR", "match": ["cvpr"]}],
}


def write_table(test, data):
    """Writes a venue table to a temporary file and returns its path."""
    tmp = tempfile.TemporaryDirectory()
    test.addCleanup(tmp.cleanup)
    path = Path(tmp.name) / "venues.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def table_with(test, **changes):
    """Loads BASE_TABLE with some top-level keys replaced."""
    return render.load_table(write_table(test, {**BASE_TABLE, **changes}))


class VenueTableTests(unittest.TestCase):
    def test_real_table_loads(self):
        table = render.load_table()
        abbrevs = [rule.abbrev for rule in table.rules]
        self.assertEqual(len(abbrevs), len(set(abbrevs)))
        self.assertEqual(table.fields[-1], "itemType")
        self.assertIn("proceedingsTitle", table.fields)
        self.assertEqual(table.rules[0].abbrev, "CVPRW")
        self.assertEqual(table.undated, "n.d.")

    def test_parses_alternatives_and_phrases(self):
        table = table_with(
            self,
            venues=[{"abbrev": "CVPRW", "match": ["cvprw", "cvpr + workshop*"]}],
        )
        self.assertEqual(
            table.rules, (render.Rule("CVPRW", (("cvprw",), ("cvpr", "workshop*"))),)
        )

    def test_rejects_phrase_that_is_not_normalized(self):
        for phrase in ("CVPR", "ieee/cvf", "two  spaces", " lead", "a*b", ""):
            with self.subTest(phrase=phrase), self.assertRaises(ValueError):
                table_with(self, venues=[{"abbrev": "X", "match": [phrase]}])

    def test_rejects_abbrev_unsafe_in_a_path_or_template(self):
        for abbrev in ("A/B", "X:Y", "{{x}}", "", " lead", "a[b]"):
            with self.subTest(abbrev=abbrev), self.assertRaises(ValueError):
                table_with(self, venues=[{"abbrev": abbrev, "match": ["x"]}])

    def test_rejects_duplicate_abbrev(self):
        with self.assertRaises(ValueError):
            table_with(
                self,
                venues=[
                    {"abbrev": "CVPR", "match": ["cvpr"]},
                    {"abbrev": "CVPR", "match": ["computer vision"]},
                ],
            )

    def test_rejects_fields_not_ending_in_item_type(self):
        for fields in (["publicationTitle"], [], ["itemType", "itemType"], ["bad field", "itemType"]):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                table_with(self, fields=fields)

    def test_undated_setting(self):
        # null keeps today's behaviour; a string must be as safe as an abbreviation.
        self.assertIsNone(table_with(self, undated=None).undated)
        self.assertEqual(table_with(self, undated="n.d.").undated, "n.d.")
        for bad in ("", "a/b", "{{x}}", 3):
            with self.subTest(undated=bad), self.assertRaises(ValueError):
                table_with(self, undated=bad)


REAL_VARIANTS = {
    "2024 IEEE/CVF conference on computer vision and pattern recognition (CVPR)": "CVPR",
    "2024 IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)": "CVPR",
    "2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)": "CVPR",
    "Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition": "CVPR",
    "Computer Vision and Pattern Recognition": "CVPR",
    "2024 IEEE/CVF Conference on Computer Vision and Pattern Recognition Workshops (CVPRW)": "CVPRW",
    "2021 Ieee/cvf Conference on Computer Vision and Pattern Recognition Workshops (cvprw)": "CVPRW",
    "Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR) Workshops": "CVPRW",
    "2023 IEEE/CVF International Conference on Computer Vision Workshops (ICCVW)": "ICCVW",
    "Computer Vision – ECCV 2026": "ECCV",
    "Computer vision – ECCV 2024": "ECCV",
    "19th European Conference on Computer Vision (ECCV 2026)": "ECCV",
    "European Conference on Computer Vision": "ECCV",
    "Computer Vision – ECCV 2024 Workshops": "ECCVW",
    "2021 IEEE/CVF International Conference on Computer Vision (ICCV)": "ICCV",
    "2011 International Conference on Computer Vision": "ICCV",
    "IEEE International Conference on Computer Vision": "ICCV",
    "Computer Vision – Accv 2024": "ACCV",
    "IEEE/CVF Winter Conference on Applications of Computer Vision (WACV)": "WACV",
    "Procedings of the British Machine Vision Conference 2016": "BMVC",
    "2026 International Conference on 3D Vision (3DV)": "3DV",
    "International Journal of Computer Vision": "IJCV",
    "IEEE Transactions on Pattern Analysis and Machine Intelligence": "TPAMI",
    "IEEE Transactions on Image Processing": "TIP",
    "Advances in Neural Information Processing Systems": "NeurIPS",
    "Advances in Neural Information Processing Systems 38": "NeurIPS",
    "Neural Information Processing Systems": "NeurIPS",
    "International Conference on Learning Representations (ICLR 2026)": "ICLR",
    "International Conference on Learning Representations": "ICLR",
    "Proceedings of the 40th International Conference on Machine Learning": "ICML",
    "Transactions on Machine Learning Research": "TMLR",
    "Proceedings of the AAAI Conference on Artificial Intelligence": "AAAI",
    "AAAI Conference on Artificial Intelligence": "AAAI",
    "International Joint Conference on Artificial Intelligence (IJCAI-24)": "IJCAI",
    "Proceedings of the 6th international joint conference on Autonomous agents and multiagent systems": "AAMAS",
    "Special Interest Group on Computer Graphics and Interactive Techniques Conference Conference Papers '24": "SIGGRAPH",
    "SIGGRAPH Conference Papers '25: Special Interest Group on Computer Graphics and Interactive Techniques Conference Conference Papers": "SIGGRAPH",
    "SIGGRAPH Asia 2022 Conference Papers": "SIGGRAPH Asia",
    "SA '22: SIGGRAPH Asia 2022": "SIGGRAPH Asia",
    "Proceedings of the 18th Annual ACM Siggraph/eurographics Symposium on Computer Animation": "SCA",
    "ACM Transactions on Graphics": "TOG",
    "ACM Trans. Graph.": "TOG",
    "IEEE Transactions on Visualization and Computer Graphics": "TVCG",
    "IEEE Robotics and Automation Letters": "RA-L",
    "IEEE Transactions on Robotics": "T-RO",
    "2025 IEEE International Conference on Robotics and Automation (ICRA)": "ICRA",
    "2017 IEEE International Conference on Robotics and Automation (icra)": "ICRA",
    "2012 IEEE/RSJ International Conference on Intelligent Robots and Systems": "IROS",
    "Conference on Robot Learning": "CoRL",
    "Robotics: Science and Systems XX": "RSS",
    "International Journal of Robotics Research": "IJRR",
    "IEEE Transactions on Geoscience and Remote Sensing": "TGRS",
    "IEEE Journal of Selected Topics in Applied Earth Observations and Remote Sensing": "JSTARS",
    "IEEE Signal Processing Letters": "SPL",
    "2024 24th International Conference on Control, Automation and Systems (ICCAS)": "ICCAS",
    "2024 Asia Pacific Signal and Information Processing Association Annual Summit and Conference (apsipa Asc)": "APSIPA ASC",
    "Proceedings of the 35th Annual ACM Symposium on User Interface Software and Technology": "UIST",
    "Expert Systems with Applications": "ESWA",
    "SIAM Journal on Imaging Sciences": "SIIMS",
    "Communications of the ACM": "CACM",
    "arXiv": "arXiv",
    "arXiv.org": "arXiv",
    "CVPR": "CVPR",
    "NeurIPS": "NeurIPS",
    "RA-L": "RA-L",
    "T-RO": "T-RO",
    "SIGGRAPH Asia": "SIGGRAPH Asia",
    "APSIPA ASC": "APSIPA ASC",
}


class AbbreviateTests(unittest.TestCase):
    def setUp(self):
        self.rules = render.load_table().rules

    def test_messy_real_variants(self):
        for raw, abbrev in REAL_VARIANTS.items():
            with self.subTest(raw=raw):
                self.assertEqual(render.abbreviate(raw, self.rules), abbrev)

    def test_abbreviations_read_verbatim(self):
        # A Venue line carries an abbreviation; it must not turn into another row's.
        for rule in self.rules:
            with self.subTest(abbrev=rule.abbrev):
                self.assertIn(render.abbreviate(rule.abbrev, self.rules), (rule.abbrev, None))

    def test_normalize(self):
        # Every run outside [a-z0-9] is one space, so trailing punctuation leaves two.
        self.assertEqual(
            render.normalize("2024 IEEE/CVF Conference (CVPR)"),
            " 2024 ieee cvf conference cvpr  ",
        )
        self.assertEqual(render.normalize("Computer Vision – ECCV"), " computer vision eccv ")

    def test_matches_whole_words_only(self):
        for raw in (
            "Journal of Photogrammetry",
            "Pattern Recognition",
            "Tips and Tricks",
            "International Conference on Pattern Recognition",
            "Progressive RSSI",
        ):
            with self.subTest(raw=raw):
                self.assertIsNone(render.abbreviate(raw, self.rules))

    def test_star_lets_the_last_word_continue(self):
        self.assertTrue(render.phrase_in("workshop*", " cvpr workshops "))
        self.assertTrue(render.phrase_in("workshop*", " cvpr workshop "))
        self.assertFalse(render.phrase_in("workshop*", " cvpr preworkshop "))
        self.assertFalse(render.phrase_in("workshop", " cvpr workshops "))

    def test_first_matching_rule_wins(self):
        table = table_with(
            self,
            venues=[
                {"abbrev": "FIRST", "match": ["vision"]},
                {"abbrev": "SECOND", "match": ["computer vision"]},
            ],
        )
        self.assertEqual(render.abbreviate("Computer Vision", table.rules), "FIRST")

    def test_unknown_venue_is_none(self):
        for raw in ("Nature", "Annual Review of Control, Robotics, and Autonomous Systems"):
            with self.subTest(raw=raw):
                self.assertIsNone(render.abbreviate(raw, self.rules))


NOTE = "outputPathTemplate"
IMAGE = "imageOutputPathTemplate"
CVPR_2024 = "2024 IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)"


def preprint(**fields):
    """An arXiv preprint as the plugin sees it, dated 2023-11."""
    return {"itemType": "preprint", "repository": "arXiv", "title": "T", "date": ("2023", "11"), **fields}


class RawVenueTests(unittest.TestCase):
    def setUp(self):
        self.table = render.load_table()

    def venue(self, item):
        return render.venue_text(item, self.table)

    def test_conference_paper_uses_proceedings_title(self):
        item = {
            "itemType": "conferencePaper",
            "proceedingsTitle": CVPR_2024,
            "conferenceName": "Somewhere Else",
            "publisher": "IEEE",
        }
        self.assertEqual(render.raw_venue(item, self.table), CVPR_2024)
        self.assertEqual(self.venue(item), "CVPR")

    def test_conference_name_when_no_proceedings_title(self):
        item = {
            "itemType": "conferencePaper",
            "conferenceName": "British Machine Vision Conference 2016",
            "publisher": "BMVA",
        }
        self.assertEqual(self.venue(item), "BMVC")

    def test_book_section_uses_book_title(self):
        item = {
            "itemType": "bookSection",
            "bookTitle": "Computer vision – ECCV 2024",
            "publisher": "Springer Nature Switzerland",
        }
        self.assertEqual(self.venue(item), "ECCV")

    def test_item_type_is_the_last_resort(self):
        self.assertEqual(self.venue({"itemType": "journalArticle", "title": "x"}), "journalArticle")

    def test_empty_field_is_skipped(self):
        # Nunjucks `or` is JavaScript `||`: "" falls through like a missing field.
        item = {"itemType": "preprint", "publicationTitle": "", "repository": "arXiv"}
        self.assertEqual(self.venue(item), "arXiv")

    def test_unknown_venue_passes_through_path_safe(self):
        item = {"itemType": "journalArticle", "publicationTitle": "A／B\\C:D/E"}
        self.assertEqual(self.venue(item), "A-B-C-D-E")


class VenueLineTests(unittest.TestCase):
    def setUp(self):
        self.table = render.load_table()

    def note(self, item, table=None):
        return render.mirror_render(item, table or self.table, NOTE)

    def test_venue_line(self):
        self.assertEqual(render.venue_line("Venue: CVPR 2024"), ("CVPR", "2024"))
        self.assertIsNone(render.venue_line(None))
        self.assertIsNone(render.venue_line(""))

    def test_line_present(self):
        self.assertEqual(
            self.note(preprint(extra="Venue: CVPR 2024")), "02-papers/[CVPR - 2024 - 11]T.md"
        )

    def test_line_absent(self):
        for extra in (None, "", "arXiv:2401.00001 [cs]"):
            with self.subTest(extra=extra):
                self.assertEqual(
                    self.note(preprint(extra=extra)), "02-papers/[arXiv - 2023 - 11]T.md"
                )

    def test_line_among_other_lines(self):
        for extra in (
            "arXiv:2401.00001 [cs]\nTLDR: a summary\nVenue: NeurIPS 2023",
            "Venue: NeurIPS 2023\narXiv:2401.00001 [cs]\nTLDR: a summary",
            "arXiv:2401.00001 [cs]\nVenue: NeurIPS 2023\nTLDR: a summary",
        ):
            with self.subTest(extra=extra):
                self.assertEqual(
                    self.note(preprint(extra=extra)), "02-papers/[NeurIPS - 2023 - 11]T.md"
                )

    def test_semantic_scholar_venue_lines_without_year_are_ignored(self):
        for extra in (
            "%% begin semantic_scholar_metadata %%\nVenue: Neural Information Processing Systems\n"
            "Publication Venue: Neural Information Processing Systems ; id=d9720b90\n"
            "%% end semantic_scholar_metadata %%",
            "Venue: \nTLDR: x",
        ):
            with self.subTest(extra=extra):
                self.assertIsNone(render.venue_line(extra))
                self.assertEqual(
                    self.note(preprint(extra=extra)), "02-papers/[arXiv - 2023 - 11]T.md"
                )

    def test_malformed_lines_do_not_match(self):
        for extra in (
            "Venue: CVPR",
            "Venue: CVPR 20245",
            "Venue: CVPR 2024 ",
            "venue: CVPR 2024",
            "Venue:CVPR 2024",
            "Venue: 2024",
            " Venue: CVPR 2024",
        ):
            with self.subTest(extra=extra):
                self.assertIsNone(render.venue_line(extra))

    def test_javascript_line_terminators(self):
        # String.match with flag m also breaks lines at \r, U+2028 and U+2029.
        for extra in (
            "TLDR: x\rVenue: CVPR 2024",
            "Venue: CVPR 2024\r\nTLDR: x",
            "TLDR: x\u2028Venue: CVPR 2024\u2029TLDR: y",
        ):
            with self.subTest(extra=extra):
                self.assertEqual(render.venue_line(extra), ("CVPR", "2024"))

    def test_raw_venue_in_line_goes_through_the_table(self):
        extra = "Venue: Robotics: Science and Systems 2023"
        self.assertEqual(render.venue_line(extra), ("Robotics: Science and Systems", "2023"))
        self.assertEqual(self.note(preprint(extra=extra)), "02-papers/[RSS - 2023 - 11]T.md")

    def test_unknown_venue_in_line_passes_through_path_safe(self):
        self.assertEqual(
            self.note(preprint(extra="Venue: Some Workshop/Track: X 2022")),
            "02-papers/[Some Workshop-Track- X - 2022 - 11]T.md",
        )

    def test_line_year_is_taken_as_is(self):
        item = preprint(extra="Venue: ICCV 2025", date=("2021", "03"))
        self.assertEqual(self.note(item), "02-papers/[ICCV - 2025 - 03]T.md")

    def test_line_without_date(self):
        # The year comes from the line, the month slot from `undated`.
        item = preprint(extra="Venue: CVPR 2024", date=None)
        self.assertEqual(self.note(item), "02-papers/[CVPR - 2024 - n.d.]T.md")
        plugin_text = table_with(self, undated=None, fields=list(self.table.fields))
        self.assertEqual(
            self.note(item, plugin_text), f"02-papers/[CVPR - 2024 - {render.DATE_ERROR}]T.md"
        )

    def test_line_outranks_every_field(self):
        item = {
            "itemType": "conferencePaper",
            "proceedingsTitle": CVPR_2024,
            "extra": "Venue: ECCV 2024",
            "title": "T",
            "date": ("2024", "06"),
        }
        self.assertEqual(self.note(item), "02-papers/[ECCV - 2024 - 06]T.md")

    def test_first_matching_line_wins(self):
        self.assertEqual(
            render.venue_line("Venue: ECCV 2022\nVenue: CVPR 2024"), ("ECCV", "2022")
        )

    def test_image_path_uses_the_line_venue(self):
        self.assertEqual(
            render.mirror_render(preprint(extra="Venue: CVPR 2024"), self.table, IMAGE),
            "attachments/papers/[CVPR]T",
        )


class MirrorRenderTests(unittest.TestCase):
    def setUp(self):
        self.table = render.load_table()
        self.item = {
            "itemType": "conferencePaper",
            "proceedingsTitle": CVPR_2024,
            "title": "A/B: title",
            "date": ("2024", "06"),
        }

    def test_note_path_shape(self):
        self.assertEqual(
            render.mirror_render(self.item, self.table, NOTE),
            "02-papers/[CVPR - 2024 - 06]A-B- title.md",
        )

    def test_missing_title_renders_empty(self):
        del self.item["title"]
        self.assertEqual(
            render.mirror_render(self.item, self.table, NOTE), "02-papers/[CVPR - 2024 - 06].md"
        )

    def test_missing_date_renders_the_plugin_error_text(self):
        # undated: null keeps what the plugin writes today.
        self.item["date"] = None
        error = render.DATE_ERROR
        table = table_with(self, undated=None, fields=list(self.table.fields))
        self.assertEqual(
            render.mirror_render(self.item, table, NOTE),
            f"02-papers/[CVPR - {error} - {error}]A-B- title.md",
        )

    def test_missing_date_renders_the_undated_text(self):
        # The table's default, "n.d.", fills both slots.
        self.item["date"] = None
        self.assertEqual(
            render.mirror_render(self.item, self.table, NOTE),
            "02-papers/[CVPR - n.d. - n.d.]A-B- title.md",
        )

    def test_image_path_has_no_date(self):
        self.assertEqual(
            render.mirror_render(self.item, self.table, IMAGE), "attachments/papers/[CVPR]A-B- title"
        )

    def test_legacy_render_reproduces_todays_names(self):
        self.assertEqual(
            render.legacy_render(self.item, NOTE),
            "02-papers/[conferencePaper - 2024 - 06]A-B- title.md",
        )
        self.assertEqual(
            render.legacy_render({**self.item, "publisher": "IEEE"}, IMAGE),
            "attachments/papers/[IEEE]A-B- title",
        )
        # The legacy templates read no Venue line.
        self.assertEqual(
            render.legacy_render(preprint(extra="Venue: CVPR 2024"), NOTE),
            "02-papers/[arXiv - 2023 - 11]T.md",
        )

    def test_unknown_template_key(self):
        with self.assertRaises(KeyError):
            render.mirror_render(self.item, self.table, "templatePath")


class PluginPathTests(unittest.TestCase):
    def test_sanitizes_like_the_plugin(self):
        # Fx: runs of * and ? become one space, runs of : " < > | become " - ", both trimmed.
        cases = {
            "02-papers/[V]Is it?.md": "02-papers/[V]Is it.md",
            "02-papers/[V]a*?b.md": "02-papers/[V]a b.md",
            "02-papers/[V]a | b.md": "02-papers/[V]a - b.md",
            # trim() removes whitespace only, so the closing quote leaves a dash.
            '02-papers/[V]say "hi".md': "02-papers/[V]say - hi -.md",
            "02-papers/[V]a<b>c.md": "02-papers/[V]a - b - c.md",
            "/02-papers/[V]x.md": "02-papers/[V]x.md",
            "02-papers/[V]a\u00a0?\u00a0b.md": "02-papers/[V]a b.md",
            "02-papers/[V]x\ufeff.md": "02-papers/[V]x.md",
        }
        for rendered, expected in cases.items():
            with self.subTest(rendered=rendered):
                self.assertEqual(render.plugin_path(rendered), expected)

    def test_extension_is_left_unsanitized(self):
        # node's path.parse takes the text after the last "." as the extension.
        self.assertEqual(
            render.plugin_path("attachments/papers/[X]Is it v2.0?"),
            "attachments/papers/[X]Is it v2.0?",
        )
        self.assertEqual(
            render.plugin_path("attachments/papers/[X]Is it ok?"), "attachments/papers/[X]Is it ok"
        )

    def test_normalize_path(self):
        cases = {
            "02-papers//[V]a.md": "02-papers/[V]a.md",
            "02-papers/[V]a\u00a0b\u202fc.md": "02-papers/[V]a b c.md",
            "02-papers/[V]e\u0301.md": "02-papers/[V]\u00e9.md",
        }
        for rendered, expected in cases.items():
            with self.subTest(rendered=rendered):
                self.assertEqual(render.plugin_path(rendered), expected)


# data.json as Obsidian wrote it before this change (the Aokiji format's templates are the
# legacy ones legacy_render() mirrors).
LEGACY_DATA_JSON = r"""{
  "database": "Zotero",
  "noteImportFolder": "02-papers",
  "pdfExportImageDPI": 120,
  "pdfExportImageFormat": "jpg",
  "pdfExportImageQuality": 90,
  "citeFormats": [
    {
      "name": "biblatex",
      "format": "biblatex",
      "command": "autocite"
    }
  ],
  "exportFormats": [
    {
      "name": "Aokiji",
      "outputPathTemplate": "02-papers/[{{ (publicationTitle or repository or publisher or itemType) | replace(\"/\", \"-\") | replace(\"／\", \"-\") | replace(\"\\\\\", \"-\") | replace(\":\", \"-\") }} - {{ date | format(\"YYYY\") }} - {{ date | format(\"MM\") }}]{{ title | replace(\"/\", \"-\") | replace(\"／\", \"-\") | replace(\"\\\\\", \"-\") | replace(\":\", \"-\") }}.md",
      "imageOutputPathTemplate": "attachments/papers/[{{ (publicationTitle or repository or publisher or itemType) | replace(\"/\", \"-\") | replace(\"／\", \"-\") | replace(\"\\\\\", \"-\") | replace(\":\", \"-\") }}]{{ title | replace(\"/\", \"-\") | replace(\"／\", \"-\") | replace(\"\\\\\", \"-\") | replace(\":\", \"-\") }}",
      "imageBaseNameTemplate": "image",
      "templatePath": "template/Zotero.md"
    }
  ],
  "citeSuggestTemplate": "[[{{citekey}}]]",
  "openNoteAfterImport": false,
  "whichNotesToOpenAfterImport": "first-imported-note"
}"""
LEGACY_TEMPLATES = {
    key: json.loads(LEGACY_DATA_JSON)["exportFormats"][0][key] for key in (NOTE, IMAGE)
}
HARNESS = Path(__file__).resolve().with_name("plugin_nunjucks_render.js")
def plugin_bundle():
    """Optional offline fixture: a standalone copy of the Zotero Integration bundle."""
    name = os.environ.get("READ_SPACE_TEST_PLUGIN_BUNDLE")
    return Path(name) if name else None


def nunjucks_render(test, templates, items):
    """Renders templates for items with the plugin's bundled Nunjucks."""
    bundle = plugin_bundle()
    if shutil.which("node") is None or bundle is None:
        test.skipTest("node or the Zotero Integration bundle is not available")
    payload = {
        "bundle": str(bundle),
        "templates": templates,
        "items": [{**item, "date": list(item["date"]) if item.get("date") else None} for item in items],
    }
    done = subprocess.run(
        ["node", str(HARNESS)],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        check=False,
    )
    test.assertEqual(done.returncode, 0, done.stderr)
    return json.loads(done.stdout)


def cross_check_items():
    """Items covering every table row, every Venue line case and the edge cases."""
    items = [
        {"itemType": "journalArticle", "publicationTitle": raw, "title": "T", "date": ("2024", "06")}
        for raw in REAL_VARIANTS
    ]
    items += [
        preprint(extra=extra)
        for extra in (
            None,
            "",
            "Venue: CVPR 2024",
            "arXiv:2401.00001 [cs]\nTLDR: a summary\nVenue: NeurIPS 2023",
            "Venue: NeurIPS 2023\nTLDR: a summary",
            "%% begin semantic_scholar_metadata %%\nVenue: Neural Information Processing Systems\n"
            "%% end semantic_scholar_metadata %%",
            "Venue: \nTLDR: x",
            "Venue: CVPR",
            "Venue: CVPR 20245",
            "Venue: CVPR 2024 ",
            "venue: CVPR 2024",
            "Venue:CVPR 2024",
            " Venue: CVPR 2024",
            "TLDR: x\rVenue: CVPR 2024",
            "Venue: CVPR 2024\r\nTLDR: x",
            "TLDR: x\u2028Venue: CVPR 2024\u2029TLDR: y",
            "Venue: Robotics: Science and Systems 2023",
            "Venue: Some Workshop/Track: X 2022",
            "Venue: ECCV 2022\nVenue: CVPR 2024",
        )
    ]
    items += [
        preprint(extra="Venue: CVPR 2024", date=None),
        preprint(date=None),
        preprint(date=("2021", "03"), extra="Venue: ICCV 2025"),
        {"itemType": "conferencePaper", "proceedingsTitle": CVPR_2024, "publisher": "IEEE",
         "title": "A/B: c\\d／e", "date": ("2024", "06")},
        {"itemType": "conferencePaper", "conferenceName": "British Machine Vision Conference 2016",
         "title": "T", "date": ("2016", "09")},
        {"itemType": "bookSection", "bookTitle": "Computer vision – ECCV 2024", "publisher": "Springer",
         "title": "T", "date": ("2024", "01")},
        {"itemType": "journalArticle", "publicationTitle": "", "title": "No venue", "date": None},
        {"itemType": "journalArticle", "publicationTitle": "Odd: Venue/Name", "date": ("2020", "01")},
        {"itemType": "webpage", "title": "Web page", "date": ("2020", "01")},
    ]
    return items


class TemplateTests(unittest.TestCase):
    def test_templates_are_one_line_under_their_dirs(self):
        templates = render.render_templates(render.load_table())
        self.assertEqual(set(templates), {NOTE, IMAGE})
        self.assertNotIn("\n", templates[NOTE] + templates[IMAGE])
        self.assertTrue(templates[NOTE].startswith("02-papers/["))
        self.assertTrue(templates[NOTE].endswith(".md"))
        self.assertTrue(templates[IMAGE].startswith("attachments/papers/["))
        self.assertIn(render.VENUE_LINE_JS, templates[NOTE])

    def test_templates_match_the_plugins_nunjucks(self):
        items = cross_check_items()
        for undated in (None, "n.d."):
            table = table_with(
                self,
                undated=undated,
                fields=list(render.load_table().fields),
                venues=json.loads(render.TABLE_PATH.read_text(encoding="utf-8"))["venues"],
            )
            rendered = nunjucks_render(self, render.render_templates(table), items)
            for key in (NOTE, IMAGE):
                for item, got in zip(items, rendered[key]):
                    with self.subTest(undated=undated, key=key, item=item):
                        self.assertEqual(got, render.mirror_render(item, table, key))

    def test_legacy_render_matches_the_legacy_templates(self):
        items = cross_check_items()
        rendered = nunjucks_render(self, LEGACY_TEMPLATES, items)
        for key in (NOTE, IMAGE):
            for item, got in zip(items, rendered[key]):
                with self.subTest(key=key, item=item):
                    self.assertEqual(got, render.legacy_render(item, key))


def obsidian_json(data):
    """Serializes like Obsidian's JSON.stringify(data, null, 2)."""
    return json.dumps(data, indent=2, ensure_ascii=False)


class PluginDataTests(unittest.TestCase):
    def setUp(self):
        self.templates = render.render_templates(render.load_table())

    def test_fixture_is_in_obsidians_form(self):
        self.assertEqual(obsidian_json(json.loads(LEGACY_DATA_JSON)), LEGACY_DATA_JSON)

    def test_update_changes_only_the_two_keys(self):
        new = render.update_plugin_data(LEGACY_DATA_JSON, self.templates)
        before, after = json.loads(LEGACY_DATA_JSON), json.loads(new)
        self.assertEqual(after["exportFormats"][0][NOTE], self.templates[NOTE])
        self.assertEqual(after["exportFormats"][0][IMAGE], self.templates[IMAGE])
        before["exportFormats"][0].update(self.templates)
        self.assertEqual(after, before)
        # Putting the old values back gives the original bytes.
        restored = new
        for key in (NOTE, IMAGE):
            restored = restored.replace(
                json.dumps(self.templates[key], ensure_ascii=False),
                json.dumps(LEGACY_TEMPLATES[key], ensure_ascii=False),
            )
        self.assertEqual(restored, LEGACY_DATA_JSON)

    def test_update_refuses_missing_or_duplicate_format(self):
        data = json.loads(LEGACY_DATA_JSON)
        missing = {**data, "exportFormats": [{**data["exportFormats"][0], "name": "Other"}]}
        twice = {**data, "exportFormats": data["exportFormats"] * 2}
        for broken in (missing, twice):
            with self.subTest(formats=len(broken["exportFormats"])), self.assertRaises(ValueError):
                render.update_plugin_data(obsidian_json(broken), self.templates)

    def test_update_refuses_file_obsidian_did_not_write(self):
        data = json.loads(LEGACY_DATA_JSON)
        for text in (json.dumps(data, indent=4, ensure_ascii=False), LEGACY_DATA_JSON + "\n"):
            with self.subTest(text=text[:20]), self.assertRaises(ValueError):
                render.update_plugin_data(text, self.templates)

    def test_write_atomic_keeps_backup_and_mode(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "data.json"
        path.write_text("old", encoding="utf-8")
        path.chmod(0o640)
        backup = render.write_atomic(path, "new ／")
        self.assertEqual(path.read_text(encoding="utf-8"), "new ／")
        self.assertEqual(backup.read_text(encoding="utf-8"), "old")
        self.assertEqual(backup.parent, path.parent)
        self.assertRegex(backup.name, r"^data\.json\.bak-\d{8}-\d{6}$")
        self.assertEqual(path.stat().st_mode & 0o777, 0o640 if os.name == "posix" else 0o666)
        self.assertEqual(sorted(p.name for p in path.parent.iterdir()), sorted([path.name, backup.name]))

    def test_write_never_overwrites_a_backup(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "data.json"
        path.write_text("first", encoding="utf-8")
        first = render.write_atomic(path, "second")
        second = render.write_atomic(path, "third")
        self.assertNotEqual(first, second)
        self.assertEqual(first.read_text(encoding="utf-8"), "first")
        self.assertEqual(second.read_text(encoding="utf-8"), "second")


def make_vault(test, text=LEGACY_DATA_JSON):
    """A temporary vault whose plugin data.json holds `text`."""
    tmp = tempfile.TemporaryDirectory()
    test.addCleanup(tmp.cleanup)
    data = Path(tmp.name) / render.PLUGIN_DATA
    data.parent.mkdir(parents=True)
    data.write_text(text, encoding="utf-8")
    return Path(tmp.name), data


def run_main(args):
    """Runs main() and returns (exit code, stdout, stderr)."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = render.main(args)
    return code, out.getvalue(), err.getvalue()


class CommandTests(unittest.TestCase):
    def test_dry_run_changes_nothing(self):
        vault, data = make_vault(self)
        code, out, _ = run_main(["--vault-root", str(vault)])
        self.assertEqual(code, 0)
        self.assertIn(render.render_templates(render.load_table())[NOTE], out)
        self.assertIn("+{% elif", out)
        self.assertEqual(data.read_text(encoding="utf-8"), LEGACY_DATA_JSON)
        self.assertEqual([p.name for p in data.parent.iterdir()], ["data.json"])

    def test_write_applies_and_prints_the_undo(self):
        vault, data = make_vault(self)
        code, out, _ = run_main(["--vault-root", str(vault), "--write"])
        self.assertEqual(code, 0)
        templates = render.render_templates(render.load_table())
        self.assertEqual(json.loads(data.read_text(encoding="utf-8"))["exportFormats"][0][NOTE], templates[NOTE])
        backups = [p for p in data.parent.iterdir() if p.name != "data.json"]
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(encoding="utf-8"), LEGACY_DATA_JSON)
        self.assertIn(f"cp {shlex.quote(str(backups[0]))} {shlex.quote(str(data))}", out)

    def test_write_is_a_no_op_when_current(self):
        vault, data = make_vault(self)
        run_main(["--vault-root", str(vault), "--write"])
        code, out, _ = run_main(["--vault-root", str(vault), "--write"])
        self.assertEqual(code, 0)
        self.assertIn("already current", out)
        self.assertEqual(len(list(data.parent.iterdir())), 2)

    def test_write_refuses_a_file_obsidian_did_not_write(self):
        vault, data = make_vault(self, LEGACY_DATA_JSON + "\n")
        code, _, err = run_main(["--vault-root", str(vault), "--write"])
        self.assertEqual(code, 1)
        self.assertIn("refusing", err)
        self.assertEqual(data.read_text(encoding="utf-8"), LEGACY_DATA_JSON + "\n")

    def test_write_and_preview_exclude_each_other(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            render.build_parser().parse_args(["--write", "--preview"])

    def test_template_diff_is_one_tag_per_line(self):
        diff = render.template_diff({NOTE: "a{{ x }}{% if y %}b"}, {NOTE: "a{{ x }}{% if z %}b"})
        self.assertIn("-{% if y %}b", diff)
        self.assertIn("+{% if z %}b", diff)
        self.assertIn(" {{ x }}", diff)

    def test_library_item_date(self):
        cases = {"2024-06-17": ("2024", "06"), "2024-06": ("2024", "06"), "2024": ("2024", "01")}
        for parsed, date in cases.items():
            with self.subTest(parsed=parsed):
                raw = {"key": "K", "data": {"key": "K", "date": "x"}, "meta": {"parsedDate": parsed}}
                self.assertEqual(render.library_item(raw)["date"], date)
        self.assertIsNone(render.library_item({"key": "K", "data": {"key": "K"}, "meta": {}})["date"])

    def test_fetch_library_reads_every_page_and_filters_attachments(self):
        records = lambda keys: [{"key": k, "data": {"itemType": "preprint"},
                                 "meta": {"parsedDate": "2024"}} for k in keys]
        pages = [(records(["A"]), {"Total-Results": "3"}),
                 (records(["B"]) + [{"key": "C", "data": {"itemType": "attachment"}}],
                  {"Total-Results": "3"})]
        with patch.object(render, "_get_json", side_effect=pages) as get:
            items = render.fetch_library("http://zot")
        self.assertEqual([item["key"] for item in items], ["A", "B"])
        self.assertEqual(items[0]["date"], ("2024", "01"))
        self.assertTrue(get.call_args.args[0].endswith("start=1"))

    def test_preview_rows_and_summary(self):
        table = render.load_table()
        long_venue = "Annual Review of Control, Robotics, and Autonomous Systems"
        items = [
            {"key": "K1", "itemType": "conferencePaper", "proceedingsTitle": CVPR_2024, "title": "Same", "date": ("2024", "06")},
            {"key": "K2", "itemType": "conferencePaper", "conferenceName": "CVPR 2024", "title": "Same", "date": ("2024", "06")},
            {**preprint(extra="Venue: NeurIPS 2023"), "key": "K3"},
            {**preprint(), "key": "K4"},
            {"key": "K5", "itemType": "journalArticle", "publicationTitle": long_venue, "title": "L", "date": None},
            {"key": "K6", "itemType": "journalArticle", "title": "x" * 300, "date": ("2020", "01")},
        ]
        rows = render.preview_rows(items, table)
        self.assertEqual([row.item_key for row in rows], ["K1", "K2", "K3", "K4", "K5", "K6"])
        self.assertEqual(rows[0].old, "02-papers/[conferencePaper - 2024 - 06]Same.md")
        self.assertEqual(rows[0].new, "02-papers/[CVPR - 2024 - 06]Same.md")
        self.assertEqual(rows[2].new, "02-papers/[NeurIPS - 2023 - 11]T.md")
        self.assertEqual((rows[2].abbrev, rows[2].source), ("NeurIPS", "Venue line"))
        self.assertEqual((rows[4].abbrev, rows[4].raw, rows[4].source), (None, long_venue, "publicationTitle"))
        self.assertEqual(rows[5].source, "itemType")
        summary = render.summarize(rows)
        for line in (
            "Papers: 6",
            "Abbreviated: 4 (66.7%)",
            "  CVPR: 2",
            "Named from a Venue line: 1",
            "Venue kept as is: 1 (16.7%); longer than 20 characters: 1",
            f"  {long_venue}: 1",
            "Named by item type: 1 (16.7%)",
            "  journalArticle: 1",
            "Without a date: 1",
            "Names over 255 bytes: old 1, new 1",
            # K3 and K4 share "[arXiv - 2023 - 11]T" until K3 takes its Venue line.
            "Paths shared by several papers: old 4 papers, new 2 papers",
            # K5 is undated: "n.d." replaces the error text, so only K4 and K6 stay.
            "Unchanged names: 2",
        ):
            with self.subTest(line=line):
                self.assertIn(line, summary.splitlines())


if __name__ == "__main__":
    unittest.main()
