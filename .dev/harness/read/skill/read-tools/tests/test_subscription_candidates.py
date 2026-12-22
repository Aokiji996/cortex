import json
from email.message import EmailMessage

import pytest

from scripts import candidates, fetch_scholar_alerts as fetch, google_scholar_readlist_extract as extract


def alert(subject, identity, titles):
    message = EmailMessage()
    message["Subject"] = subject
    message["Message-ID"] = identity
    message.set_content("".join(
        f'<h3><a class="gse_alrt_title" href="https://arxiv.org/abs/2501.12345">{title}</a></h3>'
        '<div style="color:#006621">Ada Page - Journal, 2025</div>'
        '<div class="gse_alrt_sni">An abstract.</div>' for title in titles), subtype="html")
    return message.as_bytes()


class Mailbox:
    def __init__(self, mails):
        self.messages = mails
        self.commands = []
        self.logouts = 0
        self.epoch = 7

    def select(self, name, readonly):
        assert readonly is True
        return "OK", []

    def response(self, name):
        assert name == "UIDVALIDITY"
        return "OK", [str(self.epoch).encode()]

    def uid(self, command, *args):
        self.commands.append((command, args))
        if command == "SEARCH":
            return "OK", [b" ".join(str(i).encode() for i in self.messages)]
        assert command == "FETCH" and args[1] == "(BODY.PEEK[])"
        return "OK", [(b"BODY", self.messages[int(args[0])])]

    def logout(self):
        self.logouts += 1


def test_fetch_extract_acknowledge_and_replay(tmp_path, monkeypatch):
    inbox = Mailbox({4: alert("Geometry - new articles", "<a>", [f"Paper {i}" for i in range(325)]),
                     6: alert("Recommended articles", "<b>", ["Paper 0", "One more"])})
    monkeypatch.setattr(fetch, "connect", lambda _: inbox)
    credentials = tmp_path / "gmail.json"
    credentials.write_text(json.dumps({"user": "reader", "app_password": "fake", "senders": ["a", "b"]}))
    credentials.chmod(0o600)
    state = tmp_path / "watermark.json"
    first = tmp_path / "one"
    summary = fetch.run(credentials, state, first, 10)
    assert not state.exists()
    assert summary["fetched"] == 2 and inbox.logouts == 1
    assert sum(op == "SEARCH" for op, _ in inbox.commands) == 2
    assert fetch.run(credentials, state, first, 10) == summary and inbox.logouts == 1
    batch = extract.extract_from_manifest(first / fetch.MANIFEST)
    rows = batch["candidates"]
    assert len(rows) == 326
    assert len(rows[0]["sources"]) == 2 and rows[0]["authors"] == ["Ada Page"]
    assert rows[0]["arxiv_id"] == "2501.12345" and rows[0]["year"] == 2025
    receipt = {"filed": True, "run_id": summary["run_id"]}
    with pytest.raises(ValueError):
        fetch.commit_watermark(state, first / fetch.WATERMARK_NEXT, {**receipt, "filed": False})
    fetch.commit_watermark(state, first / fetch.WATERMARK_NEXT, receipt)
    fetch.commit_watermark(state, first / fetch.WATERMARK_NEXT, receipt)
    assert fetch.read_watermark(state)["last_uid"] == 6
    empty = tmp_path / "two"
    again = fetch.run(credentials, state, empty, None)
    assert again["fetched"] == 0
    assert extract.extract_from_manifest(empty / fetch.MANIFEST)["candidates"] == []
    assert any("7:*" in args for _, args in inbox.commands)
    inbox.messages[8] = inbox.messages[6]
    newer = tmp_path / "three"
    third = fetch.run(credentials, state, newer, None)
    fetch.commit_watermark(state, newer / fetch.WATERMARK_NEXT, {"filed": True, "run_id": third["run_id"]})
    with pytest.raises(ValueError, match="Stale"):
        fetch.commit_watermark(state, first / fetch.WATERMARK_NEXT, receipt)
    inbox.epoch += 1
    assert fetch.run(credentials, state, tmp_path / "reset", None)["fetched"] == 3


def test_failed_message_keeps_cursor_and_corrupt_manifest_fails(tmp_path, monkeypatch):
    inbox = Mailbox({7: alert("Mail", "<p>", ["Title"])})
    monkeypatch.setattr(fetch, "connect", lambda _: inbox)
    monkeypatch.setattr(fetch, "load_credentials", lambda _: {**fetch.DEFAULTS, "user": "u"})
    state, folder = tmp_path / "state", tmp_path / "run"
    original = fetch.fetch_message
    def broken(*args):
        raise OSError("incomplete fetch")
    monkeypatch.setattr(fetch, "fetch_message", broken)
    with pytest.raises(OSError):
        fetch.run(tmp_path / "settings", state, folder, None)
    assert inbox.logouts == 1 and not (folder / fetch.WATERMARK_NEXT).exists()
    monkeypatch.setattr(fetch, "fetch_message", original)
    fetch.run(tmp_path / "settings", state, folder, None)
    (folder / "7.eml").write_bytes(b"broken")
    with pytest.raises(ValueError, match="changed"):
        extract.extract_from_manifest(folder / fetch.MANIFEST)
    with pytest.raises(ValueError):
        extract.parse_google_scholar_email(folder / "7.eml")
    assert not state.exists()


def test_candidate_batch_preserves_title_only_rows_and_rejects_bad_scores():
    assert candidates.batch([], [{"title": "Title"}])["candidates"] == [{"title": "Title"}]
    for score in (False, -1, 1.1, float("nan")):
        with pytest.raises(ValueError):
            candidates.batch([], [{"title": "Title", "relevance": score}])


def test_plain_text_mentions_and_empty_alert(tmp_path):
    message = EmailMessage()
    message["Subject"] = "Weekly - new articles"
    message.set_content("First paper\nhttps://doi.org/10.1234/first\nA Page - Venue, 2025\n\n"
                        "Second paper\nhttps://example.test/second\n\n"
                        "Manage alerts\nhttps://example.test/manage-alerts")
    path = tmp_path / "mail.eml"
    path.write_bytes(message.as_bytes())
    parsed = extract.parse_google_scholar_email(path)
    assert [p.title for p in parsed.papers] == ["First paper", "Second paper"]
    message.set_content("No new articles")
    path.write_bytes(message.as_bytes())
    assert not extract.parse_google_scholar_email(path).papers
