"""Share one Semantic Scholar request interval across processes."""

from __future__ import annotations

if __package__:
    from . import locks, paths
else:
    import locks
    import paths

import os
import threading
import time
from pathlib import Path

STATE_ENV = "SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH"
MIN_INTERVAL_S = 1.0
RETRY_FALLBACK_S = 1.0
_thread_lock = threading.Lock()


def state_path() -> Path:
    # Expand SEMANTIC_SCHOLAR_RATE_LIMIT_STATE_PATH if set, otherwise the shared paths.S2_STATE.
    return Path(os.environ.get(STATE_ENV, paths.S2_STATE)).expanduser()


def read_next_at(handle) -> float:
    # Read the next allowed timestamp, treating an empty or invalid value as zero.
    handle.seek(0)
    raw = handle.read().strip()
    try:
        return float(raw) if raw else 0.0
    except ValueError:
        return 0.0


def write_next_at(handle, next_at: float) -> None:
    # Rewind, truncate and write the next timestamp, then flush and fsync the same file.
    handle.seek(0)
    handle.truncate()
    handle.write(f"{next_at:.6f}\n")
    handle.flush()
    os.fsync(handle.fileno())


def wait_for_slot(min_interval_s: float = MIN_INTERVAL_S) -> float:
    # Under the thread lock and an exclusive flock on the state file, wait until the stored time.
    # Book the next slot at the requested spacing, release both locks and return the wait.
    path = state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with _thread_lock:
        with path.open("a+", encoding="utf-8") as handle:
            locks.take(handle)
            try:
                now = time.time()
                waited = max(0.0, read_next_at(handle) - now)
                if waited > 0:
                    time.sleep(waited)
                    now = time.time()
                write_next_at(handle, now + min_interval_s)
            finally:
                locks.give(handle)
    return waited


def retry_delay(response) -> float:
    # Read Retry-After on a 429, using at least one second and falling back for invalid values.
    retry_after = (response.headers.get("Retry-After") or "").strip()
    if not retry_after:
        return RETRY_FALLBACK_S
    try:
        return max(float(retry_after), RETRY_FALLBACK_S)
    except ValueError:
        return RETRY_FALLBACK_S


def limit_searcher(searcher, attribute: str = 'search') -> bool:
    # Wrap the named search method once to take a slot before forwarding its arguments.
    original = getattr(searcher, attribute, None)
    if original is None or getattr(original, "_s2_limited", False):
        return False

    def limited(*args, **kwargs):
        wait_for_slot()
        return original(*args, **kwargs)

    limited._s2_limited = True  # type: ignore[attr-defined]
    setattr(searcher, attribute, limited)
    return True
