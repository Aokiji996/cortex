#!/usr/bin/env python3
"""
Tests for doi_to_bibtex.py — DOI → BibTeX via doi.org content negotiation.

Offline: session.get returns a recorded Crossref reply.
"""

import io
import os
import sys
import unittest
from contextlib import redirect_stderr
from unittest.mock import patch, PropertyMock

import requests

# Ensure the scripts directory is on the path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from doi_to_bibtex import DOIConverter


# ---------------------------------------------------------------------------
# Recorded Crossref reply
# ---------------------------------------------------------------------------

# GET https://doi.org/10.1109/IROS.2006.282372 with Accept: application/x-bibtex,
# recorded 2026-09-23T20:36Z: 302 -> api.crossref.org/v1/works/.../transform,
# then 200 with "Content-Type: application/x-bibtex" and no charset. The body is
# UTF-8; its only non-ASCII bytes are the en dash (e2 80 93) in the page range.
SCARAMUZZA_2006_BIBTEX = (
    b' @inproceedings{Scaramuzza_2006, '
    b'title={A Toolbox for Easily Calibrating Omnidirectional Cameras}, '
    b'url={http://dx.doi.org/10.1109/IROS.2006.282372}, '
    b'DOI={10.1109/iros.2006.282372}, '
    b'booktitle={2006 IEEE/RSJ International Conference on Intelligent Robots and Systems}, '
    b'publisher={IEEE}, author={Scaramuzza, Davide and Martinelli, '
    b'Agostino and Siegwart, Roland}, year={2006}, month=Oct, '
    b'pages={5695\xe2\x80\x935701} }\n'
)


def make_bibtex_response(body):
    """Build a real requests.Response for Crossref's 200 reply (no charset declared)."""
    response = requests.Response()
    response.status_code = 200
    response.headers['Content-Type'] = 'application/x-bibtex'
    response._content = body
    # What HTTPAdapter.build_response sets: None, since the header names no charset
    response.encoding = requests.utils.get_encoding_from_headers(response.headers)
    return response


# ---------------------------------------------------------------------------
# Test: decoding of the charset-less reply
# ---------------------------------------------------------------------------

class TestResponseDecoding(unittest.TestCase):
    """The BibTeX must not depend on which charset requests would guess."""

    def setUp(self):
        self.converter = DOIConverter()

    def _convert(self, body, detector_guess):
        # requests guesses with chardet or charset_normalizer, whichever is
        # installed; pin the guess so the test means the same on every stack.
        with patch.object(self.converter.session, 'get',
                          return_value=make_bibtex_response(body)), \
             patch.object(requests.Response, 'apparent_encoding',
                          new_callable=PropertyMock, return_value=detector_guess):
            return self.converter.doi_to_bibtex('10.1109/IROS.2006.282372')

    def test_en_dash_survives_any_charset_guess(self):
        # Windows-1252 is chardet 4.0.0's guess for this body (confidence 0.73),
        # which printed pages={5695â€“5701}; charset_normalizer guesses utf-8.
        for guess in ('Windows-1252', 'ISO-8859-1', 'utf-8'):
            with self.subTest(detector_guess=guess):
                bibtex = self._convert(SCARAMUZZA_2006_BIBTEX, guess)
                self.assertIn('pages={5695–5701}', bibtex)

    def test_non_utf8_body_is_a_failed_conversion(self):
        # The same entry as a server sending Windows-1252 without a charset
        # would serve it: the en dash is the lone byte 0x96, invalid in UTF-8.
        body = SCARAMUZZA_2006_BIBTEX.replace(b'\xe2\x80\x93', b'\x96')
        with redirect_stderr(io.StringIO()) as stderr:
            bibtex = self._convert(body, 'Windows-1252')
        self.assertIsNone(bibtex)
        self.assertIn('UTF-8', stderr.getvalue())


if __name__ == '__main__':
    unittest.main()
