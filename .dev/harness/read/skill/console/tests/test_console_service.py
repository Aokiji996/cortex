"""console.py against the real papers service and hub: the coordinator is told of a job by one
line, an agent takes it, previews, is decided on in the Console, and ends with its report; a job
is made from the coordinator's session; an agent takes a job over.

The binaries are HUB_BIN and CORTEX_PAPERS_BIN, else the workspace's `.dev/bin/hub` and
`.dev/bin/cortex-papers`; the test is skipped where one is missing. Each starts on a free port
with a store of its own; a script stands in for Orca and records its calls; no Zotero is asked
(the service's state is `off`).
"""

import json
import os
import re
import subprocess
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

import pytest

from scripts import console

BIN = Path(__file__).resolve().parents[5] / "bin"
HUB = Path(os.environ.get("HUB_BIN") or BIN / "hub")
PAPERS = Path(os.environ.get("CORTEX_PAPERS_BIN") or BIN / "cortex-papers")
pytestmark = pytest.mark.skipif(not (HUB.exists() and PAPERS.exists()),
                                reason="hub or cortex-papers binary is missing")
TIMEOUT = 10
LIVE_PORTS = (46600, 46601, 46500, 46400, *range(8931, 8946))
COORDINATOR = "library/coordinator"
AGENT = "library/j-1"


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=3)


def http(url, route, data=None, method=None):
    body = json.dumps(data).encode() if data is not None else None
    request = Request(url + route, data=body, method=method, headers={"Content-Type": "application/json"})
    try:
        with build_opener(ProxyHandler({})).open(request, timeout=TIMEOUT) as response:
            return response.status, json.loads(response.read() or b"null")
    except HTTPError as error:
        return error.code, json.loads(error.read() or b"null")


