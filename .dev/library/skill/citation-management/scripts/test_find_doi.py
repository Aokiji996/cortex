#!/usr/bin/env python3
"""
Tests for find_doi.py — title/author → DOI resolver using CrossRef API.

10-paper benchmark suite with mocked API responses + optional integration tests.
"""

import json
import os
import sys
import unittest
from unittest.mock import patch, MagicMock

# Ensure the scripts directory is on the path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from find_doi import DOIFinder


# ---------------------------------------------------------------------------
# Mock CrossRef API response factory
# ---------------------------------------------------------------------------

def make_crossref_response(items, status_code=200):
    """Build a mock requests.Response for CrossRef /works endpoint."""
    response = MagicMock()
    response.status_code = status_code
    response.json.return_value = {
        "status": "ok",
        "message": {
            "items": items
        }
    }
    return response


def make_crossref_item(doi, title, authors=None, year=None, score=100.0,
                       item_type="journal-article", container_title=None,
                       citation_count=0):
    """Build a single CrossRef item dict."""
    item = {
        "DOI": doi,
        "title": [title] if isinstance(title, str) else title,
        "score": score,
        "type": item_type,
        "is-referenced-by-count": citation_count,
    }
    if authors:
        item["author"] = [{"family": a} for a in authors]
    if year:
        item["issued"] = {"date-parts": [[year]]}
    if container_title:
        item["container-title"] = [container_title]
    return item


# ---------------------------------------------------------------------------
# Test: Title normalization
# ---------------------------------------------------------------------------

class TestNormalizeTitle(unittest.TestCase):
    """Test the 6-step title normalization pipeline."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_unicode_nfkc(self):
        # NFKC normalizes compatibility characters (e.g., ﬁ -> fi)
        result = self.finder._normalize_title("Eﬃcient Learning")
        self.assertEqual(result, "efficient learning")

    def test_latex_stripping(self):
        result = self.finder._normalize_title(r"\textbf{Bold} and \emph{italic}")
        self.assertEqual(result, "bold and italic")

    def test_math_mode_stripping(self):
        result = self.finder._normalize_title(r"Complexity $O(n \log n)$ Algorithms")
        # Parentheses are punctuation, stripped to spaces: O(n) -> o n
        self.assertEqual(result, "complexity o n log n algorithms")

    def test_html_unescape(self):
        result = self.finder._normalize_title("Cats &amp; Dogs: A Study")
        self.assertIn("cats", result)
        self.assertIn("dogs", result)

    def test_lowercase(self):
        result = self.finder._normalize_title("Attention Is All You Need")
        self.assertEqual(result, "attention is all you need")

    def test_punctuation_stripping_keeps_hyphens(self):
        result = self.finder._normalize_title("Self-Supervised Learning: A Survey!")
        self.assertIn("self-supervised", result)
        self.assertNotIn("!", result)

    def test_whitespace_normalization(self):
        result = self.finder._normalize_title("  Too   many   spaces  ")
        self.assertEqual(result, "too many spaces")

    def test_full_pipeline(self):
        raw = r"  \textbf{Self-Supervised} Learning:  $O(n)$ &amp; Beyond!  "
        result = self.finder._normalize_title(raw)
        # Parentheses are punctuation, stripped to spaces: O(n) -> o n
        self.assertEqual(result, "self-supervised learning o n beyond")


# ---------------------------------------------------------------------------
# Test: Confidence scoring
# ---------------------------------------------------------------------------

class TestComputeConfidence(unittest.TestCase):
    """Test weighted confidence scoring with weight redistribution."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_all_three_signals(self):
        # title_sim=0.95, author match=1.0, year exact=1.0
        # confidence = 0.7*0.95 + 0.2*1.0 + 0.1*1.0 = 0.665 + 0.2 + 0.1 = 0.965
        conf = self.finder._compute_confidence(
            title_sim=0.95, author_match=1.0, year_match=1.0,
            has_author=True, has_year=True
        )
        self.assertAlmostEqual(conf, 0.965, places=3)

    def test_title_author_only(self):
        # confidence = 0.8*0.95 + 0.2*1.0 = 0.76 + 0.2 = 0.96
        conf = self.finder._compute_confidence(
            title_sim=0.95, author_match=1.0, year_match=0.0,
            has_author=True, has_year=False
        )
        self.assertAlmostEqual(conf, 0.96, places=3)

    def test_title_year_only(self):
        # confidence = 0.9*0.95 + 0.1*1.0 = 0.855 + 0.1 = 0.955
        conf = self.finder._compute_confidence(
            title_sim=0.95, author_match=0.0, year_match=1.0,
            has_author=False, has_year=True
        )
        self.assertAlmostEqual(conf, 0.955, places=3)

    def test_title_only(self):
        # confidence = title_sim directly
        conf = self.finder._compute_confidence(
            title_sim=0.95, author_match=0.0, year_match=0.0,
            has_author=False, has_year=False
        )
        self.assertAlmostEqual(conf, 0.95, places=3)

    def test_year_exact_match(self):
        conf = self.finder._compute_confidence(
            title_sim=1.0, author_match=0.0, year_match=1.0,
            has_author=False, has_year=True
        )
        # 0.9*1.0 + 0.1*1.0 = 1.0
        self.assertAlmostEqual(conf, 1.0, places=3)

    def test_year_off_by_one(self):
        # year_match=0.5 for off-by-one
        conf = self.finder._compute_confidence(
            title_sim=1.0, author_match=0.0, year_match=0.5,
            has_author=False, has_year=True
        )
        # 0.9*1.0 + 0.1*0.5 = 0.95
        self.assertAlmostEqual(conf, 0.95, places=3)


