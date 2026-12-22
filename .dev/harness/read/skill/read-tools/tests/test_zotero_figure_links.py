import importlib
import sys
import tempfile
import unittest
from pathlib import Path


zfl = importlib.import_module("scripts.zotero_figure_links")


class ZoteroFigureLinksTests(unittest.TestCase):
    def test_parse_user_attachment_ref_from_open_pdf_link(self):
        text = "# Paper [](zotero://open-pdf/library/items/JMFAJN4C?page=1)"

        ref = zfl.parse_attachment_ref(text)

        self.assertEqual(ref.library_path, "library/items/JMFAJN4C")
        self.assertEqual(ref.attachment_key, "JMFAJN4C")
        self.assertEqual(ref.library_type, "user")

    def test_parse_group_attachment_ref_from_open_pdf_link(self):
        text = "# Paper [](zotero://open-pdf/groups/123/items/ABCDEFGH?page=1)"

        ref = zfl.parse_attachment_ref(text)

        self.assertEqual(ref.library_path, "groups/123/items/ABCDEFGH")
        self.assertEqual(ref.attachment_key, "ABCDEFGH")
        self.assertEqual(ref.library_type, "group")
        self.assertEqual(ref.library_id, "123")

    def test_extract_note_embeds_only_from_contents(self):
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp)
            image = vault / "attachments" / "papers" / "paper" / "architecture.png"
            image.parent.mkdir(parents=True)
            image.write_bytes(b"png")
            note = """![[attachments/papers/paper/outside.png]]
%% begin contents %%
![[attachments/papers/paper/architecture.png|700]]
%% end contents %%
"""

            embeds = zfl.extract_note_embeds(note, vault, contents_only=True)

        self.assertEqual(len(embeds), 1)
        self.assertEqual(embeds[0].name, "architecture")
        self.assertEqual(embeds[0].width, "700")

    def test_sort_index_clamps_large_x_component(self):
        self.assertEqual(
            zfl.sort_index(7, [244.519, 200.568, 383.504, 334.83]),
            "00007|200568|99999",
        )

    def test_replace_embeds_only_inside_contents(self):
        note = """![[outside.png]]
%% begin contents %%
![[inside.png|600]]
%% end contents %%
"""
        link = zfl.FigureLink(
            name="inside",
            source_image="inside.png",
            page=1,
            annotation_key="ABC",
            url="zotero://open-pdf/library/items/PDF?page=1",
            markdown="[Open source figure page in Zotero](zotero://open-pdf/library/items/PDF?page=1)",
            rect_pdf=[0, 0, 1, 1],
            replaced_embed="![[inside.png|600]]",
        )

        updated = zfl.replace_embeds_in_contents(note, [link])

        self.assertIn("![[outside.png]]", updated)
        self.assertNotIn("![[inside.png|600]]", updated)
        self.assertIn("zotero://open-pdf/library/items/PDF?page=1", updated)
        self.assertNotIn("annotation=ABC", updated)

    def test_make_link_prefers_page_link_even_with_annotation_key(self):
        target = zfl.ImageTarget(name="architecture", path=Path("architecture.png"))
        attachment = zfl.AttachmentRef(
            library_path="library/items/PDF",
            attachment_key="PDF",
            library_type="user",
            library_id="1",
        )
        match = zfl.PdfImageMatch(
            page=6,
            page_index=5,
            rect_mupdf=[0, 0, 1, 1],
            rect_pdf=[0, 0, 1, 1],
        )

        link = zfl.make_link(target, attachment, match, "ABC", fallback_page_links=True)

        self.assertEqual(link.url, "zotero://open-pdf/library/items/PDF?page=6")
        self.assertIn("figure page", link.markdown)
        self.assertNotIn("annotation=ABC", link.markdown)


if __name__ == "__main__":
    unittest.main()
