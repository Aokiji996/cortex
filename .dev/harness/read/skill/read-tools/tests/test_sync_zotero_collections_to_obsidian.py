import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path


sync = importlib.import_module("scripts.sync-zotero-collections-to-obsidian")


class SyncZoteroCollectionsTests(unittest.TestCase):
    def test_collection_fetch_is_unbounded_by_default(self):
        args = sync.build_parser().parse_args([])

        self.assertIsNone(args.collection_limit)
        self.assertEqual(args.sample_limit, 5)

    def test_builds_tree_and_maps_collection_items_to_citekeys(self):
        collections = [
            {"data": {"key": "C1", "name": "CV", "parentCollection": False}},
            {"data": {"key": "C2", "name": "World Models", "parentCollection": "C1"}},
            {"data": {"key": "C3", "name": "Robotics", "parentCollection": False}},
        ]
        collection_items = {
            "C1": [{"data": {"key": "I1", "itemType": "journalArticle"}}],
            "C2": [
                {"data": {"key": "I2", "itemType": "preprint"}},
                {"data": {"key": "A1", "itemType": "attachment"}},
            ],
            "C3": [{"data": {"key": "MISSING", "itemType": "preprint"}}],
        }

        roots, nodes, warnings = sync.build_collection_nodes(
            collections,
            collection_items,
            {"I1": "rootCvPaper", "I2": "worldModelPaper"},
        )

        self.assertEqual(warnings, [])
        self.assertEqual([node.name for node in roots], ["CV", "Robotics"])
        self.assertEqual(nodes["C1"].item_keys, ["I1"])
        self.assertEqual(nodes["C1"].citekeys, ["rootCvPaper"])
        self.assertEqual(nodes["C2"].item_keys, ["I2"])
        self.assertEqual(nodes["C2"].citekeys, ["worldModelPaper"])
        self.assertEqual(nodes["C3"].item_keys, ["MISSING"])
        self.assertEqual(nodes["C3"].citekeys, [])
        self.assertEqual(nodes["C3"].unmapped_item_keys, ["MISSING"])
        self.assertEqual(nodes["C2"].slug, "WorldModels")

    def test_aliases_world_model_collection_to_existing_node_slug(self):
        roots, nodes, warnings = sync.build_collection_nodes(
            [{"data": {"key": "C1", "name": "world model", "parentCollection": False}}],
            {"C1": []},
            {},
        )

        self.assertEqual(warnings, [])
        self.assertEqual(roots[0].name, "World Models")
        self.assertEqual(nodes["C1"].slug, "WorldModels")
        self.assertEqual(sync.node_stem(nodes["C1"]), "paper_node-WorldModels")

    def test_title_match_recovers_duplicate_zotero_item_keys(self):
        records = [
            sync.NoteRecord(
                item_key="NOTEKEY",
                citekey="paperCitekey",
                title="Composing Driving Worlds through Disentangled Control",
            )
        ]

        roots, nodes, warnings = sync.build_collection_nodes(
            [{"data": {"key": "C1", "name": "autonomous driving world", "parentCollection": False}}],
            {
                "C1": [
                    {
                        "data": {
                            "key": "DUPKEY",
                            "itemType": "preprint",
                            "title": "Composing Driving Worlds through Disentangled Control",
                        }
                    }
                ]
            },
            {"NOTEKEY": "paperCitekey"},
            sync.build_unique_title_index(records),
        )

        self.assertEqual(warnings, [])
        self.assertEqual(roots[0].citekeys, ["paperCitekey"])
        self.assertEqual(nodes["C1"].title_matched_item_keys, ["DUPKEY"])
        self.assertEqual(nodes["C1"].unmapped_item_keys, [])
        self.assertEqual(nodes["C1"].title_matched_items[0]["matched_note_item_key"], "NOTEKEY")

    def test_unmapped_report_deduplicates_collection_memberships(self):
        collections = [
            {"data": {"key": "C1", "name": "CV", "parentCollection": False}},
            {"data": {"key": "C2", "name": "Robotics", "parentCollection": False}},
        ]
        missing = {"data": {"key": "MISSING", "itemType": "preprint", "title": "Missing Paper"}}
        _, nodes, _ = sync.build_collection_nodes(
            collections,
            {"C1": [missing], "C2": [missing]},
            {},
        )

        report = sync.aggregate_item_reports(nodes, "unmapped_items")

        self.assertEqual(len(report), 1)
        self.assertEqual(report[0]["item_key"], "MISSING")
        self.assertEqual([membership["name"] for membership in report[0]["collections"]], ["CV", "Robotics"])

    def test_reports_notes_without_collection_membership_and_duplicate_keys(self):
        nodes = {
            "C1": sync.CollectionNode(key="C1", name="CV", item_keys=["I1"], citekeys=["paperOne"]),
        }
        records = [
            sync.NoteRecord(item_key="I1", citekey="paperOne", title="Paper One", path="one.md"),
            sync.NoteRecord(item_key="I2", citekey="paperTwo", title="Paper Two", path="two-a.md"),
            sync.NoteRecord(item_key="I2", citekey="paperTwoCopy", title="Paper Two", path="two-b.md"),
        ]

        uncollected = sync.notes_without_collection_membership(records, nodes)
        duplicates = sync.duplicate_note_item_keys(records)

        self.assertEqual([note["path"] for note in uncollected], ["two-a.md", "two-b.md"])
        self.assertEqual(len(duplicates), 1)
        self.assertEqual(duplicates[0]["item_key"], "I2")

    def test_reports_stale_collection_node_files_without_deleting_them(self):
        with tempfile.TemporaryDirectory() as tmp:
            library = Path(tmp)
            (library / "paper_node-CV.md").write_text("current", encoding="utf-8")
            stale = library / "paper_node-Old.md"
            stale.write_text("preserve me", encoding="utf-8")
            nodes = {"C1": sync.CollectionNode(key="C1", name="CV", slug="CV")}

            report = sync.orphan_node_files(library, nodes)

            self.assertEqual(report, [str(stale)])
            self.assertEqual(stale.read_text(encoding="utf-8"), "preserve me")

    def test_renders_topics_tree_without_paper_library_wrapper(self):
        cv = sync.CollectionNode(key="C1", name="CV", slug="CV")
        world = sync.CollectionNode(key="C2", name="World Models", parent_key="C1", slug="WorldModels")
        robotics = sync.CollectionNode(key="C3", name="Robotics", slug="Robotics")
        cv.children.append(world)

        rendered = sync.render_topics_tree([cv, robotics])

        self.assertNotIn("paper library", rendered)
        self.assertIn("- [[paper_node-CV|CV]]", rendered)
        self.assertIn("  - [[paper_node-WorldModels|World Models]]", rendered)
        self.assertIn("- [[paper_node-Robotics|Robotics]]", rendered)

    def test_renders_topics_tree_without_filtered_infrastructure_collections(self):
        project = sync.CollectionNode(key="C0", name="00-project", slug="00project")
        project_child = sync.CollectionNode(key="C1", name="course_final", parent_key="C0", slug="coursefinal")
        waitlist = sync.CollectionNode(key="C2", name="00-waitlist", slug="00waitlist")
        cv = sync.CollectionNode(key="C3", name="CV", slug="CV")
        project.children.append(project_child)

        rendered = sync.render_topics_tree([project, waitlist, cv])

        self.assertNotIn("paper_node-00project", rendered)
        self.assertNotIn("paper_node-00waitlist", rendered)
        self.assertNotIn("paper_node-coursefinal", rendered)
        self.assertIn("- [[paper_node-CV|CV]]", rendered)

    def test_replaces_topics_and_generates_collection_dataview_block(self):
        existing = """## Topics
- [[]]

## Paper list

```dataviewjs
const TARGET_CITEKEYS = new Set(["old"]);
TARGET_CITEKEYS.add("manual");
dv.table(["paper name"], rows);
```
"""
        new_topics = """## Topics
- [[paper_node-CV|CV]]

## Paper list
"""

        updated = sync.make_note_text(
            existing,
            existing,
            new_topics,
            ["newA", "newB"],
            ["I1", "I2"],
            sync.DataviewContext(name="CV", zotero_collection_key="C1"),
        )

        self.assertIn(new_topics, updated)
        self.assertIn('"zoteroCollectionKey": "C1"', updated)
        self.assertIn('const TARGET_ZOTERO_ITEM_KEYS = new Set(["I1", "I2"]);', updated)
        self.assertIn('const TARGET_CITEKEYS = new Set(["newA", "newB"]);', updated)
        self.assertNotIn('TARGET_CITEKEYS.add("manual")', updated)
        self.assertIn("TARGET_ZOTERO_ITEM_KEYS.has(itemKey)", updated)
        self.assertIn("extractZoteroFirstPageUrl(content)", updated)
        self.assertIn("zotero://open-pdf/${m[1]}?page=1", updated)
        self.assertIn("dv.func.elink(zoteroUrl, paperName)", updated)
        self.assertNotIn("zotero://select/library/items/${encodeURIComponent(itemKey)}", updated)
        self.assertNotIn("const paperLink = dv.fileLink(p.file.path, false, paperName);", updated)
        self.assertNotIn('dv.table(["paper name"], rows);', updated)

    def test_node_membership_can_include_descendants(self):
        cv = sync.CollectionNode(key="C1", name="CV", item_keys=["I1"], citekeys=["cvPaper"])
        world = sync.CollectionNode(
            key="C2",
            name="World Models",
            parent_key="C1",
            item_keys=["I2"],
            citekeys=["worldPaper"],
        )
        cv.children.append(world)

        self.assertEqual(sync.node_membership(cv, include_descendants=False), (["cvPaper"], ["I1"]))
        self.assertEqual(
            sync.node_membership(cv, include_descendants=True),
            (["cvPaper", "worldPaper"], ["I1", "I2"]),
        )

    def test_build_note_index_reads_frontmatter(self):
        with tempfile.TemporaryDirectory() as tmp:
            notes = Path(tmp)
            (notes / "paper.md").write_text(
                """---
title: "Paper"
citekey: "paperCitekey"
zotero_item_key: "ABC123"
---
Body
""",
                encoding="utf-8",
            )

            self.assertEqual(sync.build_note_index(notes), {"ABC123": "paperCitekey"})

    def test_fetch_all_respects_max_results(self):
        calls = []

        def fake_get(path, api_key, params):
            calls.append(params)
            return [{"data": {"key": f"K{params['start'] + i}"}} for i in range(params["limit"])]

        original = sync.zotero_get
        try:
            sync.zotero_get = fake_get
            results = sync.fetch_all("/collections", "api-key", params={"limit": 100}, max_results=50)
        finally:
            sync.zotero_get = original

        self.assertEqual(len(results), 50)
        self.assertEqual(calls, [{"limit": 50, "start": 0}])

    def test_write_files_keeps_an_existing_files_mode(self):
        import stat

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "paper_node-A.md"
            sync.write_files({path: "one\n"})
            path.chmod(0o640)
            sync.write_files({path: "two\n"})
            self.assertEqual(path.read_text(), "two\n")
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o640 if os.name == "posix" else 0o666)


    def test_a_collection_page_lists_no_project_page_among_the_components(self):
        # The merge to the vault writes a paper's project page as the first line of the region.
        import json
        import shutil
        import subprocess

        if shutil.which("node") is None:
            self.skipTest("node is not available")
        body = sync.DATAVIEWJS_BODY
        start = body.index("const extractCoreComponents")
        function = body[start:body.index("\n};\n", start) + 4]
        show = "console.log(JSON.stringify(extractCoreComponents(process.argv[1])));"
        for page in ("Project page: https://example.org/paper\n\n", ""):
            note = f"## Core components\n%% begin core_components %%\n{page}- A.\n- B.\n%% end core_components %%\n"
            done = subprocess.run(["node", "-e", function + show, note], capture_output=True, text=True, check=True)
            self.assertEqual(json.loads(done.stdout), "A. ; B.")


if __name__ == "__main__":
    unittest.main()
