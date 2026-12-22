import socket

import pytest

from scripts import paths


@pytest.fixture(autouse=True)
def no_settings_of_this_machine(tmp_path_factory, monkeypatch):
    # No test reads a value of the workspace's .settings: each starts with empty settings files
    # of its own, a limiter state of its own and no list of Obsidian's vaults. A test that needs
    # a key writes it there.
    home = tmp_path_factory.mktemp("settings")
    (home / "env").write_text("")
    monkeypatch.setattr(paths, "SETTINGS", home / "env")
    monkeypatch.setattr(paths, "GMAIL", home / "gmail.json")
    monkeypatch.setattr(paths, "OBSIDIAN", home / "obsidian.json")
    monkeypatch.setenv("SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH", str(home / "s2.state"))
    # Nor does a test reach the Zotero app of this machine or the key it gave: the app's address
    # is a port where nothing listens, and the key's file is one of the test's own, not there.
    # A test that needs Zotero starts the stand-in of tests/local_zotero.py.
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    monkeypatch.setattr(paths, "ZOTERO_APP", f"http://127.0.0.1:{port}/api")
    monkeypatch.setattr(paths, "ZOTERO_WRITE_KEY", home / "zotero-mcp.json")
