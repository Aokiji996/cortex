"""Speak UTF-8 on standard input and output, on every system: a pipe on Windows takes the
system's code page, which holds no arrow and no Chinese. Importing it is enough."""

import sys

for _stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8")
