"""console.py against a stand-in papers service: every command, its body, and a refusal."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from scripts import console

AGENT = "library/j-7"


class StandIn:
    """A papers service that records each request and answers from a queue, else with the job."""

    def __init__(self):
        self.requests = []
        self.answers = []
        self.job = {"id": 7, "project": "library", "kind": "venue_resolve", "state": "running",
                    "next": "Send line for progress.", "holder": "library/j-7"}
        stand_in = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def handle_one(self, method):
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length)) if length else None
                stand_in.requests.append({"method": method, "path": self.path, "body": body,
                                          "headers": dict(self.headers)})
                status, answer = stand_in.answers.pop(0) if stand_in.answers else (200, stand_in.job)
                data = answer if isinstance(answer, bytes) else json.dumps(answer).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                self.handle_one("GET")

            def do_POST(self):
                self.handle_one("POST")

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def service(monkeypatch):
    stand_in = StandIn()
    monkeypatch.setenv("CORTEX_PAPERS_URL", stand_in.url)
    yield stand_in
    stand_in.close()


def run(capsys, *argv):
    code = console.main(list(argv))
    out, err = capsys.readouterr()
    return code, (json.loads(out) if out.strip() else None), err


def job_args(command, *rest):
    return (command, "--job", "7", "--agent", AGENT, *rest)


def test_open_lists_the_projects_open_jobs(service, capsys):
    service.answers.append((200, [{"id": 7, "state": "asked"}]))
    code, out, _ = run(capsys, "open", "--project", "library")
    assert code == 0 and out == [{"id": 7, "state": "asked"}]
    assert service.requests[0]["method"] == "GET"
    assert service.requests[0]["path"] == "/v1/papers/projects/library/jobs?state=open"
    # The project is the agent's when it is not named.
    run(capsys, "open", "--agent", AGENT)
    assert service.requests[1]["path"] == "/v1/papers/projects/library/jobs?state=open"


def test_open_needs_a_project(service, capsys):
    code, out, err = run(capsys, "open")
    assert code == 2 and out is None and "--project" in err
    assert not service.requests


def test_kinds_lists_the_kinds_of_job(service, capsys):
    service.answers.append((200, [{"kind": "search", "title": "Search for papers"}]))
    code, out, _ = run(capsys, "kinds")
    assert code == 0 and out == [{"kind": "search", "title": "Search for papers"}]
    assert service.requests[0]["method"] == "GET" and service.requests[0]["path"] == "/v1/papers/job-kinds"


def test_lines_is_the_coordinators_look(service, capsys):
    look = {"jobs": [{"id": 7, "state": "asked"}], "lines": ["Console job 7 · Check Gmail subscriptions · asked"]}
    service.answers.append((200, look))
    code, out, _ = run(capsys, "lines", "--project", "library")
    assert code == 0 and out == look
    assert service.requests[0]["method"] == "POST"
    assert service.requests[0]["path"] == "/v1/papers/projects/library/look"
    assert service.requests[0]["body"] == {"agent": "library/coordinator"}
    with pytest.raises(SystemExit) as stop:
        console.main(["lines"])
    assert stop.value.code == 2 and len(service.requests) == 1


def test_ask_makes_a_job_from_the_coordinators_session(service, capsys, tmp_path, monkeypatch):
    service.answers.append((201, {"id": 8, "state": "asked", "agent": "library/coordinator"}))
    code, out, _ = run(capsys, "ask", "--project", "library", "--kind", "search", "--input", '{"guidance": "depth from motion"}')
    assert code == 0 and out["id"] == 8
    assert service.requests[0]["method"] == "POST"
    assert service.requests[0]["path"] == "/v1/papers/projects/library/jobs"
    assert service.requests[0]["body"] == {"kind": "search", "input": {"guidance": "depth from motion"},
                                           "agent": "library/coordinator"}
    # With no input the job's is {}; an agent the coordinator started names itself and its project.
    run(capsys, "ask", "--kind", "gmail_check", "--agent", "library/helper")
    assert service.requests[1]["path"] == "/v1/papers/projects/library/jobs"
    assert service.requests[1]["body"] == {"kind": "gmail_check", "input": {}, "agent": "library/helper"}
    doc = tmp_path / "input.json"
    doc.write_text(json.dumps({"papers": ["KEY00001"]}))
    run(capsys, "ask", "--project", "library", "--kind", "venue_resolve", "--input-file", str(doc))
    assert service.requests[2]["body"]["input"] == {"papers": ["KEY00001"]}
    monkeypatch.setattr("sys.stdin", __import__("io").StringIO('{"collections": true}'))
    run(capsys, "ask", "--project", "library", "--kind", "sync", "--input", "-")
    assert service.requests[3]["body"]["input"] == {"collections": True}


def test_ask_refuses_a_wrong_use(service, capsys, tmp_path):
    for argv, words in [
        (("ask", "--kind", "search"), "--project"),
        (("ask", "--project", "library", "--kind", "search", "--input", "depth"), "holds no JSON"),
        (("ask", "--project", "library", "--kind", "search", "--input", '["depth"]'), "a JSON object"),
        (("ask", "--project", "library", "--kind", "search", "--input", "{}", "--input-file", str(tmp_path / "x")), "not both"),
    ]:
        code, out, err = run(capsys, *argv)
        assert code == 2 and out is None and words in err, argv
    assert not service.requests


def test_take_over_is_the_coordinators_word(service, capsys):
    run(capsys, *job_args("take", "--over"))
    assert service.requests[0]["body"] == {"agent": AGENT, "state": "running", "takeover": True}


def test_look_and_take_send_the_agent_and_its_state(service, capsys):
    code, out, _ = run(capsys, *job_args("look"))
    assert code == 0 and out == service.job
    assert service.requests[0]["method"] == "POST"
    assert service.requests[0]["path"] == "/v1/papers/jobs/7/work"
    assert service.requests[0]["body"] == {"agent": AGENT}
    run(capsys, *job_args("take"))
    assert service.requests[1]["body"] == {"agent": AGENT, "state": "running"}


def test_requests_carry_json_and_no_origin(service, capsys):
    run(capsys, *job_args("take"))
    headers = {k.lower(): v for k, v in service.requests[0]["headers"].items()}
    assert headers["content-type"] == "application/json"
    assert "origin" not in headers


def test_line_from_words_and_from_standard_input(service, capsys, monkeypatch):
    run(capsys, *job_args("line", "--text", "3 alert mails, 41 papers"))
    assert service.requests[0]["body"] == {"agent": AGENT, "line": "3 alert mails, 41 papers"}
    monkeypatch.setattr("sys.stdin", __import__("io").StringIO("from stdin"))
    run(capsys, *job_args("line", "--text", "-"))
    assert service.requests[1]["body"]["line"] == "from stdin"


def test_preview_takes_the_services_rows(service, capsys, tmp_path):
    rows = tmp_path / "rows.json"
    rows.write_text(json.dumps([{"id": "A", "text": "first", "link": "https://example.org/a"}, {"id": 2, "text": "second"}]))
    code, _, _ = run(capsys, *job_args("preview", "--rows", str(rows)))
    assert code == 0
    assert service.requests[0]["body"] == {
        "agent": AGENT, "state": "waiting",
        "preview": [{"id": "A", "text": "first", "link": "https://example.org/a"}, {"id": "2", "text": "second"}]}


def test_preview_takes_a_scripts_panel_rows(service, capsys, tmp_path):
    # resolve_arxiv_venues.py and rename_notes.py write these with --rows-out.
    rows = tmp_path / "rows.json"
    rows.write_text(json.dumps([
        {"id": "KEY00001", "title": "Depth Pro", "class": "resolved", "change": "Venue: ICLR 2025",
         "detail": "International Conference on Learning Representations", "selected": True},
        {"id": "KEY00002", "title": "VGGT", "class": "ambiguous", "change": "two venues", "selected": False},
    ]))
    run(capsys, *job_args("preview", "--rows", str(rows)))
    assert service.requests[0]["body"]["preview"] == [
        {"id": "KEY00001",
         "text": "Depth Pro: Venue: ICLR 2025 (resolved) · International Conference on Learning Representations"},
        {"id": "KEY00002", "text": "VGGT: two venues (ambiguous)"},
    ]


def test_preview_takes_an_imports_preview(service, capsys, tmp_path):
    # import_candidates.py --preview answers {"items": [...]}, one per candidate.
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps({"items": [
        {"candidate": 41, "title": "Depth Pro", "collection": "C3DV0001", "status": "create", "item_key": "NEWKEY01",
         "item": {"url": "https://arxiv.org/abs/2410.02073"}, "pdf_url": "https://arxiv.org/pdf/2410.02073"},
        {"candidate": 42, "title": "VGGT", "collection": "C3DV0001", "status": "exists", "item_key": "OLDKEY01"},
        {"candidate": 43, "title": "", "collection": "C3DV0001", "status": "skip", "why": "Missing title or identifier/URL"},
    ]}))
    run(capsys, *job_args("preview", "--rows", str(plan)))
    assert service.requests[0]["body"]["preview"] == [
        {"id": "41", "text": "Depth Pro: create in Zotero, with its PDF", "link": "https://arxiv.org/abs/2410.02073"},
        {"id": "42", "text": "VGGT: already in Zotero as OLDKEY01"},
        {"id": "43", "text": "(no title): skip (Missing title or identifier/URL)"},
    ]


def test_preview_refuses_rows_it_cannot_read(service, capsys, tmp_path):
    rows = tmp_path / "rows.json"
    rows.write_text(json.dumps([{"text": "no id"}]))
    code, _, err = run(capsys, *job_args("preview", "--rows", str(rows)))
    assert code == 2 and "row 0 has no id" in err
    rows.write_text("not json")
    code, _, err = run(capsys, *job_args("preview", "--rows", str(rows)))
    assert code == 2 and "holds no JSON" in err
    assert not service.requests


def test_batch_files_a_finders_output(service, capsys, tmp_path):
    batch = tmp_path / "batch.json"
    batch.write_text(json.dumps({"queries": ["depth"], "candidates": [{"title": "Depth Pro"}],
                                 "unresolved": [], "errors": [], "complete": True}))
    run(capsys, *job_args("batch", "--file", str(batch), "--done", "--line", "1 paper"))
    assert service.requests[0]["body"] == {
        "agent": AGENT, "line": "1 paper",
        "batch": {"candidates": [{"title": "Depth Pro"}], "queries": ["depth"], "done": True}}


def test_batch_goes_in_calls_of_500_rows(service, capsys, tmp_path):
    batch = tmp_path / "batch.json"
    rows = [{"title": f"Paper {n}"} for n in range(1201)]
    batch.write_text(json.dumps({"queries": ["q1", "q2"], "candidates": rows}))
    run(capsys, *job_args("batch", "--file", str(batch), "--done"))
    bodies = [r["body"]["batch"] for r in service.requests]
    assert [len(b["candidates"]) for b in bodies] == [500, 500, 201]
    assert [b.get("queries") for b in bodies] == [["q1", "q2"], None, None]
    assert [b.get("done") for b in bodies] == [None, None, True]
    assert [c for b in bodies for c in b["candidates"]] == rows


def test_an_empty_run_is_filed_in_one_call(service, capsys, tmp_path):
    batch = tmp_path / "batch.json"
    batch.write_text(json.dumps({"queries": [], "candidates": []}))
    run(capsys, *job_args("batch", "--file", str(batch), "--done"))
    assert [r["body"]["batch"] for r in service.requests] == [{"candidates": [], "done": True}]


def test_imported_takes_receipts_or_an_applys_answer(service, capsys, tmp_path):
    receipts = tmp_path / "receipts.json"
    receipts.write_text(json.dumps([{"candidate": 41, "key": "NEWKEY01"}]))
    run(capsys, *job_args("imported", "--file", str(receipts)))
    assert service.requests[0]["body"] == {"agent": AGENT, "imported": [{"candidate": 41, "key": "NEWKEY01"}]}
    applied = tmp_path / "applied.json"
    applied.write_text(json.dumps({"items": [
        {"candidate": 41, "status": "imported", "item_key": "NEWKEY01", "pdf": "PDFKEY01"},
        {"candidate": 42, "status": "exists", "item_key": "OLDKEY01"},
        {"candidate": 43, "status": "skip", "why": "Missing title"},
        {"candidate": 44, "status": "incomplete", "item_key": "NEWKEY02", "error": "PDF missing or invalid"},
    ]}))
    run(capsys, *job_args("imported", "--file", str(applied), "--line", "2 of 4 written"))
    assert service.requests[1]["body"] == {
        "agent": AGENT, "line": "2 of 4 written",
        "imported": [{"candidate": 41, "key": "NEWKEY01"}, {"candidate": 42, "key": "OLDKEY01"}]}


def test_report_ends_done_failed_or_hands_in_a_stop_report(service, capsys):
    run(capsys, *job_args("report", "--text", "6 venues written", "--link", "Depth Pro=zotero://select/library/items/KEY00001"))
    assert service.requests[0]["body"] == {
        "agent": AGENT, "state": "done",
        "report": {"text": "6 venues written",
                   "links": [{"label": "Depth Pro", "url": "zotero://select/library/items/KEY00001"}], "failed": []}}
    run(capsys, *job_args("report", "--text", "Semantic Scholar did not answer", "--failed",
                          "--failure", "KEY00002: no answer"))
    assert service.requests[1]["body"]["state"] == "failed"
    assert service.requests[1]["body"]["report"]["failed"] == ["KEY00002: no answer"]
    run(capsys, *job_args("report", "--text", "nothing was written", "--stopped"))
    assert service.requests[2]["body"] == {
        "agent": AGENT, "report": {"text": "nothing was written", "links": [], "failed": []}}


def test_report_refuses_a_wrong_use(service, capsys):
    code, _, err = run(capsys, *job_args("report", "--text", "x", "--link", "no-url"))
    assert code == 2 and "LABEL=URL" in err
    code, _, err = run(capsys, *job_args("report"))
    assert code == 2 and "--text" in err
    with pytest.raises(SystemExit) as stop:
        console.main(list(job_args("report", "--text", "x", "--failed", "--stopped")))
    assert stop.value.code == 2
    assert not service.requests


def test_a_refusal_is_printed_in_the_services_words(service, capsys):
    refusal = {"error": {"code": "conflict", "message": "job 7 is held by library/j-3. Tell the coordinator that the job is held and end your turn."}}
    service.answers.append((409, refusal))
    code, out, err = run(capsys, *job_args("take"))
    assert code == 1
    assert err.strip() == refusal["error"]["message"]
    assert out == refusal


def test_a_refused_preview_hands_back_masters_decision(service, capsys, tmp_path):
    # A new preview sent before the holder saw master's last decision is refused once, with it.
    decision = {"id": 3, "decision": "approved", "rows": ["KEY00001"], "preview": [], "acted": False, "at": "2026-12-08T10:00:00Z"}
    service.answers.append((409, {"error": {"code": "conflict", "message": "master decided on the last preview", "decision": decision}}))
    rows = tmp_path / "rows.json"
    rows.write_text(json.dumps([{"id": "KEY00001", "text": "x"}]))
    code, out, err = run(capsys, *job_args("preview", "--rows", str(rows)))
    assert code == 1 and "master decided" in err
    assert out["error"]["decision"] == decision


def test_an_answer_that_is_no_json_is_said_as_it_is(service, capsys):
    service.answers.append((502, b"bad gateway"))
    code, out, err = run(capsys, *job_args("look"))
    assert code == 1 and out is None and "HTTP 502: bad gateway" in err


def test_a_service_that_does_not_answer(capsys, monkeypatch):
    stand_in = StandIn()
    url = stand_in.url
    stand_in.close()
    monkeypatch.setenv("CORTEX_PAPERS_URL", url)
    code, out, err = run(capsys, *job_args("look"))
    assert code == 1 and out is None
    assert f"the papers service at {url} does not answer" in err


def test_look_writes_the_approved_rows(service, capsys, tmp_path):
    selected = tmp_path / "selected.json"
    service.answers.append((200, {**service.job, "decision": {"id": 3, "decision": "approved", "rows": ["KEY00001"]}}))
    run(capsys, *job_args("look", "--selected-out", str(selected)))
    assert json.loads(selected.read_text()) == ["KEY00001"]
    service.answers.append((200, {**service.job, "decision": {"id": 4, "decision": "dropped", "rows": []}}))
    run(capsys, *job_args("look", "--selected-out", str(selected)))
    assert json.loads(selected.read_text()) == []
    run(capsys, *job_args("look", "--selected-out", str(selected)))
    assert json.loads(selected.read_text()) == []


def test_an_imports_rows_and_after_approval_only_the_approved(service, capsys, tmp_path):
    rows = [{"id": 41, "title": "Depth Pro"}, {"id": 42, "title": "VGGT"}]
    out = tmp_path / "candidates.json"
    service.answers.append((200, {**service.job, "kind": "import", "candidates": rows}))
    run(capsys, *job_args("take", "--candidates-out", str(out)))
    assert json.loads(out.read_text()) == {"candidates": rows}
    service.answers.append((200, {**service.job, "kind": "import", "candidates": rows,
                                  "decision": {"id": 5, "decision": "approved", "rows": ["42"]}}))
    run(capsys, *job_args("look", "--candidates-out", str(out)))
    assert json.loads(out.read_text()) == {"candidates": [rows[1]]}


def test_report_text_from_a_file(service, capsys, tmp_path):
    text = tmp_path / "report.txt"
    text.write_text("41 papers filed\n3 alert mails read\n")
    run(capsys, *job_args("report", "--text-file", str(text)))
    assert service.requests[0]["body"]["report"]["text"] == "41 papers filed\n3 alert mails read\n"
