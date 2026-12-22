"""Fetch new Gmail subscription messages read-only and stage their next watermark."""

from __future__ import annotations

import argparse
import datetime as dt
import email
import email.policy
import imaplib
import json
import os
import re
import socket
import ssl
import stat
import sys
import hashlib
import tempfile

if __package__:
    from . import locks, paths
else:
    import locks
    import paths
from typing import Any

from imaplib import IMAP4
from pathlib import Path


DEFAULTS = {
    "mailbox": "[Gmail]/All Mail",
    "sender": "scholaralerts-noreply@google.com",
    "days": 30,
    "host": "imap.gmail.com",
    "port": 993,
    "ssl": True,
}
LOCAL_HOSTS = ("127.0.0.1", "localhost")
EXIT_USAGE = 2
EXIT_MISSING = 3
EXIT_UNSAFE = 4
EXIT_REFUSED = 5
EXIT_FETCH = 6
MANIFEST = "manifest.json"
WATERMARK_NEXT = "watermark.next.json"
TIMEOUT_S = 60


class Refused(Exception):
    """The credentials cannot be used or the server turned the client away."""

    def __init__(self, code: int, line: str) -> None:
        super().__init__(line)
        self.code = code
        self.line = line


def connect(creds: dict) -> imaplib.IMAP4:
    """Logs in and returns the connection.

    Raises:
        Refused: 5 the connection or the login failed.
    """
    try:
        if creds["ssl"]:
            conn = imaplib.IMAP4_SSL(
                creds["host"],
                int(creds["port"]),
                ssl_context=ssl.create_default_context(),
                timeout=TIMEOUT_S,
            )
        else:
            conn = imaplib.IMAP4(creds["host"], int(creds["port"]), timeout=TIMEOUT_S)
    except (OSError, imaplib.IMAP4.error, socket.timeout) as e:
        raise Refused(
            EXIT_REFUSED, f"CONNECT_FAILED: {creds['host']}:{creds['port']}: {e}"
        ) from None
    try:
        conn.login(creds["user"], creds["app_password"])
    except imaplib.IMAP4.error as e:
        raise Refused(EXIT_REFUSED, "LOGIN_FAILED: authentication failed") from None
    return conn


def manifest_entry(uid: int, raw: bytes, file: str) -> dict:
    """Returns the manifest row of one message: its file, uid, date, subject, message id."""
    msg = email.message_from_bytes(raw, policy=email.policy.default)
    return {
        "file": file,
        "uid": uid,
        "date": str(msg.get("Date") or ""),
        "subject": str(msg.get("Subject") or ""),
        "message_id": str(msg.get("Message-ID") or ""),
    }


