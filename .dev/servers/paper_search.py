"""Start the MCP server paper-search for every session of this machine.

    python paper_search.py --port 8944

It hands the server, from the workspace's .settings/env, only the settings the server itself reads,
each when it has a value, and prints none. Its requests to Semantic Scholar wait on the one rate
limit that all of Cortex's programs share.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

WORKSPACE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(WORKSPACE / ".dev/harness/read/skill/read-tools/scripts"))

import s2_limiter  # noqa: E402

PREFIX = "PAPER_SEARCH_MCP_"
# What the server reads (its get_env). Unpaywall needs an address to write to; the others each turn
# on one source more, or raise a limit.
NAMES = (
    "UNPAYWALL_EMAIL", "SEMANTIC_SCHOLAR_API_KEY", "IEEE_API_KEY", "ACM_API_KEY", "CORE_API_KEY",
    "DOAJ_API_KEY", "CITESEERX_API_KEY", "OPENAIRE_API_KEY", "OPENALEX_API_KEY", "OPENALEX_EMAIL",
    "ZENODO_ACCESS_TOKEN", "GOOGLE_SCHOLAR_PROXY_URL",
)


def settings(path: Path) -> dict[str, str]:
    """The values of a settings file, a NAME=value on each line.

    "export " may stand before a name, blanks around a name and a value do not count, and neither
    does one pair of quotes around a value. A line that starts with # is passed over, and the last
    line of a name wins.
    """
    found: dict[str, str] = {}
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return found
    for line in lines:
        name, equals, value = line.strip().removeprefix("export ").partition("=")
        name, value = name.strip(), value.strip()
        if not equals or name.startswith("#"):
            continue
        if len(value) > 1 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        found[name] = value
    return found


def hand_over(found: dict[str, str]) -> None:
    for name in NAMES:
        value = found.get(PREFIX + name) or found.get(name)
        if value:
            os.environ[PREFIX + name] = value
    state = found.get(s2_limiter.STATE_ENV)
    if state:
        os.environ[s2_limiter.STATE_ENV] = state


def share_the_limit(server) -> None:
    """Have each request to Semantic Scholar, a repeated one too, wait for its slot."""
    session = server.semantic_searcher.session
    request = session.request

    def limited(method, url, *args, **kwargs):
        if urlsplit(url).hostname != "api.semanticscholar.org":
            return request(method, url, *args, **kwargs)
        s2_limiter.wait_for_slot()
        response = request(method, url, *args, **kwargs)
        if response.status_code == 429:
            s2_limiter.put_off(s2_limiter.retry_delay(response))
        return response

    session.request = limited


def main(port: str) -> None:
    hand_over(settings(WORKSPACE / ".settings/env"))
    if not os.environ.get(PREFIX + "UNPAYWALL_EMAIL"):
        print("paper-search: Unpaywall is off: .settings/env has no " + PREFIX + "UNPAYWALL_EMAIL", file=sys.stderr)
    os.environ.update({PREFIX + "TRANSPORT": "streamable-http", PREFIX + "HOST": "127.0.0.1", PREFIX + "PORT": port})
    from paper_search_mcp import server

    try:
        share_the_limit(server)
    except AttributeError as error:
        print(f"paper-search: Semantic Scholar's rate limit is not shared: {error}", file=sys.stderr)
    sys.argv = sys.argv[:1]
    server.main()


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "--port":
        sys.exit(__doc__)
    main(sys.argv[2])
