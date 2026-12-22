import os
from types import SimpleNamespace

import paper_search
import pytest
import s2_limiter

API = "https://api.semanticscholar.org/graph/v1/paper/search"


class Session:
    def __init__(self, status=200, headers=None):
        self.response = SimpleNamespace(status_code=status, headers=headers or {})
        self.calls = []

    def request(self, method, url, **kwargs):
        self.calls.append((s2_limiter.time.time(), method, url, kwargs))
        return self.response

    def get(self, url, **kwargs):
        return self.request("GET", url, **kwargs)


class Clock:
    now = 1000.0

    def time(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


@pytest.fixture
def state(tmp_path, monkeypatch):
    monkeypatch.setattr(s2_limiter, "time", Clock())
    monkeypatch.setenv(s2_limiter.STATE_ENV, str(tmp_path / "shared/s2.state"))
    return tmp_path / "shared/s2.state"


def limited(session):
    paper_search.share_the_limit(SimpleNamespace(semantic_searcher=SimpleNamespace(session=session)))
    return session


def test_each_request_takes_one_slot(state):
    session = limited(Session())
    assert session.get(API, timeout=30) is session.response
    session.request("GET", API, timeout=30)
    assert session.calls == [(1000.0, "GET", API, {"timeout": 30}), (1001.0, "GET", API, {"timeout": 30})]
    assert float(state.read_text()) == 1002.0


def test_another_host_takes_none_even_when_it_refuses(state):
    session = limited(Session(429))
    session.get("https://publisher.example/paper.pdf?source=api.semanticscholar.org")
    assert len(session.calls) == 1 and not state.exists()


@pytest.mark.parametrize(("header", "until"), [
    ("3", 1003.0), ("Thu, 01 Jan 1970 00:17:00 GMT", 1020.0),
    ("", 1001.0), ("no number", 1001.0), ("0.5", 1001.0), ("inf", 1001.0), ("nan", 1001.0),
])
def test_a_429_holds_everyone_back(state, header, until):
    limited(Session(429, {"Retry-After": header})).get(API)
    assert float(state.read_text()) == until
    s2_limiter.put_off(0.1)  # a later time that stands is not moved back
    assert float(state.read_text()) == until


def test_the_settings_file_is_read_as_the_hub_reads_it(tmp_path):
    file = tmp_path / "env"
    file.write_text(
        '# A=commented\n\n  export  A = "one two" \nB=\'x"\nC=first\nC=last=1\nD=\nno value\nE="\n', encoding="utf-8")
    assert paper_search.settings(file) == {"A": "one two", "B": "'x\"", "C": "last=1", "D": "", "E": '"'}
    assert paper_search.settings(tmp_path / "none") == {}


def test_only_the_servers_own_settings_reach_it(monkeypatch):
    before = {k: v for k, v in os.environ.items() if not k.startswith(paper_search.PREFIX)}
    monkeypatch.setattr(os, "environ", dict(before))
    paper_search.hand_over({"IEEE_API_KEY": "short", "PAPER_SEARCH_MCP_IEEE_API_KEY": "long", "CORE_API_KEY": "",
                            "QQBOT_CLIENT_SECRET": "no business of its"})
    assert {k: v for k, v in os.environ.items() if k not in before} == {"PAPER_SEARCH_MCP_IEEE_API_KEY": "long"}
