"""The agents' side of the Console: one call of the papers service per command.

The agent of a job takes it, says its progress, previews, files and reports; the coordinator
looks at what waits for it (`lines`), makes a job master asked for in its session (`ask`), and
looks at a job. Each command answers the job (or the jobs, the kinds, the look) as the service
answered it, as JSON on standard output, and exits 0. A refusal prints the service's own words on
standard error and its answer on standard output, and exits 1; so does a service that does not
answer. A wrong use exits 2. The service is CORTEX_PAPERS_URL, else http://127.0.0.1:46601.
Standard library only.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import ProxyHandler, Request, build_opener

DEFAULT_URL = "http://127.0.0.1:46601"
COORDINATOR = "coordinator"  # the coordinator of a project calls as <project>/coordinator
TIMEOUT = 60
BATCH_ROWS = 500  # the service takes at most this many candidates in one call


class Refused(Exception):
    """The service refused, or did not answer: its words, and its answer where it gave one."""

    def __init__(self, words: str, answer: object = None):
        super().__init__(words)
        self.words = words
        self.answer = answer


class Usage(Exception):
    """A file or a value the command cannot use."""


def call(url: str, method: str, route: str, body: object = None) -> object:
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    request = Request(url.rstrip("/") + route, data=data, method=method)
    if data is not None:
        request.add_header("Content-Type", "application/json")
    # No proxy: the service is on this machine. No Origin: the work route refuses pages.
    opener = build_opener(ProxyHandler({}))
    try:
        with opener.open(request, timeout=TIMEOUT) as response:
            return json.loads(response.read() or b"null")
    except HTTPError as error:
        raw = error.read()
        try:
            answer = json.loads(raw)
        except ValueError:
            raise Refused(f"HTTP {error.code}: {raw.decode(errors='replace').strip() or error.reason}") from None
        words = answer.get("error", {}).get("message") if isinstance(answer, dict) else None
        raise Refused(words or f"HTTP {error.code}", answer) from None
    except (URLError, OSError) as error:
        reason = getattr(error, "reason", error)
        raise Refused(f"the papers service at {url} does not answer: {reason}") from None
    except ValueError:
        raise Refused(f"the papers service at {url} answered no JSON") from None


def read_json(path: Path) -> object:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except OSError as error:
        raise Usage(f"{path}: {error.strerror or error}") from None
    except ValueError as error:
        raise Usage(f"{path} holds no JSON: {error}") from None


def text_of(value: str) -> str:
    return sys.stdin.read() if value == "-" else value


def write_json(path: Path, value: object) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def preview_rows(doc: object) -> list[dict]:
    """The preview's rows, {id, text, link?}, from what a script wrote.

    Takes the service's own rows, the rows a script writes for the command panel (`--rows-out`:
    id, title, change, class, detail), or an import's preview (`import_candidates.py --preview`:
    `{"items": [...]}`, one row per candidate, its id the candidate's).
    """
    rows = doc
    if isinstance(doc, dict):
        for name in ("rows", "items", "preview"):
            if isinstance(doc.get(name), list):
                rows = doc[name]
                break
        else:
            raise Usage("the rows file is a list of rows, or an object with rows, items or preview")
    if not isinstance(rows, list):
        raise Usage("the rows file is a list of rows, or an object with rows, items or preview")
    out = []
    for n, row in enumerate(rows):
        if not isinstance(row, dict):
            raise Usage(f"row {n} is no object")
        if "candidate" in row and "status" in row:
            out.append(import_row(row))
            continue
        ident = row.get("id")
        if ident is None or str(ident).strip() == "":
            raise Usage(f"row {n} has no id")
        if isinstance(row.get("text"), str):
            text = row["text"]
        elif isinstance(row.get("title"), str) or isinstance(row.get("change"), str):
            text = ": ".join(part for part in (row.get("title"), row.get("change")) if part)
            if row.get("class"):
                text += f" ({row['class']})"
            if row.get("detail"):
                text += f" · {row['detail']}"
        else:
            raise Usage(f"row {n} has no text, title or change")
        entry = {"id": str(ident), "text": text}
        if isinstance(row.get("link"), str) and row["link"]:
            entry["link"] = row["link"]
        out.append(entry)
    return out


def import_row(item: dict) -> dict:
    title = item.get("title") or "(no title)"
    status = item["status"]
    if status == "create":
        text = f"{title}: create in Zotero"
        if item.get("pdf_url"):
            text += ", with its PDF"
        else:
            text += ", no PDF found"
    elif status == "exists":
        text = f"{title}: already in Zotero as {item.get('item_key', '?')}"
    else:
        text = f"{title}: {status}" + (f" ({item['why']})" if item.get("why") else "")
    entry = {"id": str(item["candidate"]), "text": text}
    link = (item.get("item") or {}).get("url") if isinstance(item.get("item"), dict) else None
    if link:
        entry["link"] = link
    return entry


def receipts(doc: object) -> list[dict]:
    """The receipts, {candidate, key}, from a list of them or from `import_candidates.py --apply`.

    Of an apply's items, those written (`imported`) and those Zotero already held (`exists`)
    are receipts; a row skipped or incomplete is none.
    """
    rows = doc.get("items") if isinstance(doc, dict) else doc
    if not isinstance(rows, list):
        raise Usage("the receipts file is a list of {candidate, key}, or an apply's {items}")
    out = []
    for n, row in enumerate(rows):
        if not isinstance(row, dict) or "candidate" not in row:
            raise Usage(f"receipt {n} names no candidate")
        if "key" in row:
            out.append({"candidate": row["candidate"], "key": row["key"]})
        elif row.get("status") in ("imported", "exists") and row.get("item_key"):
            out.append({"candidate": row["candidate"], "key": row["item_key"]})
    return out


def standing_approval(answer: dict) -> dict | None:
    decision = answer.get("decision") if isinstance(answer, dict) else None
    if isinstance(decision, dict) and decision.get("decision") == "approved":
        return decision
    return None


def save_outputs(args: argparse.Namespace, answer: object) -> None:
    approval = standing_approval(answer)
    if getattr(args, "selected_out", None):
        write_json(args.selected_out, list(approval["rows"]) if approval else [])
    if getattr(args, "candidates_out", None):
        rows = (answer.get("candidates") if isinstance(answer, dict) else None) or []
        if approval:
            ticked = set(approval["rows"])
            rows = [row for row in rows if str(row.get("id")) in ticked]
        write_json(args.candidates_out, {"candidates": rows})


def work(args: argparse.Namespace, **fields: object) -> object:
    body = {"agent": args.agent, **fields}
    return call(args.url, "POST", f"/v1/papers/jobs/{args.job}/work", body)


def project_of(args: argparse.Namespace) -> str:
    project = args.project or (args.agent or "").partition("/")[0]
    if not project:
        raise Usage(f"{args.command} needs --project, or --agent <project>/<name>")
    return project


def job_input(args: argparse.Namespace) -> dict:
    """A new job's input: a JSON object from --input, from --input-file, or {} with neither."""
    if args.input is not None and args.input_file is not None:
        raise Usage("ask takes --input or --input-file, not both")
    if args.input_file is not None:
        doc = read_json(args.input_file)
    elif args.input is not None:
        try:
            doc = json.loads(text_of(args.input))
        except ValueError as error:
            raise Usage(f"--input holds no JSON: {error}") from None
    else:
        doc = {}
    if not isinstance(doc, dict):
        raise Usage("a job's input is a JSON object, such as {\"guidance\": \"...\"}")
    return doc


