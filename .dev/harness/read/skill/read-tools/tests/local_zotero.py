"""A stand-in for the local API of the Zotero app (Zotero 10), for the tests.

It answers the requests the read scripts make as Zotero's own server does
(`chrome/content/zotero/xpcom/server/server_localAPI.js`): reads need nothing; a write needs the
server's ID and a key Zotero gave; a file goes through its three steps (authorize, the bytes to
`/api/local/uploads/<key>`, register) and ends in a storage folder of the test's own, under the
attachment's key. It holds its library in memory and listens on a free port of 127.0.0.1.
"""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import threading
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse


class LocalZotero:
    def __init__(self, folder: Path, key: str = "the-key-zotero-gave", server_id: str = "SERVERID0001"):
        self.storage = Path(folder) / "storage"
        self.keys = {key}
        self.server_id = server_id
        self.enabled = True        # Zotero's setting that lets other programs talk to it
        self.writes = True         # a Zotero 10 or later, which takes writes
        self.version = 10
        self.items: dict[str, dict] = {}
        self.collections = [{"key": "WAIT", "name": "00-waitlist"}, {"key": "C3DV", "name": "3DV"}]
        self.refuse: dict[str, tuple[int, str]] = {}   # a step ("item", "file", "attachment", "change") Zotero refuses
        self.requests: list[tuple[str, str]] = []
        self.uploads: dict[str, dict] = {}
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler())
        self.address = f"http://127.0.0.1:{self._server.server_port}/api"
        threading.Thread(target=self._server.serve_forever, args=(0.02,), daemon=True).start()

    def close(self):
        self._server.shutdown()
        self._server.server_close()

    # The library.

    def hold(self, key: str, **data) -> dict:
        self.version += 1
        item = {"key": key, "version": self.version, "library": {"type": "user", "id": 7},
                "data": {"key": key, "version": self.version, **data}}
        self.items[key] = item
        return item

    def children(self, key: str) -> list[dict]:
        return [i for i in self.items.values() if i["data"].get("parentItem") == key]

    def trashed(self, item: dict) -> bool:
        parent = self.items.get(item["data"].get("parentItem") or "")
        return bool(item["data"].get("deleted")) or bool(parent and self.trashed(parent))

    # The fields only one kind of item has a place for. Zotero writes another's into Extra.
    ONLY = {"repository": "preprint", "archiveID": "preprint", "proceedingsTitle": "conferencePaper",
            "conferenceName": "conferencePaper", "ISBN": "conferencePaper", "publicationTitle": "journalArticle",
            "issue": "journalArticle", "ISSN": "journalArticle"}

    def replace(self, key: str, whole: dict) -> None:
        # A PUT: the item is what the body says, and a field it does not name is gone.
        item = self.items[key]
        gone = {n: "" for n in item["data"] if n not in whole and n not in ("key", "version", "deleted", "parentItem")}
        self.change(key, {**gone, "deleted": 0, "parentItem": False, **whole})

    def change(self, key: str, fields: dict) -> None:
        # A PATCH: these fields and no other. An empty one is left out of the item's JSON, as
        # Zotero's is. An item taken out of the trash loses the mark that another replaces it.
        item, back = self.items[key], self.items[key]["data"].get("deleted") and not fields.get("deleted", 1)
        self.version += 1
        item["data"].update(fields)
        if len(isbn := str(item["data"].get("ISBN") or "")) == 13:      # Zotero sets the hyphens itself
            item["data"]["ISBN"] = f"{isbn[:3]}-{isbn[3]}-{isbn[4:12]}-{isbn[12]}"
        for name in [n for n, v in item["data"].items() if v in ("", None, False, 0) and n != "version"]:
            del item["data"][name]
        for name in [n for n in item["data"] if self.ONLY.get(n, item["data"].get("itemType")) != item["data"].get("itemType")]:
            item["data"]["extra"] = "\n".join(filter(None, [f"{name}: {item['data'].pop(name)}", item["data"].get("extra")]))
        item["version"] = item["data"]["version"] = self.version
        if back:
            for other in self.items.values():
                marks = (other["data"].get("relations") or {}).get("dc:replaces") or []
                if any(m.endswith(f"/{key}") for m in marks):
                    left = [m for m in marks if not m.endswith(f"/{key}")]
                    other["data"]["relations"] = {"dc:replaces": left} if left else {}
                    other["version"] = other["data"]["version"] = self.version

    def writes_made(self) -> list[tuple[str, str]]:
        return [r for r in self.requests if r[0] != "GET"]

    # The server.

    def _handler(self):
        zotero = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def answer(self, code, body=b"", kind="text/plain", headers=None):
                if isinstance(body, (list, dict)):
                    body, kind = json.dumps(body).encode(), "application/json"
                elif isinstance(body, str):
                    body = body.encode()
                self.send_response(code)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                if zotero.writes:
                    self.send_header("Zotero-Server-ID", zotero.server_id)
                for name, value in (headers or {}).items():
                    self.send_header(name, str(value))
                self.end_headers()
                self.wfile.write(body)

            def body(self) -> bytes:
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))

            def handle_any(self):
                url = urlparse(self.path)
                path, query = url.path, {k: v[-1] for k, v in parse_qs(url.query).items()}
                zotero.requests.append((self.command, path))
                if not zotero.enabled:
                    return self.answer(403, "Local API is not enabled")
                if path.startswith("/api/local/uploads/"):
                    return self.receive(path.rsplit("/", 1)[1])
                if self.command != "GET":
                    given = self.headers.get("Zotero-Server-ID")
                    if not given:
                        return self.answer(428, "Zotero-Server-ID not provided")
                    if given != zotero.server_id:
                        return self.answer(412, "Zotero-Server-ID does not match this server")
                    if not self.headers.get("Zotero-API-Key"):
                        return self.answer(401, "API key required -- POST /api/local/authorize to obtain one")
                    if self.headers.get("Zotero-API-Key") not in zotero.keys:
                        return self.answer(401, "Invalid or expired API key")
                if path == "/api/":
                    return self.answer(200, "Nothing to see here.")
                if path == "/api/users/0/collections":
                    return self.listing([{"key": c["key"], "version": 1, "data": dict(c)} for c in zotero.collections])
                if path in ("/api/users/0/items", "/api/users/0/items/top"):
                    if self.command == "POST":
                        return self.create()
                    found = [i for i in zotero.items.values()
                             if (path.endswith("/items") or not i["data"].get("parentItem")) and not zotero.trashed(i)]
                    since = int(query.get("since") or 0)
                    return self.listing([i for i in found if i["version"] > since], query)
                match = re.fullmatch(r"/api/users/0/items/(\w+)(/children|/file|/file/view/url)?", path)
                if not match or match[1] not in zotero.items:
                    return self.answer(404, "Not found")
                item = zotero.items[match[1]]
                if match[2] == "/children":   # no annotations: Zotero does not list them under their PDF
                    return self.listing([i for i in zotero.children(match[1]) if i["data"].get("itemType") != "annotation"])
                if match[2] == "/file":
                    return self.file(item)
                if match[2] == "/file/view/url":
                    stored = zotero.storage / item["key"] / str(item["data"].get("filename"))
                    return self.answer(200, stored.as_uri()) if stored.is_file() else self.answer(404, "Not found")
                if self.command in ("PATCH", "PUT"):
                    fields = json.loads(self.body())
                    if "change" in zotero.refuse:
                        return self.answer(*zotero.refuse["change"])
                    if int(self.headers.get("If-Unmodified-Since-Version") or 0) < item["version"]:
                        return self.answer(412, "item has been modified since specified version")
                    (zotero.change if self.command == "PATCH" else zotero.replace)(match[1], fields)
                    return self.answer(204, headers={"Last-Modified-Version": zotero.version})
                if self.command == "DELETE":
                    if self.headers.get("If-Unmodified-Since-Version") != str(item["version"]):
                        return self.answer(412, "item has been modified since specified version")
                    for gone in [match[1], *(c["key"] for c in zotero.children(match[1]))]:
                        zotero.items.pop(gone)
                    zotero.version += 1
                    return self.answer(204, headers={"Last-Modified-Version": zotero.version})
                return self.answer(200, item)

            def listing(self, found, query=None):
                if query and query.get("limit"):
                    found = found[:int(query["limit"])]
                return self.answer(200, found, headers={"Total-Results": len(found),
                                                        "Last-Modified-Version": zotero.version})

            def create(self):
                try:
                    body = json.loads(self.body() or b"null")
                except ValueError:
                    return self.answer(400, "Invalid JSON")
                if not isinstance(body, list):
                    return self.answer(400, "Uploaded data must be a JSON array")
                if not body:
                    return self.answer(400, "No items provided")
                done = {"successful": {}, "success": {}, "unchanged": {}, "failed": {}}
                for n, entry in enumerate(body):
                    step = "attachment" if entry.get("itemType") == "attachment" else "item"
                    if step in zotero.refuse:
                        code, message = zotero.refuse[step]
                        done["failed"][str(n)] = {"key": entry.get("key", ""), "code": code, "message": message}
                        continue
                    key = entry.pop("key", None) or secrets.token_hex(4).upper()
                    entry.pop("version", None)
                    item = zotero.hold(key, **entry)
                    done["successful"][str(n)] = item
                    done["success"][str(n)] = key
                return self.answer(200, done, headers={"Last-Modified-Version": zotero.version})

            def file(self, item):
                if "file" in zotero.refuse:
                    return self.answer(*zotero.refuse["file"])
                form = {k: v[-1] for k, v in parse_qs(self.body().decode()).items()}
                if "upload" in form:
                    upload = zotero.uploads.pop(form["upload"], None)
                    if not upload or not upload.get("bytes"):
                        return self.answer(400, "Invalid or expired upload key")
                    folder = zotero.storage / item["key"]
                    folder.mkdir(parents=True, exist_ok=True)
                    (folder / upload["filename"]).write_bytes(upload["bytes"])
                    zotero.version += 1
                    item["version"] = item["data"]["version"] = zotero.version
                    item["data"].update(filename=upload["filename"], md5=upload["md5"], mtime=int(upload["mtime"]),
                                        contentType=upload["contentType"])
                    return self.answer(204, headers={"Last-Modified-Version": zotero.version})
                upload_key = secrets.token_hex(16)
                zotero.uploads[upload_key] = dict(form)
                host = self.headers.get("Host")
                return self.answer(200, {"url": f"http://{host}/api/local/uploads/{upload_key}",
                                         "uploadKey": upload_key, "params": {"key": form["md5"]}})

            def receive(self, upload_key):
                upload = zotero.uploads.get(upload_key)
                if not upload:
                    return self.answer(404, "Unknown or expired upload key")
                head = f"Content-Type: {self.headers.get('Content-Type')}\r\n\r\n".encode()
                message = BytesParser(policy=HTTP).parsebytes(head + self.body())
                part = next((p for p in message.iter_parts() if p.get_param("name", header="content-disposition") == "file"), None)
                data = part.get_payload(decode=True) if part else b""
                if hashlib.md5(data).hexdigest() != upload["md5"]:
                    zotero.uploads.pop(upload_key)
                    return self.answer(400, "File MD5 does not match expected")
                upload["bytes"] = data
                return self.answer(201)

            do_GET = do_POST = do_DELETE = do_PUT = do_PATCH = handle_any

        return Handler