# ---------------------------------------------------------------------------
# Test: Disambiguation tiebreaker
# ---------------------------------------------------------------------------

class TestDisambiguate(unittest.TestCase):
    """Test tiebreaker logic for near-identical candidates."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_prefer_journal_over_preprint(self):
        candidates = [
            {"doi": "10.1234/preprint", "confidence": 0.95,
             "type": "posted-content", "issued_year": 2020, "citation_count": 50},
            {"doi": "10.1234/journal", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 50},
        ]
        best = self.finder._disambiguate(candidates)
        self.assertEqual(best["doi"], "10.1234/journal")

    def test_prefer_proceedings_over_preprint(self):
        candidates = [
            {"doi": "10.1234/preprint", "confidence": 0.95,
             "type": "posted-content", "issued_year": 2020, "citation_count": 10},
            {"doi": "10.1234/proceedings", "confidence": 0.95,
             "type": "proceedings-article", "issued_year": 2020, "citation_count": 10},
        ]
        best = self.finder._disambiguate(candidates)
        self.assertEqual(best["doi"], "10.1234/proceedings")

    def test_prefer_earliest_date(self):
        candidates = [
            {"doi": "10.1234/late", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2021, "citation_count": 10},
            {"doi": "10.1234/early", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2019, "citation_count": 10},
        ]
        best = self.finder._disambiguate(candidates)
        self.assertEqual(best["doi"], "10.1234/early")

    def test_prefer_highest_citations(self):
        candidates = [
            {"doi": "10.1234/low", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 5},
            {"doi": "10.1234/high", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 500},
        ]
        best = self.finder._disambiguate(candidates)
        self.assertEqual(best["doi"], "10.1234/high")

    def test_single_candidate(self):
        candidates = [
            {"doi": "10.1234/only", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 10},
        ]
        best = self.finder._disambiguate(candidates)
        self.assertEqual(best["doi"], "10.1234/only")


# ---------------------------------------------------------------------------
# 10-Paper Benchmark Tests (mocked)
# ---------------------------------------------------------------------------

class TestBenchmark(unittest.TestCase):
    """10-paper benchmark with mocked CrossRef API responses."""

    def setUp(self):
        self.finder = DOIFinder()

    def _mock_get(self, items, status_code=200):
        """Return a context manager that mocks session.get with given items."""
        response = make_crossref_response(items, status_code)
        return patch.object(self.finder.session, 'get', return_value=response)

    # 1. Exact title match (common paper)
    def test_01_exact_title_match(self):
        items = [
            make_crossref_item(
                doi="10.48550/arXiv.1706.03762",
                title="Attention Is All You Need",
                authors=["Vaswani", "Shazeer", "Parmar"],
                year=2017,
                score=150.0,
                item_type="proceedings-article",
                citation_count=90000,
            ),
        ]
        with self._mock_get(items):
            result = self.finder.find_doi("Attention Is All You Need")
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.48550/arXiv.1706.03762")

    # 2. Subtitle variant — main-title-only query
    def test_02_subtitle_variant(self):
        items = [
            make_crossref_item(
                doi="10.1007/978-3-030-58452-8_24",
                title="NeRF: Representing Scenes as Neural Radiance Fields for View Synthesis",
                authors=["Mildenhall", "Srinivasan", "Tancik"],
                year=2020,
                score=140.0,
                item_type="proceedings-article",
                citation_count=8000,
            ),
        ]
        # Query with only the main title (no subtitle) — subtitle handling
        # should split candidate on ":" and compare "NeRF" vs "NeRF".
        with self._mock_get(items):
            result = self.finder.find_doi(
                "NeRF", authors="Mildenhall", year=2020
            )
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1007/978-3-030-58452-8_24")

    # 3. ArXiv-only paper (may not have DOI in CrossRef)
    def test_03_arxiv_only_no_doi(self):
        # CrossRef returns no good match for an ArXiv preprint
        items = [
            make_crossref_item(
                doi="10.9999/unrelated",
                title="Completely Unrelated Paper Title About Something Else",
                authors=["Smith"],
                year=2023,
                score=10.0,
                item_type="journal-article",
                citation_count=5,
            ),
        ]
        with self._mock_get(items):
            result = self.finder.find_doi("Language Agent Tree Search Unifies Reasoning Acting and Planning in Language Models")
        # Should return None because title similarity is too low
        self.assertIsNone(result)

    # 4. LaTeX formatting in title
    def test_04_latex_formatting(self):
        items = [
            make_crossref_item(
                doi="10.1145/3292500.3330919",
                title="An O(n log n) Algorithm for Projections onto the Ordered Weighted L1 Norm Ball",
                authors=["Blondel"],
                year=2019,
                score=130.0,
                item_type="proceedings-article",
                citation_count=50,
            ),
        ]
        # Query with LaTeX math mode
        with self._mock_get(items):
            result = self.finder.find_doi(
                r"An $O(n \log n)$ Algorithm for Projections onto the Ordered Weighted $\ell_1$ Norm Ball"
            )
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1145/3292500.3330919")

    # 5. Author+year corroboration (common short title disambiguated by author)
    def test_05_author_year_corroboration(self):
        items = [
            make_crossref_item(
                doi="10.1038/nature14539",
                title="Deep Learning",
                authors=["LeCun", "Bengio", "Hinton"],
                year=2015,
                score=100.0,
                item_type="journal-article",
                container_title="Nature",
                citation_count=50000,
            ),
            make_crossref_item(
                doi="10.9999/other-deep-learning",
                title="Deep Learning for Computer Vision",
                authors=["Zhang"],
                year=2018,
                score=80.0,
                item_type="journal-article",
                citation_count=100,
            ),
        ]
        with self._mock_get(items):
            result = self.finder.find_doi(
                "Deep Learning", authors="LeCun", year=2015
            )
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1038/nature14539")

    # 6. Ambiguous title (short, generic — no exact match should return None)
    def test_06_ambiguous_title_no_exact(self):
        """Ambiguous short title with no exact match should return None."""
        items = [
            make_crossref_item(
                doi="10.9999/survey1",
                title="A Survey of Deep Learning Methods",
                authors=["Smith"],
                year=2020,
                score=50.0,
                item_type="journal-article",
                citation_count=10,
            ),
            make_crossref_item(
                doi="10.9999/survey2",
                title="A Comprehensive Survey of Neural Networks",
                authors=["Jones"],
                year=2021,
                score=45.0,
                item_type="journal-article",
                citation_count=5,
            ),
        ]
        with self._mock_get(items):
            result = self.finder.find_doi("A Survey")
        # Title similarity between "a survey" and "a survey of deep learning methods"
        # should be below the 0.92 title-only threshold
        self.assertIsNone(result)

    # 7. Fabricated title (should return None)
    def test_07_fabricated_title(self):
        # CrossRef returns no results for a fabricated title
        items = []
        with self._mock_get(items):
            result = self.finder.find_doi(
                "A Novel Framework for Synergistic Paradigms in Quantum Blockchain AI"
            )
        self.assertIsNone(result)

    # 8. Hyphenated terms
    def test_08_hyphenated_terms(self):
        items = [
            make_crossref_item(
                doi="10.1109/CVPR.2021.00456",
                title="Self-Supervised Visual Feature Learning with Deep Neural Networks: A Survey",
                authors=["Jing", "Tian"],
                year=2021,
                score=120.0,
                item_type="proceedings-article",
                citation_count=1200,
            ),
        ]
        with self._mock_get(items):
            result = self.finder.find_doi(
                "Self-Supervised Visual Feature Learning with Deep Neural Networks: A Survey"
            )
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1109/CVPR.2021.00456")

    # 9. Very long title (>200 chars)
    def test_09_very_long_title(self):
        long_title = (
            "A Comprehensive Benchmark and Analysis Framework for Evaluating "
            "the Robustness and Generalization Capabilities of Modern Deep "
            "Neural Network Architectures Across Multiple Domains Including "
            "Computer Vision Natural Language Processing and Reinforcement Learning"
        )
        items = [
            make_crossref_item(
                doi="10.1234/longtitle.2023",
                title=long_title,
                authors=["Chen", "Wang", "Liu"],
                year=2023,
                score=130.0,
                item_type="journal-article",
                citation_count=25,
            ),
        ]
        with self._mock_get(items):
            result = self.finder.find_doi(long_title)
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1234/longtitle.2023")

    # 10. Non-English characters (diacritics)
    def test_10_non_english_characters(self):
        items = [
            make_crossref_item(
                doi="10.1007/s10618-020-00721-x",
                title="Apprentissage profond pour la reconnaissance d'entit\u00e9s nomm\u00e9es",
                authors=["\u00c9tienne", "Ren\u00e9"],
                year=2020,
                score=110.0,
                item_type="journal-article",
                citation_count=30,
            ),
        ]
        with self._mock_get(items):
            result = self.finder.find_doi(
                "Apprentissage profond pour la reconnaissance d'\u00e9ntit\u00e9s nomm\u00e9es"
            )
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1007/s10618-020-00721-x")


# ---------------------------------------------------------------------------
# Test: CrossRef query cascade
# ---------------------------------------------------------------------------

class TestQueryCascade(unittest.TestCase):
    """Test that the cascade tries queries in priority order."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_cascade_tries_title_author_year_first(self):
        """When title+author+year provided, first query uses all three."""
        calls = []

        def mock_get(url, **kwargs):
            calls.append(kwargs.get("params", {}))
            return make_crossref_response([
                make_crossref_item(
                    doi="10.1234/found",
                    title="Test Paper",
                    authors=["Smith"],
                    year=2020,
                    score=100.0,
                )
            ])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            self.finder._find_doi_crossref("Test Paper", authors="Smith", year=2020)

        # First call should have query.bibliographic, query.author, and filter
        first_params = calls[0]
        self.assertIn("query.bibliographic", first_params)
        self.assertIn("query.author", first_params)
        self.assertIn("filter", first_params)

    def test_cascade_falls_through_on_empty(self):
        """When first query returns no results, cascade continues."""
        call_count = [0]

        def mock_get(url, **kwargs):
            call_count[0] += 1
            if call_count[0] <= 3:
                return make_crossref_response([])
            return make_crossref_response([
                make_crossref_item(
                    doi="10.1234/fallback",
                    title="Test Paper",
                    authors=["Smith"],
                    year=2020,
                    score=100.0,
                )
            ])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder._find_doi_crossref("Test Paper", authors="Smith", year=2020)

        # Should have tried 4 cascade levels
        self.assertEqual(call_count[0], 4)
        self.assertIsNotNone(result)