def git(repo, *args, home):
    env = {**os.environ, "HOME": str(home), "GIT_CONFIG_NOSYSTEM": "1"}
    subprocess.run(["git", "-C", str(repo), "-c", "user.name=test", "-c", "user.email=test@example.invalid",
                    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args],
                   check=True, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


class Hub:
    """The hub under test: its address, and what the stand-in for Orca was called with."""

    def __init__(self, url, calls):
        self.url = url
        self.calls = calls

    def coordinator(self, terminal):
        status, answer = http(self.url, "/v1/projects/library/coordinator", {"terminal": terminal}, method="PUT")
        assert status == 200, answer

    def lines(self):
        """Each line Orca was given for the coordinator: (terminal, line)."""
        if not self.calls.exists():
            return []
        out = []
        for call in self.calls.read_text().split("----\n"):
            args = call.rstrip("\n").split("\n")
            named = {args[i]: args[i + 1] for i in range(len(args) - 1) if args[i] in ("--to", "--body")}
            if "--body" in named:
                out.append((named.get("--to"), named["--body"]))
        return out

    def wait_lines(self, count):
        deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            if len(self.lines()) >= count:
                return self.lines()
            time.sleep(0.02)
        pytest.fail(f"Orca got {self.lines()}, not {count} lines")


@pytest.fixture
def hub(tmp_path):
    var, ws, home = tmp_path / "var", tmp_path / "ws", tmp_path / "home"
    home.mkdir()
    repo = ws / "01-projects" / "library"
    (repo / "openspec" / "papers").mkdir(parents=True)
    (repo / "openspec" / "project.md").write_text("# library\n")
    git(repo, "init", "-q", "-b", "main", home=home)
    git(repo, "add", "-A", home=home)
    git(repo, "commit", "-q", "--no-verify", "-m", "start", home=home)
    orca, calls = tmp_path / "orca", tmp_path / "orca-calls"
    orca.write_text("#!/bin/sh\n{ for a in \"$@\"; do printf '%s\\n' \"$a\"; done; echo ----; } >> " + str(calls) + "\n")
    orca.chmod(0o755)
    env = {k: v for k, v in os.environ.items() if k not in ("HUB_URL", "ORCA_TERMINAL_HANDLE")}
    env["HOME"] = str(home)
    log = tmp_path / "hub.log"
    with log.open("wb") as stderr, subprocess.Popen(
        [str(HUB), "serve", "--addr", "127.0.0.1:0", "--var", str(var), "--workspace", str(ws),
         "--settings", str(tmp_path / "none"), "--papers", "", "--orca", str(orca), "--latexmk", "",
         "--notify-after", "1h", "--notify-platform", "http://127.0.0.1:9"],
        cwd=ws, env=env, stdout=subprocess.DEVNULL, stderr=stderr,
    ) as process:
        try:
            deadline = time.monotonic() + TIMEOUT
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    pytest.fail(f"the hub failed to start: {log.read_text()}")
                try:
                    url = json.loads((var / "engine.json").read_bytes())["url"].rstrip("/")
                except (FileNotFoundError, json.JSONDecodeError):
                    time.sleep(0.02)
                    continue
                assert urlsplit(url).port not in LIVE_PORTS
                yield Hub(url, calls), repo
                return
            pytest.fail(f"the hub's start timed out: {log.read_text()}")
        finally:
            stop(process)


@pytest.fixture
def service(hub, tmp_path, monkeypatch):
    """The papers service beside the hub; console.py speaks to it."""
    the_hub, repo = hub
    upkeep = tmp_path / "vault/02-papers"
    (upkeep / "anchors").mkdir(parents=True)
    log = tmp_path / "papers.log"
    with log.open("wb") as stderr, subprocess.Popen(
        [str(PAPERS), "serve", "--addr", "127.0.0.1:0", "--var", str(tmp_path / "papers-var"),
         "--zotero-api", "", "--papers-dir", str(repo / "openspec" / "papers"), "--upkeep-dir", str(upkeep),
         "--engine", the_hub.url, "--every", "1s"],
        stdout=subprocess.DEVNULL, stderr=stderr,
    ) as process:
        try:
            deadline = time.monotonic() + TIMEOUT
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    pytest.fail(f"cortex-papers failed to start: {log.read_text()}")
                found = re.search(r"\bserve\b.*?\baddr=(http://127\.0\.0\.1:\d+)", log.read_text())
                if found:
                    assert urlsplit(found[1]).port not in LIVE_PORTS
                    monkeypatch.setenv("CORTEX_PAPERS_URL", found[1])
                    yield found[1]
                    return
                time.sleep(0.02)
            pytest.fail(f"cortex-papers startup timed out: {log.read_text()}")
        finally:
            stop(process)


def console_call(capsys, *argv):
    code = console.main(list(argv))
    out, err = capsys.readouterr()
    return code, (json.loads(out) if out.strip() else None), err


def test_a_job_from_the_console_to_its_report(hub, service, tmp_path, capsys):
    the_hub, _ = hub
    the_hub.coordinator("term_reads")

    # Master starts a job in the Console: the coordinator's terminal gets one line.
    status, job = http(service, "/v1/papers/projects/library/jobs",
                       {"kind": "venue_resolve", "input": {"papers": ["KEY00001", "KEY00002"]}})
    assert status == 201, job
    number = str(job["id"])
    assert the_hub.wait_lines(1) == [("term_reads", "Console job 1 · Resolve venues: KEY00001, KEY00002 · asked")]
    code, opened, _ = console_call(capsys, "open", "--agent", AGENT)
    assert code == 0 and [j["id"] for j in opened] == [job["id"]] and opened[0]["told"] != ""

    # The coordinator does not run it; the agent it started takes it.
    code, _, err = console_call(capsys, "take", "--job", number, "--agent", COORDINATOR)
    assert code == 1 and "start an agent for it, j-1" in err
    code, taken, _ = console_call(capsys, "take", "--job", number, "--agent", AGENT)
    assert code == 0 and taken["state"] == "running" and taken["holder"] == AGENT
    code, lined, _ = console_call(capsys, "line", "--job", number, "--agent", AGENT, "--text", "2 papers looked up")
    assert code == 0 and lined["line"] == "2 papers looked up"

    # The preview, from the rows the venue script writes for the panel.
    rows = tmp_path / "rows.json"
    rows.write_text(json.dumps([
        {"id": "KEY00001", "title": "Depth Pro", "class": "resolved", "change": "Venue: ICLR 2025", "selected": True},
        {"id": "KEY00002", "title": "VGGT", "class": "resolved", "change": "Venue: CVPR 2025", "selected": True},
    ]))
    code, waiting, _ = console_call(capsys, "preview", "--job", number, "--agent", AGENT, "--rows", str(rows))
    assert code == 0 and waiting["state"] == "waiting"
    assert [r["id"] for r in waiting["preview"]] == ["KEY00001", "KEY00002"]

    # Master ticks one row and approves it in the Console: one more line for the coordinator.
    status, decided = http(service, f"/v1/papers/jobs/{number}/preview",
                           {"decision": "approved", "rows": ["KEY00002"], "stamp": waiting["stamp"]})
    assert status == 200, decided
    assert the_hub.wait_lines(2)[1] == ("term_reads", "Console job 1 · Resolve venues: KEY00001, KEY00002 · preview approved, 1 row")
    selected = tmp_path / "selected.json"
    code, looked, _ = console_call(capsys, "look", "--job", number, "--agent", AGENT, "--selected-out", str(selected))
    assert code == 0 and looked["decision"]["decision"] == "approved"
    assert json.loads(selected.read_text()) == ["KEY00002"]

    code, done, _ = console_call(capsys, "report", "--job", number, "--agent", AGENT,
                                 "--text", "VGGT: Venue: CVPR 2025 written", "--link", "VGGT=zotero://select/library/items/KEY00002")
    assert code == 0 and done["state"] == "done"
    assert done["report"]["links"] == [{"label": "VGGT", "url": "zotero://select/library/items/KEY00002"}]
    # An ended job takes no second report: the service's words come back.
    code, _, err = console_call(capsys, "report", "--job", number, "--agent", AGENT, "--text", "again")
    assert code == 1 and "is done" in err
    assert len(the_hub.lines()) == 2


def test_a_finders_batch_and_a_stop_report(hub, service, tmp_path, capsys):
    the_hub, _ = hub
    the_hub.coordinator("term_reads")
    status, job = http(service, "/v1/papers/projects/library/jobs", {"kind": "search", "input": {"guidance": "monocular depth"}})
    assert status == 201, job
    number = str(job["id"])
    console_call(capsys, "take", "--job", number, "--agent", AGENT)

    batch = tmp_path / "batch.json"
    batch.write_text(json.dumps({"queries": ["monocular depth"], "candidates": [
        {"title": "Depth Pro: Sharp Monocular Metric Depth in Less Than a Second", "arxiv_id": "2410.02073", "year": 2024},
        {"title": "Depth Pro: sharp monocular metric depth in less than a second", "relevance": 0.9},
    ]}))
    code, filed, err = console_call(capsys, "batch", "--job", number, "--agent", AGENT, "--file", str(batch), "--done")
    assert code == 0, err
    assert filed["batch"]["filed"] is True and filed["batch"]["given"] == 2 and filed["batch"]["merged"] == 1

    # Master stops the job; the agent hands in the one report of what was written.
    status, _ = http(service, f"/v1/papers/jobs/{number}/stop", {})
    assert status == 200
    assert the_hub.wait_lines(2)[1][1] == "Console job 1 · Search for papers: monocular depth · stopped"
    code, _, err = console_call(capsys, "report", "--job", number, "--agent", AGENT, "--text", "x")
    assert code == 1 and "stopped" in err
    code, stopped, _ = console_call(capsys, "report", "--job", number, "--agent", AGENT,
                                    "--text", "1 candidate filed; nothing written", "--stopped")
    assert code == 0 and stopped["state"] == "stopped"
    assert stopped["report"]["text"] == "1 candidate filed; nothing written"


def test_the_coordinators_lines_a_job_from_chat_and_a_takeover(hub, service, capsys):
    the_hub, _ = hub

    # No coordinator is named: master's job stays asked and not told, and nothing is lost.
    status, job = http(service, "/v1/papers/projects/library/jobs", {"kind": "gmail_check", "input": {}})
    assert status == 201 and job["state"] == "asked" and job["told"] == ""
    time.sleep(0.3)
    assert the_hub.lines() == []
    status, again = http(service, f"/v1/papers/jobs/{job['id']}")
    assert again["state"] == "asked" and again["told"] == ""

    # The coordinator starts and looks: it gets the line that waited, once.
    code, look, _ = console_call(capsys, "lines", "--project", "library")
    assert code == 0 and look["lines"] == ["Console job 1 · Check Gmail subscriptions · asked"]
    assert [j["id"] for j in look["jobs"]] == [1] and look["jobs"][0]["told"] != ""
    code, look, _ = console_call(capsys, "lines", "--project", "library")
    assert code == 0 and look["lines"] == []
    the_hub.coordinator("term_reads")
    time.sleep(0.3)
    assert the_hub.lines() == []

    # Master asks for a task in the coordinator's session: the coordinator makes the job, which
    # the Console shows as asked, and no line is told of it.
    code, kinds, _ = console_call(capsys, "kinds")
    assert code == 0 and "search" in [k["kind"] for k in kinds]
    code, made, err = console_call(capsys, "ask", "--project", "library", "--kind", "search",
                                   "--input", '{"guidance": "depth from motion"}')
    assert code == 0, err
    assert made["state"] == "asked" and made["agent"] == COORDINATOR and made["holder"] is None
    status, jobs = http(service, "/v1/papers/projects/library/jobs?state=open")
    assert [j["id"] for j in jobs] == [made["id"], 1]
    code, _, err = console_call(capsys, "ask", "--project", "library", "--kind", "search", "--input", "{}")
    assert code == 1 and "guidance" in err
    time.sleep(0.3)
    assert the_hub.lines() == []

    # Its agent takes it; a second agent takes it only over, on the coordinator's word.
    number = str(made["id"])
    code, _, _ = console_call(capsys, "take", "--job", number, "--agent", "library/j-2")
    assert code == 0
    code, _, err = console_call(capsys, "take", "--job", number, "--agent", "library/j-2b")
    assert code == 1 and "held by library/j-2" in err and "takeover" in err
    code, over, _ = console_call(capsys, "take", "--job", number, "--agent", "library/j-2b", "--over")
    assert code == 0 and over["holder"] == "library/j-2b"

    # The coordinator ends the first job as failed: no agent could be started for it.
    code, failed, _ = console_call(capsys, "report", "--job", "1", "--agent", COORDINATOR,
                                   "--text", "No agent could be started.", "--failed")
    assert code == 0 and failed["state"] == "failed"
    status, needs = http(service, "/v1/papers/projects/library/needs")
    assert [n["kind"] for n in needs["needs"]] == ["job_failed"]