def run(args: argparse.Namespace) -> object:
    command = args.command
    if command == "kinds":
        return call(args.url, "GET", "/v1/papers/job-kinds")
    if command == "open":
        return call(args.url, "GET", f"/v1/papers/projects/{quote(project_of(args), safe='')}/jobs?state=open")
    if command == "lines":
        project = project_of(args)
        return call(args.url, "POST", f"/v1/papers/projects/{quote(project, safe='')}/look",
                    {"agent": f"{project}/{COORDINATOR}"})
    if command == "ask":
        project = project_of(args)
        body = {"kind": args.kind, "input": job_input(args), "agent": args.agent or f"{project}/{COORDINATOR}"}
        return call(args.url, "POST", f"/v1/papers/projects/{quote(project, safe='')}/jobs", body)
    if command == "look":
        answer = work(args)
    elif command == "take":
        answer = work(args, state="running", takeover=True) if args.over else work(args, state="running")
    elif command == "line":
        answer = work(args, line=text_of(args.text))
    elif command == "preview":
        answer = work(args, state="waiting", preview=preview_rows(read_json(args.rows)))
    elif command == "batch":
        answer = file_batch(args)
    elif command == "imported":
        fields = {"imported": receipts(read_json(args.file))}
        if args.line is not None:
            fields["line"] = text_of(args.line)
        answer = work(args, **fields)
    elif command == "report":
        answer = report(args)
    else:  # argparse names every command
        raise Usage(f"no command {command}")
    save_outputs(args, answer)
    return answer


