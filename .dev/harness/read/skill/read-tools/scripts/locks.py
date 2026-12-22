"""One writer at a time, across programs: the same lock on Linux, macOS and Windows."""

from __future__ import annotations

import hashlib
import os
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None
    import msvcrt

    # The byte that stands for the whole file: far behind what any of these files holds, since a
    # locked byte cannot be read by others there.
    _BYTE = 1 << 30


def _windows(handle, how) -> None:
    fd = handle.fileno()
    at = os.lseek(fd, 0, os.SEEK_CUR)
    os.lseek(fd, _BYTE, os.SEEK_SET)
    try:
        msvcrt.locking(fd, how, 1)
    finally:
        os.lseek(fd, at, os.SEEK_SET)


def take(handle, wait: bool = True) -> bool:
    """Take the lock of an open file; without wait, say False when another holds it."""
    if fcntl:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        except BlockingIOError:
            return False
        return True
    while True:
        try:
            _windows(handle, msvcrt.LK_NBLCK)
            return True
        except OSError:
            if not wait:
                return False
            time.sleep(0.05)


def give(handle) -> None:
    if fcntl:
        fcntl.flock(handle, fcntl.LOCK_UN)
    else:
        _windows(handle, msvcrt.LK_UNLCK)


@contextmanager
def folder(directory: Path, mode: int = 0o777):
    """Hold a folder's lock. Windows opens no folder, so there a file outside it stands for it."""
    directory.mkdir(parents=True, exist_ok=True, mode=mode)
    if fcntl:
        fd = os.open(directory, os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            os.close(fd)
        return
    name = hashlib.sha256(str(directory.resolve()).lower().encode()).hexdigest()[:16]
    with open(Path(tempfile.gettempdir()) / f"cortex-{name}.lock", "a+b") as handle:
        take(handle)
        try:
            yield
        finally:
            give(handle)