def _quote(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        name = Path(handle.name)
        try:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            handle.close()
            os.replace(name, path)
        finally:
            handle.close()  # Windows removes no open file
            name.unlink(missing_ok=True)


def _encode(data):
    return json.dumps(data, sort_keys=True, ensure_ascii=False).encode()


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _load_stage(path):
    stage = json.loads(path.read_bytes())
    manifest = path.with_name(MANIFEST).read_bytes()
    if _digest(manifest) != stage["run_id"]:
        raise ValueError("Manifest does not match the staged run")
    record = json.loads(manifest)
    if record["prior"] != stage["prior"] or record["next"] != stage["next"]:
        raise ValueError("Manifest and proposed cursor differ")
    return stage


def load_credentials(path: Path) -> dict:
    # Read master's Gmail configuration under .settings. Keep account secrets out of reports.
    try:
        st = os.stat(path)
    except FileNotFoundError:
        raise Refused(
            EXIT_MISSING,
            f"CREDENTIALS_MISSING: create {path} (mode 600) with user and app_password",
        ) from None
    # Windows has neither an owner's number nor these modes: a home folder is closed to others there.
    if os.name != "nt" and st.st_uid != os.getuid():
        raise Refused(EXIT_UNSAFE, f"CREDENTIALS_UNSAFE: {path} is not owned by you")
    if os.name != "nt" and stat.S_IMODE(st.st_mode) & 0o077:
        raise Refused(
            EXIT_UNSAFE,
            f"CREDENTIALS_UNSAFE: {path} is readable by others; chmod 600 it",
        )
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise Refused(
            EXIT_UNSAFE, f"CREDENTIALS_UNSAFE: {path}: not JSON: {e}"
        ) from None
    if not isinstance(raw, dict) or not all(
        isinstance(raw.get(k), str) and raw[k] for k in ("user", "app_password")
    ):
        raise Refused(
            EXIT_UNSAFE, f"CREDENTIALS_UNSAFE: {path} needs user and app_password"
        )
    creds = {**DEFAULTS, **raw}
    if not creds["ssl"] and creds["host"] not in LOCAL_HOSTS:
        raise Refused(
            EXIT_UNSAFE,
            "CREDENTIALS_UNSAFE: ssl may be off only for a server on this machine",
        )
    return creds


def read_watermark(path: Path) -> dict | None:
    # Load the last acknowledged UID and UIDVALIDITY for this account and mailbox.
    if not path.exists():
        return None
    data = json.loads(path.read_bytes())
    if not isinstance(data, dict) or not all(type(data.get(k)) is int and data[k] >= 0 for k in ("uidvalidity", "last_uid")):
        raise ValueError("Invalid saved watermark")
    return data


def examine(conn: IMAP4, mailbox: str) -> int:
    # Open the mailbox read-only (EXAMINE) and get its UIDVALIDITY; fail if unknown.
    typ, _ = conn.select(_quote(mailbox), readonly=True)
    if typ != "OK":
        raise Refused(EXIT_REFUSED, f"MAILBOX_FAILED: {mailbox}: {typ}")
    typ, data = conn.response("UIDVALIDITY")
    try:
        return int(data[0])
    except (TypeError, ValueError, IndexError):
        raise Refused(
            EXIT_REFUSED, f"MAILBOX_FAILED: {mailbox}: no UIDVALIDITY"
        ) from None


def search(conn: IMAP4, creds: dict, watermark: dict | None,
           uidvalidity: int) -> tuple[list[int], str]:
    # UID SEARCH all configured subscription senders. For a matching mailbox epoch take
    # only UIDs strictly above last_uid. Otherwise use the configured first-run lookback.
    # Union and sort UIDs from every alert subscription before fetching.
    senders = creds.get("senders", creds["sender"])
    if isinstance(senders, str):
        senders = [senders]
    if not isinstance(senders, list) or not senders or not all(isinstance(s, str) and s.strip() for s in senders):
        raise ValueError("Expected subscription sender addresses")
    matching = watermark and watermark.get("account") == creds["user"] and watermark.get("mailbox") == creds["mailbox"] and watermark["uidvalidity"] == uidvalidity
    floor = watermark["last_uid"] if matching else 0
    since = (dt.date.today() - dt.timedelta(days=int(creds["days"]))).strftime("%d-%b-%Y")
    criteria = ("UID", f"{floor + 1}:*") if matching else ("SINCE", since)
    uids = set()
    for sender in senders:
        typ, data = conn.uid("SEARCH", None, *criteria, "FROM", _quote(sender))
        if typ != "OK":
            raise Refused(EXIT_FETCH, "Subscription search failed")
        uids.update(int(uid) for uid in (data[0] or b"").split())
    return sorted(uid for uid in uids if uid > floor), " ".join(criteria)


def fetch_message(conn: IMAP4, uid: int) -> bytes:
    # Fetch by UID with BODY.PEEK[] so reading leaves the Seen flag untouched.
    typ, data = conn.uid("FETCH", str(uid), "(BODY.PEEK[])")
    if typ != "OK" or not data or not isinstance(data[0], tuple):
        raise Refused(EXIT_FETCH, f"FETCH_FAILED: uid {uid}: {typ}")
    return data[0][1]


def run(credentials: Path, state: Path, out: Path, days: int | None) -> dict:
    # Authenticate, examine, search and stage every new message in the run directory.
    # Write its manifest and watermark.next.json only after every expected UID was fetched;
    # preserve UIDVALIDITY and last_uid for empty runs. Log out, including on errors.
    # The worker passes the manifest to google_scholar_readlist_extract.py, files its one
    # batch for this run and commits the next watermark only after acknowledgement. A failed
    # fetch, extraction or filing reuses the original watermark and run identity on retry.
    creds = load_credentials(credentials)
    if days is not None:
        creds["days"] = days
    with locks.folder(out, 0o700):
        prior = read_watermark(state)
        staged = out / WATERMARK_NEXT
        if staged.exists():
            stage = _load_stage(staged)
            same_mailbox = (creds["user"], creds["mailbox"]) == (stage["next"]["account"], stage["next"]["mailbox"])
            if not same_mailbox or prior not in (stage["prior"], stage["next"]):
                raise ValueError("Run directory belongs to another mail check")
            return stage["summary"]
        conn = connect(creds)
        try:
            epoch = examine(conn, creds["mailbox"])
            uids, how = search(conn, creds, prior, epoch)
            messages = []
            for uid in uids:
                raw = fetch_message(conn, uid)
                name = f"{uid}.eml"
                _write(out / name, raw)
                entry = manifest_entry(uid, raw, name)
                messages.append({**entry, "sha256": _digest(raw)})
        finally:
            try:
                conn.logout()
            except (OSError, imaplib.IMAP4.error):
                pass
        cursor = {"account": creds["user"], "mailbox": creds["mailbox"], "uidvalidity": epoch}
        initial = prior["last_uid"] if prior and all(prior.get(k) == v for k, v in cursor.items()) else 0
        cursor["last_uid"] = max(uids, default=initial)
        manifest = _encode({"prior": prior, "next": cursor, "messages": messages})
        run_id = _digest(manifest)
        summary = {"fetched": len(messages), "search": how, "run_id": run_id, "manifest": str(out / MANIFEST)}
        _write(out / MANIFEST, manifest)
        _write(staged, _encode({"prior": prior, "next": cursor, "run_id": run_id, "summary": summary}))
        return summary


def commit_watermark(state: Path, staged: Path, receipt: dict) -> None:
    # Match the Console's acknowledgement (including an empty run) to this staged manifest,
    # account, mailbox, prior cursor and epoch. Atomically advance once; reject stale receipts.
    stage = _load_stage(staged)
    if receipt.get("run_id") != stage["run_id"] or receipt.get("filed") is not True:
        raise ValueError("Expected filing acknowledgement for this run")
    with locks.folder(state.parent, 0o700):
        prior = read_watermark(state)
        if prior == stage["next"]:
            return
        if prior != stage["prior"]:
            raise ValueError("Stale mail watermark")
        _write(state, _encode(stage["next"]))


def main(argv: list[str] | None = None) -> int:
    # Fetch with credentials, state and staging paths, or commit a filed run's watermark.
    # Emit counts and manifest location. Leave mailbox flags and contents untouched.
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--credentials", type=Path, default=paths.GMAIL)
    parser.add_argument("--state", type=Path, default=paths.SCHOLAR_STATE)
    parser.add_argument("--out", type=Path, required=True, help="a separate directory per run")
    parser.add_argument("--days", type=int)
    parser.add_argument("--receipt", type=Path, help='commit after filing, using JSON with run_id and filed=true')
    args = parser.parse_args(argv)
    try:
        if args.receipt:
            commit_watermark(args.state, args.out / WATERMARK_NEXT, json.loads(args.receipt.read_bytes()))
        else:
            print(json.dumps(run(args.credentials, args.state, args.out, args.days)))
    except Refused as exc:
        parser.exit(exc.code, exc.line + "\n")
    except (OSError, ValueError, KeyError, imaplib.IMAP4.error) as exc:
        parser.exit(1, f"{exc}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
