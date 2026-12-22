"""Master's Zotero through the Zotero app on this machine: its local API, Zotero 10 or later.

A PDF written this way lies in Zotero's own storage folder, as a PDF added in the app does, and
no online storage of zotero.org stands in its way. Reading needs nothing. Writing needs the key
Zotero gives when master chooses "Always Allow" in its dialog. The dialog is asked for by the
workspace's Zotero MCP server (its tool `zotero_authorize_local_writes`), which keeps the key in
its own file, `paths.ZOTERO_WRITE_KEY`: the scripts take it from there, and never copy or print
it. So master allows writes once, for the session's `zotero` tools and these scripts together.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import urlparse
from urllib.request import url2pathname

if __package__:
    from . import paths
else:
    import paths

if TYPE_CHECKING:
    from pyzotero.zotero import Zotero

ALLOW = ('allow writes in Zotero: with Zotero open, have the zotero tool zotero_authorize_local_writes '
         'ask, and choose "Always Allow" in Zotero\'s dialog within a minute, while the tool waits')
AGAIN = ALLOW.replace("allow writes", "allow writes again", 1)


def said(exc: BaseException) -> str:
    # Zotero's own words out of a refusal, in one line: pyzotero's message holds the code and
    # Zotero's answer on lines of their own; any other error is said as it is.
    text = str(exc).strip()
    code, answer = re.search(r"^Code: (\d+)$", text, re.M), re.search(r"^Response: (.*)$", text, re.M)
    if code and answer:
        return f"Zotero answered {code[1]}: {answer[1].strip()}"
    return " ".join(text.split()) or type(exc).__name__


def refused(what: str, answer: dict | list) -> str:
    # What Zotero refused, with Zotero's own words where its answer holds them: the `failed`
    # of a write ({"0": {"code", "message"}}), or the `failure` of an upload.
    entries = list(answer.values()) if isinstance(answer, dict) else list(answer)
    words = "; ".join(w for w in (" ".join(str(e.get("message") or e.get("error") or "").split())
                                  for e in entries if isinstance(e, dict)) if w)
    return what + (f": {words}" if words else "")


def _saved_key() -> tuple[str | None, str | None]:
    # The key Zotero gave for good ("Always Allow") and the Zotero database it is for. A key for
    # one write ("Allow") is none here: a survey makes several writes.
    try:
        section = json.loads(paths.ZOTERO_WRITE_KEY.read_text(encoding="utf-8")).get("local_api")
    except (OSError, ValueError, AttributeError):
        return None, None
    if not isinstance(section, dict) or not section.get("key") or section.get("remember") is not True:
        return None, None
    return str(section["key"]), section.get("server_id")


def connect() -> tuple[Zotero, str | None]:
    # A client of the Zotero app that reads, and writes where Zotero lets it, with what stops it
    # writing as one line for master (None when nothing does). A Zotero that cannot be read at
    # all stops here (ValueError). Whether the key holds is asked of Zotero with a write of
    # nothing: it checks the key, then refuses the empty list; nothing is written.
    import httpx2
    from pyzotero import zotero

    zot = zotero.Zotero(library_id="0", library_type="user", local=True)
    zot.endpoint = paths.ZOTERO_APP.rstrip("/")
    try:
        answer = zot.client.get(f"{zot.endpoint}/")
    except httpx2.TransportError as exc:
        raise ValueError(f"start Zotero: nothing answers at {urlparse(zot.endpoint).netloc}") from exc
    if answer.status_code == 403:
        raise ValueError("turn on Zotero's local API: in Zotero's settings, Advanced, \"Allow other "
                         "applications on this computer to communicate with Zotero\"")
    if answer.status_code != 200:
        raise ValueError(f"Zotero answered {answer.status_code}: {' '.join(answer.text.split())}")
    server = answer.headers.get("zotero-server-id")
    if not server:
        return zot, "update Zotero to version 10 or later: this one takes no writes from other programs"
    zot.server_id = server
    key, given_by = _saved_key()
    if not key:
        return zot, ALLOW
    if given_by and given_by != server:
        return zot, f"{AGAIN}: the saved key is for another Zotero database"
    answer = zot.client.post(f"{zot.endpoint}/users/0/items", json=[], headers={
        "Zotero-API-Version": "3", "Zotero-Server-ID": server, "Zotero-API-Key": key})
    words = " ".join(answer.text.split())
    if answer.status_code == 400:
        zot.local_api_key = key
        return zot, None
    if answer.status_code == 401:
        return zot, f"{AGAIN}: Zotero refuses the saved key ({words})"
    return zot, f"Zotero refuses writes: it answered {answer.status_code}: {words}"


def stored_file(zot: Zotero, key: str) -> Path | None:
    # The file an attachment holds in Zotero's storage folder, where Zotero itself says it lies;
    # None when it holds none there.
    try:
        answer = zot.client.get(f"{zot.endpoint}/users/0/items/{key}/file/view/url")
    except Exception:
        return None
    if answer.status_code != 200 or not answer.text.startswith("file://"):
        return None
    path = Path(url2pathname(urlparse(answer.text.strip()).path))
    return path if path.is_file() else None
