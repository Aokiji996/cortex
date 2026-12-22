import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import types

import pytest
from pathlib import Path

from scripts import s2_limiter

LIMITER = Path(s2_limiter.__file__)

# Each call records the time before it, what the limiter waited, and the time after it.
TAKER = """
import sys, time, json
sys.path.insert(0, sys.argv[1])
import s2_limiter
rows = []
for _ in range(int(sys.argv[2])):
    before = time.time()
    waited = s2_limiter.wait_for_slot(float(sys.argv[3]))
    rows.append({"before": before, "waited": waited, "after": time.time()})
print(json.dumps(rows))
"""


def take_slots(state: Path, processes: int, calls: int, interval: float) -> list[dict]:
    """Runs `processes` takers of `calls` slots each on one state file; returns every call."""
    env = {
        **os.environ,
        "SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH": str(state),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    procs = [
        subprocess.Popen(
            [
                sys.executable,
                "-c",
                TAKER,
                str(LIMITER.parent),
                str(calls),
                str(interval),
            ],
            stdout=subprocess.PIPE,
            text=True,
            env=env,
        )
        for _ in range(processes)
    ]
    rows = []
    for p in procs:
        out, _ = p.communicate(timeout=60)
        assert p.returncode == 0
        rows += json.loads(out)
    return rows


def test_two_processes_are_serialized_by_the_one_lock(tmp_path):
    """The lock books each slot at least the spacing after the previous one, whichever
    process books it. A booking happens inside its call, so the span from the first call's
    start to the last call's end is at least (n - 1) spacings, and the limiter's own record
    (the state file) ends at least n spacings after the first call. Both hold however the
    scheduler delays a process between its booking and its return, which a loaded machine
    does by hundreds of milliseconds; a stamp taken after the lock is no measure of the
    booking."""
    interval = 0.15
    state = tmp_path / "s2.state"
    rows = take_slots(state, processes=2, calls=4, interval=interval)
    assert len(rows) == 8
    first_call = min(r["before"] for r in rows)
    last_return = max(r["after"] for r in rows)
    # 8 bookings, 7 spacings between them; sleep never wakes early, so no tolerance.
    assert last_return - first_call >= 7 * interval, rows
    booked_until = float(state.read_text().strip())
    assert booked_until - first_call >= 8 * interval, (booked_until - first_call, rows)
    # The limiter did wait: the calls after the first slot could not all go through at once.
    assert sum(r["waited"] for r in rows) > 0


class FakeTime:
    """A clock the limiter reads through its time module: sleeping advances it, nothing
    waits, so what the limiter waited for is what it booked, whatever the machine does."""

    def __init__(self) -> None:
        self.now = 1000.0
        self.slept: list[float] = []

    def time(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)
        self.now += seconds


def test_separate_state_files_do_not_serialize_and_one_file_does(tmp_path, monkeypatch):
    """The control of the serialization test, on a fake clock so that no wall-clock bound is
    asserted: a slot on another state file right after one on the first waits for nothing
    (independent limiters), while a second slot on the same file waits the spacing."""
    limiter = s2_limiter
    clock = FakeTime()
    monkeypatch.setattr(limiter, "time", clock)
    interval = 0.15
    a, b = tmp_path / "a.state", tmp_path / "b.state"
    monkeypatch.setenv("SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH", str(a))
    assert limiter.wait_for_slot(interval) == 0.0
    monkeypatch.setenv("SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH", str(b))
    assert limiter.wait_for_slot(interval) == 0.0
    assert clock.slept == []
    # Each file books its own next slot, one spacing ahead, unaware of the other.
    assert float(a.read_text()) == float(b.read_text()) == clock.now + interval
    monkeypatch.setenv("SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH", str(a))
    assert limiter.wait_for_slot(interval) == pytest.approx(interval)
    assert clock.slept == [pytest.approx(interval)]
    assert float(a.read_text()) == pytest.approx(clock.now + interval)
    assert float(b.read_text()) == pytest.approx(clock.now - interval + interval)


def test_the_state_file_defaults_under_the_cache(monkeypatch):
    limiter = s2_limiter
    monkeypatch.delenv("SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH", raising=False)
    assert limiter.state_path() == (
        Path.home() / ".cache" / "paper-search-mcp" / "s2.state"
    )
    monkeypatch.setenv("SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH", "/tmp/x.state")
    assert limiter.state_path() == Path("/tmp/x.state")