# ---------------------------------------------------------------------------
# Test: find_doi public method
# ---------------------------------------------------------------------------

class TestFindDoi(unittest.TestCase):
    """Test the public find_doi method end-to-end."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_returns_dict_on_success(self):
        items = [
            make_crossref_item(
                doi="10.1038/nature14539",
                title="Deep Learning",
                authors=["LeCun"],
                year=2015,
                score=100.0,
                item_type="journal-article",
                citation_count=50000,
            ),
        ]
        with patch.object(self.finder.session, 'get',
                          return_value=make_crossref_response(items)):
            result = self.finder.find_doi("Deep Learning", authors="LeCun", year=2015)
        self.assertIsNotNone(result)
        self.assertIn("doi", result)
        self.assertIn("confidence", result)
        self.assertIn("source", result)
        self.assertIn("matched_title", result)
        self.assertEqual(result["source"], "crossref")

    def test_returns_none_on_no_match(self):
        with patch.object(self.finder.session, 'get',
                          return_value=make_crossref_response([])):
            result = self.finder.find_doi("Nonexistent Paper Title That Matches Nothing")
        self.assertIsNone(result)

    def test_returns_none_on_low_confidence(self):
        items = [
            make_crossref_item(
                doi="10.9999/wrong",
                title="Completely Different Title About Something Else Entirely",
                authors=["Nobody"],
                year=2000,
                score=10.0,
            ),
        ]
        with patch.object(self.finder.session, 'get',
                          return_value=make_crossref_response(items)):
            result = self.finder.find_doi("Attention Is All You Need")
        self.assertIsNone(result)

    def test_handles_network_error(self):
        """Network errors should return None, not raise."""
        import requests
        with patch.object(self.finder.session, 'get',
                          side_effect=requests.exceptions.Timeout("timeout")):
            result = self.finder.find_doi("Some Paper")
        self.assertIsNone(result)

    def test_handles_bad_status_code(self):
        response = MagicMock()
        response.status_code = 500
        response.json.side_effect = ValueError("No JSON")
        with patch.object(self.finder.session, 'get', return_value=response):
            result = self.finder.find_doi("Some Paper")
        self.assertIsNone(result)

    def test_malformed_crossref_items_no_crash(self):
        """Malformed CrossRef items (issued=None, missing author family) should not raise."""
        # Build items with malformed data
        malformed_items = [
            {
                "DOI": "10.1234/malformed1",
                "title": ["Attention Is All You Need"],
                "author": [{"given": "John"}],  # missing "family" key
                "issued": None,                   # issued is None, not dict
                "type": "journal-article",
                "is-referenced-by-count": 10,
                "score": 100.0,
            },
            {
                "DOI": "10.1234/malformed2",
                "title": ["Attention Is All You Need"],
                "author": "not a list",           # author is wrong type
                "issued": {"date-parts": None},   # date-parts is None
                "type": "journal-article",
                "is-referenced-by-count": 5,
                "score": 90.0,
            },
        ]
        response = make_crossref_response(malformed_items)
        with patch.object(self.finder.session, 'get', return_value=response):
            # Must not raise — should return None or a result, never crash
            result = self.finder.find_doi(
                "Attention Is All You Need", authors="Vaswani", year=2017
            )
        # The important thing is no exception was raised.
        # Result may be None (malformed data doesn't score well).


# ---------------------------------------------------------------------------
# Test: CLI
# ---------------------------------------------------------------------------

class TestCLI(unittest.TestCase):
    """Test the command-line interface."""

    def test_single_title_text_output(self):
        """CLI with single title outputs DOI in text mode."""
        with patch('find_doi.DOIFinder') as MockFinder:
            instance = MockFinder.return_value
            instance.find_doi.return_value = {
                "doi": "10.48550/arXiv.1706.03762",
                "confidence": 0.98,
                "source": "crossref",
                "matched_title": "Attention Is All You Need",
            }
            from find_doi import main
            with patch('sys.argv', ['find_doi.py', 'Attention Is All You Need']):
                with patch('builtins.print') as mock_print:
                    try:
                        main()
                    except SystemExit:
                        pass
        # Find the stdout print call (not stderr status messages)
        stdout_calls = [
            c for c in mock_print.call_args_list
            if not (len(c.kwargs) > 0 and c.kwargs.get("file") is not None)
        ]
        self.assertTrue(len(stdout_calls) > 0, "Expected at least one stdout print")
        output = stdout_calls[0].args[0]
        self.assertIn("10.48550/arXiv.1706.03762", output)

    def test_json_format_flag(self):
        """CLI with --format json outputs JSON."""
        from find_doi import main
        with patch('find_doi.DOIFinder') as MockFinder:
            instance = MockFinder.return_value
            instance.find_doi.return_value = {
                "doi": "10.1234/test",
                "confidence": 0.95,
                "source": "crossref",
                "matched_title": "Test Paper",
            }
            with patch('sys.argv', ['find_doi.py', 'Test Paper', '--format', 'json']):
                with patch('builtins.print') as mock_print:
                    try:
                        main()
                    except SystemExit:
                        pass
        # Find the stdout print call (JSON output)
        stdout_calls = [
            c for c in mock_print.call_args_list
            if not (len(c.kwargs) > 0 and c.kwargs.get("file") is not None)
        ]
        self.assertTrue(len(stdout_calls) > 0, "Expected JSON output on stdout")
        output = stdout_calls[0].args[0]
        parsed = json.loads(output)
        self.assertIsInstance(parsed, list)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["doi"], "10.1234/test")
        self.assertEqual(parsed[0]["confidence"], 0.95)


# ---------------------------------------------------------------------------
# Test: Subtitle handling
# ---------------------------------------------------------------------------

class TestSubtitleHandling(unittest.TestCase):
    """Test subtitle split and max-similarity comparison."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_first_author_only(self):
        """_compute_author_match should only check the FIRST candidate author."""
        finder = DOIFinder()
        # "Hinton" is the 3rd author, not the first
        authors = [{"family": "LeCun"}, {"family": "Bengio"}, {"family": "Hinton"}]
        # Query for "Hinton" should NOT match because it's not the first author
        match = finder._compute_author_match("Hinton", authors)
        self.assertEqual(match, 0.0)
        # Query for "LeCun" (first author) should match
        match = finder._compute_author_match("LeCun", authors)
        self.assertEqual(match, 1.0)

    def test_no_candidate_authors_redistributes_weight(self):
        """When candidate has no authors, confidence should redistribute weight to title."""
        finder = DOIFinder()
        # has_author=True but candidate has empty authors — should behave like
        # has_author=False for confidence calculation
        items = [
            make_crossref_item(
                doi="10.1234/noauthors",
                title="Deep Learning",
                authors=None,  # no authors in metadata
                year=2015,
                score=100.0,
                item_type="journal-article",
                citation_count=50000,
            ),
        ]
        with patch.object(finder.session, 'get',
                          return_value=make_crossref_response(items)):
            result = finder.find_doi("Deep Learning", authors="LeCun", year=2015)
        # Should still match because weight is redistributed to title,
        # not penalized with 0.0 author score
        self.assertIsNotNone(result)

    def test_colon_subtitle_split(self):
        """Query with subtitle should match result without subtitle."""
        query = "NeRF: Representing Scenes as Neural Radiance Fields for View Synthesis"
        result_title = "NeRF Representing Scenes as Neural Radiance Fields for View Synthesis"
        query_norm = self.finder._normalize_title(query)
        result_norm = self.finder._normalize_title(result_title)
        # The similarity should be high even though one has colon-separated subtitle
        from difflib import SequenceMatcher
        sim = SequenceMatcher(None, query_norm, result_norm).ratio()
        self.assertGreater(sim, 0.90)

    def test_main_title_only_match(self):
        """Query with only main title should get high similarity via subtitle split."""
        sim = self.finder._compute_title_similarity(
            "NeRF",
            "NeRF: Representing Scenes as Neural Radiance Fields for View Synthesis",
        )
        # Subtitle handling splits candidate on ":" BEFORE normalization,
        # so "nerf" vs "nerf" (the main-title part) yields 1.0.
        self.assertGreaterEqual(sim, 0.95)


