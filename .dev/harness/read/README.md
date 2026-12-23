# read

The read harness: what Cortex needs to read papers, write math chapters, teach lessons and keep
the library. It holds two roles (`agents/`), three rules (`rules/`) and the skills with their
scripts (`skill/`). Its command is `/cortex-read`, the coordinator's playbook, in
`.claude/skills/cortex-read/SKILL.md`.

## What it is now

Read work runs on the hub, like develop work. Master types `/cortex-read` in a session at the
workspace's top; that session is the coordinator. All read work lies in one ordinary project,
`library` (`01-projects/library`):

```
01-projects/library/openspec/
├── papers/<citekey>.md              one read per paper: its own file
├── changes/read-<citekey>/records/survey.md   the survey of that read: evidence, never reviewed
├── math/<category>/<Chapter>.md     a math chapter, written at its final place
└── learn/<topic>/                   goal.md, index.md, the chapters (<nn>-<idea>.md)
```

1. Master asks for a piece of work: a paper's read, a math chapter, a level of a lesson.
2. The coordinator makes a worktree for it (`read-<citekey>`, `math-<topic>`, `learn-<topic>`)
   and starts an agent of the type master wants in it: Claude Code, Codex or Antigravity.
3. That agent, the reader, writes the doc, has it checked and puts it in review. A paper's read
   and a math chapter are checked by a script; every doc of a lesson by an agent of another type.
   A paper is surveyed before it is read: the reader opens the works around it, and adds those
   its read uses to Zotero's collection `00-waitlist`.
4. Master comments or approves on the hub's page and presses Send. The hub wakes the reader.
5. When everything in the worktree is approved, the coordinator merges it into the project.
6. **The project holds the work; the vault holds what is finished.** Nothing reaches the vault
   (`00-brain`) until master says "merge to the vault". Then the coordinator runs one script,
   `vault_merge.py`: a read goes into its note in `02-papers`, a chapter to `05-math`, a
   lesson to `04-learn`. A file master edited in the vault is never written over.

A lesson has a ladder: its aim, its outline, every chapter's points, each chapter's text. Each
level is written only when master asks for it, and only under an approved one. Every point names
its source. Nothing tests or places master, nothing is due, and only master marks a chapter
learnt.

## The Read views and the library's upkeep

The hub's page has five Read views. They read the project `library` and Zotero, never the vault:

| View | Shows |
|---|---|
| Library | Zotero's papers by collection, each joined with its read in the project (`openspec/papers/`) and its row of the venue watch |
| Math | The chapters of `openspec/math/` |
| Learn | The lessons of `openspec/learn/` |
| Candidates | The papers the searches and the mail check found: master ticks, drops, restores, and imports the ticked ones into a Zotero collection |
| Console | The upkeep's jobs: master starts one, sees its progress, ticks the rows of its preview and approves or drops it, stops it, reads its report |

A read, a chapter or a lesson opened there is the merged file, for reading; master reviews
changes on the hub's page as before. What master asks for in these views (read this paper, the
next level of a lesson, a question on a finished chapter) reaches the coordinator as one line.

The Console, the candidates and Zotero's index are kept by the papers service (`cortex-papers`,
the service `cortex-hub-papers`, `http://127.0.0.1:46601`; `.dev/papers/README.md`), to
which the hub passes `/v1/papers`. The library's upkeep is its jobs, eight kinds (rule `flow`,
"Upkeep"):

1. Master starts a job in the Console, or asks for the task in the coordinator's session, which
   makes the job.
2. The papers service tells the coordinator by one line through the hub. The coordinator starts
   one agent for the job, `j-<the job's number>`, in the project's folder: no worktree.
3. The agent works the job with the skill `console` and the skill of its kind. Before any write
   to Zotero or the vault it sends a preview and ends its turn.
4. Master ticks rows in the Console and approves them, or drops the preview. The agent carries
   out exactly the ticked rows and ends the job with one report.

No job repeats. With no coordinator session open nothing is lost: a job stays `asked`, the page
says that its line waits, and the coordinator that starts next gets it.

## What to read first