def file_batch(args: argparse.Namespace) -> object:
    doc = read_json(args.file)
    if isinstance(doc, list):
        doc = {"queries": [], "candidates": doc}
    if not isinstance(doc, dict) or not isinstance(doc.get("candidates"), list):
        raise Usage("the batch file is {queries, candidates}, as the finders print it, or a list of candidates")
    queries = doc.get("queries") or []
    if not isinstance(queries, list) or not all(isinstance(q, str) for q in queries):
        raise Usage("the batch's queries are a list of texts")
    rows = doc["candidates"]
    # The service takes 500 rows a call: the queries go with the first, done with the last.
    chunks = [rows[i:i + BATCH_ROWS] for i in range(0, len(rows), BATCH_ROWS)] or [[]]
    answer = None
    for n, chunk in enumerate(chunks):
        batch: dict = {"candidates": chunk}
        if n == 0 and queries:
            batch["queries"] = queries
        if args.done and n == len(chunks) - 1:
            batch["done"] = True
        fields: dict = {"batch": batch}
        if n == len(chunks) - 1 and args.line is not None:
            fields["line"] = text_of(args.line)
        answer = work(args, **fields)
    return answer


def report(args: argparse.Namespace) -> object:
    if args.text is None and args.text_file is None:
        raise Usage("report needs --text or --text-file")
    if args.text is not None:
        text = text_of(args.text)
    else:
        try:
            text = Path(args.text_file).read_text(encoding="utf-8")
        except OSError as error:
            raise Usage(f"{args.text_file}: {error.strerror or error}") from None
    links = []
    for link in args.link:
        label, sep, url = link.partition("=")
        if not sep or not label.strip() or not url.strip():
            raise Usage(f"--link is LABEL=URL, not {link!r}")
        links.append({"label": label.strip(), "url": url.strip()})
    body = {"report": {"text": text, "links": links, "failed": list(args.failure)}}
    if not args.stopped:
        body["state"] = "failed" if args.failed else "done"
    return work(args, **body)