# ---------------------------------------------------------------------------
# Integration test (gated by environment variable)
# ---------------------------------------------------------------------------

@unittest.skipUnless(
    os.environ.get("FIND_DOI_INTEGRATION_TEST"),
    "Set FIND_DOI_INTEGRATION_TEST=1 to run integration tests against real CrossRef API"
)
class TestIntegration(unittest.TestCase):
    """Integration tests that hit the real CrossRef API."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_attention_paper(self):
        result = self.finder.find_doi(
            "Attention Is All You Need", authors="Vaswani", year=2017
        )
        self.assertIsNotNone(result)
        # The DOI for this paper (either NeurIPS or arXiv)
        self.assertIn("doi", result)

    def test_fabricated_returns_none(self):
        result = self.finder.find_doi(
            "A Novel Framework for Synergistic Paradigms in Quantum Blockchain AI"
        )
        self.assertIsNone(result)

    def test_deep_learning_nature(self):
        result = self.finder.find_doi(
            "Deep Learning", authors="LeCun", year=2015
        )
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1038/nature14539")


# ---------------------------------------------------------------------------
# Mock S2 API response factory
# ---------------------------------------------------------------------------

def make_s2_response(data, status_code=200):
    """Build a mock requests.Response for Semantic Scholar /paper/search/match.

    If data contains a "paperId" key (i.e. it's a single paper dict),
    automatically wrap it in {"data": [paper]} to match the real S2 API
    response structure. Pre-wrapped dicts and other shapes pass through as-is.
    """
    # Auto-wrap flat paper dicts in the real S2 response structure
    if isinstance(data, dict) and "paperId" in data:
        data = {"data": [data]}
    response = MagicMock()
    response.status_code = status_code
    response.json.return_value = data
    return response


def make_s2_match(paper_id, title, doi=None, arxiv_id=None, dblp_key=None,
                  authors=None, year=None, citation_count=0):
    """Build a single S2 match result."""
    external_ids = {}
    if doi:
        external_ids["DOI"] = doi
    if arxiv_id:
        external_ids["ArXiv"] = arxiv_id
    if dblp_key:
        external_ids["DBLP"] = dblp_key
    result = {
        "paperId": paper_id,
        "externalIds": external_ids,
        "title": title,
        "authors": [{"name": a} for a in (authors or [])],
        "year": year,
        "citationCount": citation_count,
    }
    return result


# ---------------------------------------------------------------------------
# Mock DBLP API response factory
# ---------------------------------------------------------------------------

def make_dblp_response(hits, status_code=200):
    """Build a mock requests.Response for DBLP search API."""
    response = MagicMock()
    response.status_code = status_code
    response.json.return_value = {
        "result": {
            "hits": {
                "hit": hits
            }
        }
    }
    return response


def make_dblp_hit(title, doi=None, ee=None, authors=None, year=None):
    """Build a single DBLP hit dict."""
    info = {"title": title}
    if doi:
        info["doi"] = doi
    if ee:
        info["ee"] = ee
    if authors:
        info["authors"] = {"author": [{"text": a} for a in authors]}
    if year:
        info["year"] = str(year)
    return {"info": info}


# ---------------------------------------------------------------------------
# Test: Semantic Scholar fallback
# ---------------------------------------------------------------------------

class TestSemanticScholarFallback(unittest.TestCase):
    """Test _query_semantic_scholar and S2 integration in find_doi cascade."""

    def setUp(self):
        self.finder = DOIFinder()

    def _mock_crossref_empty(self):
        """Return a patch that makes CrossRef return no results."""
        return patch.object(
            self.finder.session, 'get',
            return_value=make_crossref_response([])
        )

    # 1. S2 match with DOI in externalIds
    def test_s2_match_with_doi(self):
        """S2 returns a match with DOI in externalIds."""
        s2_data = make_s2_match(
            paper_id="abc123",
            title="Attention Is All You Need",
            doi="10.48550/arXiv.1706.03762",
            authors=["A. Vaswani"],
            year=2017,
            citation_count=90000,
        )
        s2_resp = make_s2_response(s2_data)

        # CrossRef returns nothing, S2 returns a match
        call_count = [0]
        def mock_get(url, **kwargs):
            call_count[0] += 1
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Attention Is All You Need")

        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.48550/arXiv.1706.03762")
        self.assertEqual(result["source"], "semantic_scholar")

    # 2. S2 match with ArXiv ID only (DOI constructed)
    def test_s2_match_arxiv_id_constructs_doi(self):
        """S2 returns ArXiv ID but no DOI — DOI constructed as 10.48550/arXiv.{id}."""
        s2_data = make_s2_match(
            paper_id="def456",
            title="Language Agent Tree Search",
            arxiv_id="2310.04406",
            authors=["A. Zhou"],
            year=2023,
            citation_count=100,
        )
        s2_resp = make_s2_response(s2_data)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Language Agent Tree Search")

        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.48550/arXiv.2310.04406")
        self.assertEqual(result["source"], "semantic_scholar")

    # 3. S2 no match (404)
    def test_s2_no_match_404(self):
        """S2 returns 404 — treated as no match."""
        s2_resp = make_s2_response({}, status_code=404)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi(
                "A Novel Framework for Synergistic Paradigms in Quantum Blockchain AI"
            )

        self.assertIsNone(result)

    # 4. Hyphen replacement in S2 query
    def test_s2_hyphen_replacement(self):
        """Hyphens in title are replaced with spaces before querying S2."""
        s2_data = make_s2_match(
            paper_id="ghi789",
            title="Self Supervised Visual Feature Learning",
            doi="10.1109/CVPR.2021.00456",
            authors=["L. Jing"],
            year=2021,
            citation_count=1200,
        )
        s2_resp = make_s2_response(s2_data)

        captured_params = {}
        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                captured_params['url'] = url
                captured_params['params'] = kwargs.get('params', {})
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi(
                "Self-Supervised Visual Feature Learning"
            )

        # Verify hyphens were replaced with spaces in the S2 query
        s2_query = captured_params.get('params', {}).get('query', '')
        self.assertNotIn('-', s2_query)
        self.assertIn('Self Supervised', s2_query)

    # 5. No API key warning on stderr
    def test_s2_no_api_key_warning(self):
        """When no S2 API key is set, a warning is printed to stderr."""
        import io
        # Ensure no env var and no explicit key
        with patch.dict(os.environ, {}, clear=True):
            stderr_capture = io.StringIO()
            with patch('sys.stderr', stderr_capture):
                finder = DOIFinder()  # Should warn on construction

            warning_text = stderr_capture.getvalue()
            self.assertIn("S2", warning_text.upper())
            self.assertIn("api key", warning_text.lower())

    # 6. Network error handling
    def test_s2_network_error(self):
        """Network errors from S2 are handled gracefully (return None)."""
        call_count = [0]
        def mock_get(url, **kwargs):
            call_count[0] += 1
            if "semanticscholar" in url:
                raise requests.exceptions.ConnectionError("S2 unreachable")
            return make_crossref_response([])

        import requests
        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Some Paper Title")

        self.assertIsNone(result)

    # 7. S2 result with no DOI and no ArXiv — returns URL fallback
    def test_s2_no_doi_no_arxiv(self):
        """S2 match with neither DOI nor ArXiv returns URL fallback."""
        s2_data = make_s2_match(
            paper_id="jkl012",
            title="Some Paper With No External IDs",
            authors=["Unknown"],
            year=2020,
            citation_count=5,
        )
        s2_resp = make_s2_response(s2_data)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Some Paper With No External IDs")

        self.assertIsNotNone(result)
        self.assertIsNone(result["doi"])
        self.assertEqual(result["url"], "https://www.semanticscholar.org/paper/jkl012")
        self.assertEqual(result["source"], "semantic_scholar")

    # 8. S2 fallback uses same confidence scoring
    def test_s2_low_confidence_returns_none(self):
        """S2 match with low title similarity should be rejected."""
        s2_data = make_s2_match(
            paper_id="mno345",
            title="Completely Different Paper Title About Something Else",
            doi="10.9999/wrong",
            authors=["Nobody"],
            year=2000,
            citation_count=1,
        )
        s2_resp = make_s2_response(s2_data)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Attention Is All You Need")

        self.assertIsNone(result)

    # 9. CrossRef match takes priority over S2
    def test_crossref_priority_over_s2(self):
        """When CrossRef finds a confident match, S2 is not called."""
        cr_items = [
            make_crossref_item(
                doi="10.48550/arXiv.1706.03762",
                title="Attention Is All You Need",
                authors=["Vaswani"],
                year=2017,
                score=150.0,
                item_type="proceedings-article",
                citation_count=90000,
            ),
        ]

        call_urls = []
        def mock_get(url, **kwargs):
            call_urls.append(url)
            if "semanticscholar" in url:
                self.fail("S2 should not be called when CrossRef succeeds")
            return make_crossref_response(cr_items)

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Attention Is All You Need")

        self.assertIsNotNone(result)
        self.assertEqual(result["source"], "crossref")

    # 10. S2 with author+year corroboration
    def test_s2_with_author_year(self):
        """S2 match with author and year signals for confidence scoring."""
        s2_data = make_s2_match(
            paper_id="pqr678",
            title="Deep Learning",
            doi="10.1038/nature14539",
            authors=["Y. LeCun", "Y. Bengio", "G. Hinton"],
            year=2015,
            citation_count=50000,
        )
        s2_resp = make_s2_response(s2_data)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi(
                "Deep Learning", authors="LeCun", year=2015
            )

        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1038/nature14539")
        self.assertEqual(result["source"], "semantic_scholar")


# ---------------------------------------------------------------------------
# Test: Cascade confidence-gated (HIGH fix)
# ---------------------------------------------------------------------------

class TestCascadeConfidenceGated(unittest.TestCase):
    """Cascade must continue past non-empty but low-confidence results."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_cascade_skips_low_confidence_narrows_to_broad(self):
        """Narrow query (title+author+year) returns garbage; title-only returns exact match.

        The cascade should NOT stop at the first non-empty response.
        It should score results at each level and continue if no candidate
        passes the confidence threshold.
        """
        garbage_items = [
            make_crossref_item(
                doi="10.9999/garbage",
                title="Completely Unrelated Paper About Cooking Recipes",
                authors=["Nobody"],
                year=2020,
                score=30.0,
                item_type="journal-article",
                citation_count=2,
            ),
        ]
        exact_items = [
            make_crossref_item(
                doi="10.1234/correct",
                title="Attention Is All You Need",
                authors=["Vaswani"],
                year=2017,
                score=150.0,
                item_type="proceedings-article",
                citation_count=90000,
            ),
        ]

        call_count = [0]
        def mock_get(url, **kwargs):
            call_count[0] += 1
            params = kwargs.get("params", {})
            # First 3 cascade levels (narrow queries) return garbage
            if "query.author" in params or "filter" in params:
                return make_crossref_response(garbage_items)
            # Title-only query (4th level) returns exact match
            return make_crossref_response(exact_items)

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi(
                "Attention Is All You Need", authors="Vaswani", year=2017
            )

        self.assertIsNotNone(result, "Should find the correct DOI via broader cascade level")
        self.assertEqual(result["doi"], "10.1234/correct")


# ---------------------------------------------------------------------------
# Test: Disambiguation true tie returns None (MEDIUM-1)
# ---------------------------------------------------------------------------

class TestDisambiguateTrueTie(unittest.TestCase):
    """True ties in disambiguation should return None (precision-first)."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_true_tie_returns_none(self):
        """Two candidates identical on all tiebreaker dimensions should yield None."""
        candidates = [
            {"doi": "10.1234/alpha", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 100,
             "matched_title": "Same Paper Alpha"},
            {"doi": "10.1234/beta", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 100,
             "matched_title": "Same Paper Beta"},
        ]
        result = self.finder._disambiguate(candidates)
        self.assertIsNone(result, "True tie should return None, not arbitrary first")

    def test_non_tie_still_resolves(self):
        """When tiebreakers differ, disambiguation should still pick a winner."""
        candidates = [
            {"doi": "10.1234/low", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 5,
             "matched_title": "Paper Low"},
            {"doi": "10.1234/high", "confidence": 0.95,
             "type": "journal-article", "issued_year": 2020, "citation_count": 500,
             "matched_title": "Paper High"},
        ]
        result = self.finder._disambiguate(candidates)
        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1234/high")


# ---------------------------------------------------------------------------
# Test: Stress tests (MEDIUM-3)
# ---------------------------------------------------------------------------

class TestStressEdgeCases(unittest.TestCase):
    """Stress-test edge cases for robustness."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_empty_crossref_title_arrays(self):
        """CrossRef item with empty title array should not crash."""
        items = [
            {
                "DOI": "10.1234/empty-title",
                "title": [],  # empty title array
                "author": [{"family": "Smith"}],
                "issued": {"date-parts": [[2020]]},
                "type": "journal-article",
                "is-referenced-by-count": 10,
                "score": 100.0,
            },
        ]
        response = make_crossref_response(items)
        with patch.object(self.finder.session, 'get', return_value=response):
            result = self.finder.find_doi("Some Paper Title")
        # Should not crash; result may be None (empty title can't match)

    def test_s2_external_ids_none(self):
        """S2 response with externalIds=None should not crash."""
        s2_paper = {
            "paperId": "abc123",
            "externalIds": None,  # explicitly None
            "title": "Some Paper",
            "authors": [{"name": "A. Smith"}],
            "year": 2020,
            "citationCount": 10,
        }
        s2_data = {"data": [s2_paper]}
        s2_resp = make_s2_response(s2_data)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Some Paper")
        # Should return URL fallback (no DOI available), not crash
        self.assertIsNotNone(result)
        self.assertIsNone(result["doi"])
        self.assertEqual(result["url"], "https://www.semanticscholar.org/paper/abc123")

    def test_math_only_title(self):
        """Math-only title like '$E=mc^2$' should normalize and not crash."""
        # Normalization should handle it gracefully
        normalized = self.finder._normalize_title("$E=mc^2$")
        # Should produce something (stripped of math symbols), not crash
        self.assertIsInstance(normalized, str)
        # The full pipeline: should not crash when used as query
        items = [
            make_crossref_item(
                doi="10.9999/unrelated",
                title="Completely Unrelated Paper",
                authors=["Smith"],
                year=2020,
                score=10.0,
            ),
        ]
        with patch.object(self.finder.session, 'get',
                          return_value=make_crossref_response(items)):
            result = self.finder.find_doi("$E=mc^2$")
        # Should not crash; result is likely None (no match)


# ---------------------------------------------------------------------------
# Regression test: S2 real response structure (data wrapped in {"data": [...]})
# ---------------------------------------------------------------------------

class TestS2RealResponseStructure(unittest.TestCase):
    """Regression: S2 /paper/search/match wraps results in {"data": [...]}."""

    def setUp(self):
        self.finder = DOIFinder()

    def test_s2_data_wrapper_doi_extraction(self):
        """S2 returns {"data": [{paper}]} — code must extract paper from data list."""
        paper = make_s2_match(
            paper_id="abc123",
            title="AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation",
            arxiv_id="2308.08155",
            authors=["Q. Wu", "G. Bansal", "J. Zhang"],
            year=2023,
            citation_count=500,
        )
        # Real S2 response wraps papers in {"data": [...]}
        s2_real_response = {"data": [paper]}
        s2_resp = make_s2_response(s2_real_response)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi(
                "AutoGen: Enabling Next-Gen LLM Applications via Multi-Agent Conversation"
            )

        self.assertIsNotNone(result, "Should extract DOI from S2 data wrapper")
        self.assertEqual(result["doi"], "10.48550/arXiv.2308.08155")
        self.assertEqual(result["source"], "semantic_scholar")

    def test_s2_data_wrapper_empty_list(self):
        """S2 returns {"data": []} — should return None gracefully."""
        s2_real_response = {"data": []}
        s2_resp = make_s2_response(s2_real_response)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi("Some Paper Title")

        self.assertIsNone(result)

    def test_s2_data_wrapper_with_direct_doi(self):
        """S2 returns paper with DOI directly in externalIds (not just ArXiv)."""
        paper = make_s2_match(
            paper_id="def456",
            title="Deep Learning",
            doi="10.1038/nature14539",
            authors=["Y. LeCun", "Y. Bengio", "G. Hinton"],
            year=2015,
            citation_count=50000,
        )
        s2_real_response = {"data": [paper]}
        s2_resp = make_s2_response(s2_real_response)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi(
                "Deep Learning", authors="LeCun", year=2015
            )

        self.assertIsNotNone(result)
        self.assertEqual(result["doi"], "10.1038/nature14539")
        self.assertEqual(result["source"], "semantic_scholar")


# ---------------------------------------------------------------------------
# Test: DBLP DOI fallback
# ---------------------------------------------------------------------------

class TestDblpDoiFallback(unittest.TestCase):
    """Test _lookup_dblp_doi and the DBLP fallback in the S2 extraction chain."""

    def setUp(self):
        self.finder = DOIFinder()

    # 1. DBLP response with DOI in result → returns DOI
    def test_dblp_returns_doi(self):
        """DBLP search result has a doi field — _lookup_dblp_doi returns it."""
        dblp_hits = [
            make_dblp_hit(
                title="MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework",
                doi="10.48550/arXiv.2308.00352",
                authors=["Sirui Hong"],
                year=2024,
            ),
        ]
        dblp_resp = make_dblp_response(dblp_hits)

        with patch.object(self.finder.session, 'get', return_value=dblp_resp):
            result = self.finder._lookup_dblp_doi("MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework")

        self.assertEqual(result, "10.48550/arXiv.2308.00352")

    # 2. DBLP response with no DOI but ArXiv URL in ee field → constructs DOI
    def test_dblp_arxiv_ee_constructs_doi(self):
        """DBLP hit has no doi but ee contains ArXiv URL — extract ArXiv ID and construct DOI."""
        dblp_hits = [
            make_dblp_hit(
                title="MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework",
                ee="https://arxiv.org/abs/2308.00352",
                authors=["Sirui Hong"],
                year=2024,
            ),
        ]
        dblp_resp = make_dblp_response(dblp_hits)

        with patch.object(self.finder.session, 'get', return_value=dblp_resp):
            result = self.finder._lookup_dblp_doi("MetaGPT")

        self.assertEqual(result, "10.48550/arXiv.2308.00352")

    # 3. DBLP response with no DOI and no ArXiv → returns None
    def test_dblp_no_doi_no_arxiv(self):
        """DBLP hit has neither doi nor ArXiv ee URL — returns None."""
        dblp_hits = [
            make_dblp_hit(
                title="Some Conference Paper Without ArXiv",
                ee="https://doi.org/10.1145/nope",  # not arxiv
                authors=["Unknown"],
                year=2023,
            ),
        ]
        dblp_resp = make_dblp_response(dblp_hits)

        with patch.object(self.finder.session, 'get', return_value=dblp_resp):
            result = self.finder._lookup_dblp_doi("Some Conference Paper Without ArXiv")

        self.assertIsNone(result)

    # 4. Full integration: S2 returns DBLP-only externalIds → DBLP fallback resolves DOI
    def test_s2_dblp_only_triggers_dblp_fallback(self):
        """S2 returns a match with only DBLP key and CorpusId — DBLP fallback kicks in."""
        s2_data = make_s2_match(
            paper_id="xyz789",
            title="MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework",
            dblp_key="conf/iclr/HongZCZCWZWYLZR24",
            authors=["S. Hong", "M. Zhuge", "J. Chen"],
            year=2024,
            citation_count=500,
        )
        s2_resp = make_s2_response(s2_data)

        dblp_hits = [
            make_dblp_hit(
                title="MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework",
                doi="10.48550/arXiv.2308.00352",
                authors=["Sirui Hong"],
                year=2024,
            ),
        ]
        dblp_resp = make_dblp_response(dblp_hits)

        def mock_get(url, **kwargs):
            if "semanticscholar" in url:
                return s2_resp
            if "dblp.org" in url:
                return dblp_resp
            return make_crossref_response([])

        with patch.object(self.finder.session, 'get', side_effect=mock_get):
            result = self.finder.find_doi(
                "MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework",
                authors="Hong", year=2024
            )

        self.assertIsNotNone(result, "DBLP fallback should resolve the DOI")
        self.assertEqual(result["doi"], "10.48550/arXiv.2308.00352")
        self.assertEqual(result["source"], "semantic_scholar")


if __name__ == '__main__':
    unittest.main()