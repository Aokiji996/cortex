import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

import fitz


parse_pdf = importlib.import_module("scripts.parse_pdf")


class ParsePdfTests(unittest.TestCase):
    def make_pdf(self, path: Path) -> None:
        doc = fitz.open()
        page = doc.new_page()
        page.insert_text(
            (72, 72),
            "Test Paper\nABSTRACT\nThis paper tests a parser with enough text for extraction.\n1 INTRODUCTION\nMain text.\nhttps://github.com/example/repo",
        )
        second = doc.new_page()
        second.insert_text((72, 72), "2 METHOD\nSecond-page text.")
        doc.set_metadata({"title": "Test Paper", "author": "Ada; Grace"})
        doc.save(path)
        doc.close()

    def test_parse_produces_page_addressable_artifact(self):
        with tempfile.TemporaryDirectory() as tmp:
            pdf = Path(tmp) / "paper.pdf"
            self.make_pdf(pdf)
            data = parse_pdf.parse_pdf(pdf)

            self.assertEqual(data["schema_version"], 1)
            self.assertEqual(data["parser_used"], "pymupdf")
            self.assertEqual(data["pageCount"], 2)
            self.assertEqual(data["authors"], ["Ada", "Grace"])
            self.assertEqual(data["pages"][0]["page"], 1)
            self.assertIn("github.com/example/repo", data["githubLinks"][0])
            for page in data["pages"]:
                self.assertEqual(
                    data["full_text"][page["start_char"] : page["end_char"]],
                    page["text"],
                )

    def test_cache_requires_matching_parser_and_schema(self):
        with tempfile.TemporaryDirectory() as tmp:
            pdf = Path(tmp) / "paper.pdf"
            cache = Path(tmp) / "parsed_output.json"
            self.make_pdf(pdf)
            data = parse_pdf.parse_pdf(pdf)
            parse_pdf.atomic_write_json(cache, data)

            loaded = parse_pdf.load_valid_cache(cache, parse_pdf.sha256_file(pdf))
            self.assertIsNotNone(loaded)

            data["schema_version"] = 0
            parse_pdf.atomic_write_json(cache, data)
            self.assertIsNone(parse_pdf.load_valid_cache(cache, parse_pdf.sha256_file(pdf)))

    def test_bad_cache_shape_is_a_miss(self):
        with tempfile.TemporaryDirectory() as folder:
            cache = Path(folder) / "cache"
            for data in (b"[]", b'{"_cache_meta":null}', b"\xff"):
                cache.write_bytes(data)
                self.assertIsNone(parse_pdf.load_valid_cache(cache, "sha256:0"))

    def test_a_rewritten_cache_keeps_its_mode(self):
        import stat

        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "parsed_output.json"
            parse_pdf.atomic_write_json(cache, {"a": 1})
            cache.chmod(0o640)
            parse_pdf.atomic_write_json(cache, {"a": 2})
            self.assertEqual(stat.S_IMODE(cache.stat().st_mode), 0o640 if os.name == "posix" else 0o666)


if __name__ == "__main__":
    unittest.main()