def parser() -> argparse.ArgumentParser:
    top = argparse.ArgumentParser(prog="console.py", description=__doc__,
                                  formatter_class=argparse.RawDescriptionHelpFormatter)
    top.add_argument("--url", default=os.environ.get("CORTEX_PAPERS_URL") or DEFAULT_URL,
                     help="the papers service (default: CORTEX_PAPERS_URL, else %(default)s)")
    commands = top.add_subparsers(dest="command", required=True)

    def command(name: str, help: str, job: bool = True) -> argparse.ArgumentParser:
        sub = commands.add_parser(name, help=help, description=help)
        if job:
            sub.add_argument("--job", type=int, required=True, help="the job's number")
            sub.add_argument("--agent", required=True,
                             help="your agent id, <project>/<name>: the name the coordinator gave you, such as library/j-12 "
                                  "(the coordinator itself is <project>/coordinator)")
        return sub

    command("kinds", "The kinds of job, each with its title, what its agent does and the fields of its input.", job=False)

    sub = command("open", "The project's open jobs (asked, running or waiting), newest first.", job=False)
    sub.add_argument("--project", help="the project")
    sub.add_argument("--agent", help="your agent id; its project is taken when --project is left out")

    sub = command("lines", "The coordinator's look: the project's open jobs, and the lines that waited for a coordinator, "
                           "which this call takes (they are not sent again).", job=False)
    sub.add_argument("--project", required=True, help="the project you coordinate")
    sub.set_defaults(agent=None)

    sub = command("ask", "Make a job master asked for in the coordinator's session; it shows in the Console as asked.", job=False)
    sub.add_argument("--project", help="the project")
    sub.add_argument("--kind", required=True, help="the job's kind, as `kinds` lists them")
    sub.add_argument("--input", help="the job's input, a JSON object; - reads it from standard input (default: {})")
    sub.add_argument("--input-file", type=Path, help="the job's input, from a file")
    sub.add_argument("--agent", help="who makes it, <project>/<name> (default: <project>/coordinator)")

    sub = command("look", "The job as it is: what you do next, master's standing decision, an import's rows.")
    sub.add_argument("--selected-out", type=Path, help="write the rows master approved, a JSON list of ids ([] when none stands)")
    sub.add_argument("--candidates-out", type=Path,
                     help="an import: write its rows as {candidates}; with an approval standing, only the approved")

    sub = command("take", "Take the job (state running).")
    sub.add_argument("--over", action="store_true",
                     help="take a running job from the agent that holds it: only on the coordinator's word that that agent is gone")
    sub.add_argument("--candidates-out", type=Path, help="an import: write its rows as {candidates}")

    sub = command("line", "Say the job's progress in one line.")
    sub.add_argument("--text", required=True, help="the line; - reads it from standard input")

    sub = command("preview", "Send the preview of every write and wait for master's decision (state waiting).")
    sub.add_argument("--rows", type=Path, required=True,
                     help="the rows: {id, text, link?}, a script's --rows-out, or an import's --preview")

    sub = command("batch", "File a finder's candidates (search, mail check).")
    sub.add_argument("--file", type=Path, required=True, help="the batch, {queries, candidates}, as the finder printed it")
    sub.add_argument("--done", action="store_true", help="the run's last batch: file the run")
    sub.add_argument("--line", help="the job's line after it; - reads it from standard input")

    sub = command("imported", "Report the rows an import wrote, as soon as they are written.")
    sub.add_argument("--file", type=Path, required=True, help="[{candidate, key}], or import_candidates.py --apply's answer")
    sub.add_argument("--line", help="the job's line after it; - reads it from standard input")

    sub = command("report", "End the job with its report (done, or failed); or, stopped, hand in what was written.")
    sub.add_argument("--text", help="what happened; - reads it from standard input")
    sub.add_argument("--text-file", type=Path, help="what happened, from a file")
    sub.add_argument("--failed", action="store_true", help="end the job as failed")
    sub.add_argument("--stopped", action="store_true", help="master stopped the job: the one report of what was written, no state")
    sub.add_argument("--link", action="append", default=[], metavar="LABEL=URL", help="a link of the report (repeatable)")
    sub.add_argument("--failure", action="append", default=[], metavar="TEXT", help="one thing that failed (repeatable)")
    return top


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdin, sys.stdout, sys.stderr):  # a pipe on Windows takes the system's code page
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    args = parser().parse_args(argv)
    if getattr(args, "failed", False) and getattr(args, "stopped", False):
        parser().error("--failed and --stopped exclude each other: a stopped job's report has no state")
    try:
        answer = run(args)
    except Usage as error:
        print(f"console.py {args.command}: {error}", file=sys.stderr)
        return 2
    except Refused as error:
        print(error.words, file=sys.stderr)
        if error.answer is not None:
            print(json.dumps(error.answer, ensure_ascii=False, indent=1))
        return 1
    print(json.dumps(answer, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