| Read | For |
|---|---|
| `rules/flow.md` | Each step, who does it and what master does |
| `rules/docs.md` | The project's docs, its constitution, what lies outside it, who writes which file |
| `rules/paper-note.md` | The format of a paper's read, the note in the vault, the Contents skeleton |
| `agents/reader.md`, `agents/checker.md` | The agent that holds a worktree, and the agent of another type that checks |
| `skill/paper-read` | How one paper is read: the survey of the works around it, the four outputs, the Contents, the code, the math, a revision |
| `skill/math-distill` | One general math chapter, with its category |
| `skill/progressive-learn` | How a lesson is advanced level by level |
| `skill/learn` | What a lesson's docs look like |
| `skill/skill-update` | Master's comments that hold for every paper, written into the skill that made the read |
| `skill/zotero-read` | The two writes of read work to Zotero: a source master sends for a lesson, saved with its note, and the works a paper's survey used, added to `00-waitlist` |
| `skill/console` | One job of the Console from take to report, with `console.py`; the coordinator's commands |
| `skill/search-paper`, `skill/gmail-check` | The two finders: a search from master's guidance and anchors, and the mail check; both file candidates |
| `skill/venue` | The venue watch, and the venue line in Zotero's Extra, resolved and undone |
| `skill/sync` | The collections' pages of the vault, and the notes' names |
| `skill/import-candidates` | The candidates master ticked, imported into a Zotero collection with their PDFs |
| `skill/zotero-upkeep` | What Zotero holds, kept in order when master asks: duplicates merged, published preprints brought up to date, papers in no collection filed, useless items cleaned, each row approved in the chat, with an undo |
| `skill/read-tools` | The scripts: the parse, the checks, the merge to the vault, the upkeep's scripts; their environment and tests |

The coordinator reads this README, `rules/flow.md` and `rules/docs.md`. A reader and a checker
read their role first, which names the rest. A job's agent reads the skill `console`, which
names the skill of its kind.

## Before the first read

These are master's own steps; no agent does them.

- **The vault.** Obsidian runs with Cortex's vault (`~/.cortex/00-brain`) open, and
  its list of vaults (`~/.config/obsidian/obsidian.json`) names that place. The plugin Obsidian
  Zotero Integration is set up with its format `Aokiji`, and
  `skill/read-tools/template/Zotero.md` is the vault's `template/Zotero.md`. Only the merge to
  the vault needs Obsidian, and only for a paper that has no note yet.
- **Zotero.** Its data lies in `~/.cortex/.zotero`. The session's `zotero` tools
  read it. Read work writes to Zotero only through the Zotero app on this machine (Zotero 10 or
  later, its local API), so that a PDF lies in Zotero's own storage folder like master's other
  papers; the online storage of zotero.org is full. That needs Zotero open and, once, master's
  "Always Allow" in Zotero's dialog, which the session's tool `zotero_authorize_local_writes`
  opens; the workspace's Zotero MCP server keeps the key it gives, and the scripts read it there.
- **The scripts' environment.** `~/.cortex/.uv/envs/read`, made as the skill
  `read-tools` says.
- **A lesson's sources.** Saving a source master sends needs Zotero open with writes allowed
  (above), one collection named `04-archives` in Zotero, which no agent makes, and the vault's
  folder `04-archives`.
- **A survey's works.** A paper's reader adds the works its survey used to Zotero, each with
  its PDF, and none that Zotero already holds. That needs Zotero open with writes allowed
  (above) and one collection named `00-waitlist` in Zotero, which no agent makes. Without them
  the read is still written, its works are named by their links, and the reader's line says
  what master must do.
- **The upkeep.** The papers service runs (`cortex service check`), and the hub is started
  with its address. The upkeep's state lies in the vault's `02-papers`: the anchors a search
  names in `anchors/`, and in `library/` the collections' pages, the venue watch's record and the
  mail check's watermark. The venue tasks need the three Zotero settings (`ZOTERO_API_KEY`,
  `ZOTERO_LIBRARY_ID`, `ZOTERO_LIBRARY_TYPE`) and `SEMANTIC_SCHOLAR_API_KEY`; an import needs
  Zotero open with writes allowed (above); the mail check needs `.settings/gmail.json`; a
  rename of notes needs Obsidian running with the vault open.

## Not in use

These parts of the old workspace have no place on the hub. No agent runs them, and the command
does not name them.

- Master's requests in a queue (a reading queue with its order): master asks for a paper in the
  coordinator's session or from the Library, one line each.
- Upkeep asked in words with a preview doc in review: a task asked in words is a job of the
  Console, previewed and decided there.
- A note made by a sync: a paper's note is made only by the merge to the vault.
- The figure links (`zotero_figure_links.py`): kept with its tests, called by nothing.
