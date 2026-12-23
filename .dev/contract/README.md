# The hub contract

What the hub does, written without reference to any implementation. The hub knows projects,
worktrees, files and the agents that hold them; it knows nothing of OpenSpec's rules or of how
agents work. Those are the workspace's (`../preset`, the skills, the coordinator's playbook), which
can change at any time without a change here.

## What the hub is

| Part | Does |
|---|---|
| **Projects** | Finds the workspace's projects by itself; keeps master's priority of each |
| **Worktrees** | A project's lines of work, read from git: each with the agent that holds it |
| **Review** | Master reviews every changed file of every worktree: documents on the page, code in VS Code, outer things wherever they are |
| **Checks** | A clean check, by an agent of another type, of exactly what master reviews |
| **Builds** | Builds a LaTeX document's PDF anew whenever a file it is built from changes |
| **Questions** | An agent asks master a question with options; master answers |
| **Send** | Nothing master gives reaches an agent until master's Send; the hub keeps it until the worktree's holder has read it, and wakes that holder |
| **Inbox** | What waits for master now: items in review, questions not answered and "things done" not yet known |
| **Notify** | Tells master, while master is away, what needs master |
| **Vault** | The vault's folders read only, and one guarded tick of a task-list line |
| **Media** | A project's media folder, sent to the page one file at a time, whole or in parts |
| **Coordinator** | Keeps the terminal a project's coordinator named, and sends one line there |

Master's interactions are **comments**, **approve** (with or without a note), **answers** to agents' questions, **Send**, which carries them to the agents, master's **priority** of projects, the **away** switch and **I know** on a notice. Not in the hub: goals, todos, versions, commits, merges, starting agents, copies of files. The one file the hub writes into a project is a LaTeX document's PDF (*Builds*).

**Words.** *Master* is the person. An agent's *type* is the CLI it runs in: `cc` (Claude Code), `cx` (Codex) or `ag` (Antigravity). The *coordinator* is the one session master talks with; it starts agents and worktrees outside the hub and is to the hub a caller like any other.

## Store

```
projects   id · repo · priority · created_at
holders    project · worktree · client · terminal · gen · since
reviews    project · item · worktree · kind · state · by · base · compiled · open · at · news · held · note · note_done · marked · decided · last · unchecked
comments   project · item · kind · anchor · text · at · read · source
questions  project · id · worktree · by · question · context · options · choose · least · most · answer · at · answered_at
checks     project · item · hash · by · at
notices    id · project · worktree · kind · agent · text · at · settled · known
settings   key · value
told       key · project · at
messages   id · project · keys · state · tries · reason · since · at
built      project · sources · pdf · at
coordinators  project · terminal · since
```

| Column | Holds |
|---|---|
| `projects.repo` | The project's folder, `<workspace>/01-projects/<id>` or `<workspace>/03-present/<id>`: one git repository with `openspec/` inside |
| `projects.priority` | Master's order of the projects: a whole number, higher standing higher, 0 until master sets it |
| `holders` | The agent that holds a worktree: its type (`client`), the Orca terminal it runs in (`terminal`, empty when it named none), since when, and `gen`, which counts the worktree's holders from 1 |
| `reviews.item` | What is reviewed: `<worktree>:<path>` for a file, the path as git writes it from the worktree's top; `<worktree>:<name>` for an outer thing |
| `reviews.worktree`, `questions.worktree`, `notices.worktree` | The worktree the row belongs to |
| `reviews.kind` | `markdown`, `latex`, `pdf`, `image`, `text`, `code` or `outer` |
| `reviews.state` | `needs_review`, `commented`, `approved`, `evidence` or `standing` (the PDF of a LaTeX document of a worktree, open for master's comments: *A paper's PDF*) |
| `reviews.by` | The type of the holder that last put the item in review; empty when no agent did |
| `reviews.marked` | The hash of the file when an agent last put it in review; empty when no agent did since it changed |
| `reviews.decided`, `reviews.last` | The hash master last decided on (`gone` for a deletion) and how: `approved` or `commented` |
| `reviews.base` | The git blob of the content master last approved; empty if never, and for an outer thing |
| `reviews.compiled` | For a latex item: the git blob of its compiled PDF as master approved it; empty when none was kept |
| `reviews.open` | For an outer thing only: how master opens it (a URL, a command, or a full path) |
| `reviews.held` | Set by master's approval until master's Send carries it |
| `reviews.news` | Set by master's Send for each approval it carries, until the worktree's holder has read it |
| `reviews.note`, `reviews.note_done` | Master's note on the approval: a small change that needs no new review; `note_done` once the agent made it |
| `reviews.unchecked` | Master approved the item while no clean check stood on what master approved |
| `comments.kind` | `comment`, `explain` (master asks for the passage to be explained) or `approve` (master approves that passage alone) |
| `comments.anchor` | Where the comment points (*The kinds of review*); empty for the whole item |
| `comments.read` | Set when the worktree's holder has read the comment |
| `comments.source` | For a comment on a region of a LaTeX document's PDF: where the hub found that place in the document's sources at the Send (*A paper's PDF*); for a comment on a passage of one of its sources, that passage as master gave it (*A comment on a paper's source*); empty for any other |
| `questions.by` | The type of the holder that asked |
| `questions.answer` | Master's chosen keys and own words, either or both |
| `checks` | A clean check of an item's file as the hash its checker read; one per item, the newest; `by` is the checker's type |
| `notices` | What needs master besides items and questions: `done`, things done in a worktree, said by its holder (*Things done*); and `not_picked_up`, what master sent and the holder has not read (*Notify*). `settled` when it no longer stands, `known` when master pressed "I know". The inbox lists `done` ones; `not_picked_up` is Notify's and the page's |
| `settings` | Master's away switch and since when |
| `told` | What Notify told, so a restart tells nothing twice |
| `messages` | Messages that failed, may have arrived (`unsure`) or are held by QQ, with the first try (`since`), the last (`at`) and a reason cleaned of keys; no message's words and no value of a setting |
| `coordinators` | The Orca terminal a project's coordinator named, and since when; one row per project, none while no coordinator is named (*The coordinator*) |
| `built` | What the hub built: the hash of a document's sources (`sources`) and the hash of the PDF it put for them (`pdf`), the newest 200 of a project. A checkout that holds both is not built again (*Builds*) |

An item with no row is not in review. The store is the file `hub.db` in the store's folder.

## Projects

- **Found, never made.** A project is a folder `<workspace>/01-projects/<name>` or `<workspace>/03-present/<name>` that is a git repository of its own (its `.git` is a folder, not a file), holds a folder `openspec`, and whose name is 1 to 64 of `a-z 0-9 - _`, starting with a letter or a digit. `01-projects` holds the research projects, `03-present` the pieces of writing (a paper); to the hub they are the same. The hub looks at both folders at its start and every few seconds; a project seen for the first time gets its row, priority 0, and the stream says `projects.changed`. Projects are made by the workspace's own command (`.dev/project/new.sh`), never by the hub or an agent.
- **One name, one project.** A name is a project's id, whichever of the two folders holds it. Where both hold a folder of the same name, the one in `01-projects` is the project, and the other is left out and said once in the log.
- **A project that is gone** (its folder is no longer there, or no longer fits) is listed with `there: false`; nothing of it is watched and no tool takes it. Its rows stay, so a folder that comes back loses nothing.
- **Delete** forgets a project that is gone: its row, its holders, its review rows, comments, questions, checks and notices, what Notify told of it, its messages and its coordinator's terminal. It is refused (409) while the folder is there. The folder and its git history are never touched; the hub's `refs/hub/` refs in it are removed when it can still be reached.
- **What is merged** is the main checkout. It is never watched and nothing in it is reviewed: it holds only what came from worktrees master approved. The page reads its `openspec/` folder read only (`tree`, `doc`). Its LaTeX documents are built like a worktree's (*Builds*), so that the merged paper's PDF is the build of the merged sources.

## Worktrees

- **A worktree** is a linked git worktree of the project's repository, as `git worktree list` names it, wherever its folder lies (Orca makes them outside the workspace). It is one line of work: usually one OpenSpec change; in a race, several worktrees hold the same OpenSpec change, one per agent. The main checkout is no worktree here.
- **Its name** is the last part of its folder's path, 1 to 128 of `A-Z a-z 0-9 . _ -`, starting with a letter or a digit. A worktree whose name does not fit, or whose name another worktree of the project that comes first by path already has, is left out and said once in the log. A worktree git lists as prunable, or whose folder is gone, is gone.
- **The hub reads git; it never changes it.** It makes no worktree, no branch, no commit and no merge; it removes nothing but its own refs.
- **A worktree that is gone** takes its items, their comments, its questions, its checks, its notices and its holder with it.
- **`settled`.** A worktree is settled when it has items, every one approved and sent, none holding comments and none whose note waits. A worktree whose changes are all left out of review (OpenSpec's configuration or schemas alone) has no item and is never settled: the coordinator tells master of it and merges it on master's word alone. A standing PDF (*A paper's PDF*) counts as none of those items; but while it holds master's comments, which its holder has not dealt with, the worktree is not settled: a merge that removed the worktree would lose them. A settled worktree is merged by the coordinator without another word of master's: each review round's approvals are its git. In a race master says which one; the others are removed.
- **Its OpenSpec changes** are named for the page: every `<name>` with a file in review under `openspec/changes/<name>/` in this worktree (`archive` is no name).

## Holders

- **One holder per worktree.** The holder is the agent that works in it. An agent takes a worktree with `take`, naming its working folder; the hub finds the project and the worktree that folder lies in, by the folders git lists (links resolved). A folder in a main checkout, or in no project, is refused in words that say so.
- **An agent's id** is `<project>/<worktree>~<gen>` (`depth/add-head~2`), as `take` answers it. `read`, `review`, `ask` and `done` take that id.
- **Taking a worktree that is held** replaces its holder: that is how master moves work from one agent, or one type, to another. `gen` goes up by one. Every later call with the old id is refused (409 `replaced`), in words that name the new holder's type and since when: the old agent stops. A holder's id is also refused from an MCP server of another type than the holder's. `gen` counts on while the hub runs; after a restart, a worktree that went and came back counts from 1 again.
- **A new holder is told everything that is still open:** when a `take` changes the holder, every comment still on the worktree's items, every approval sent whose note still waits, and every answer not yet read count as unread again.
- **The type is not the agent's word.** The hub's MCP server is started by each CLI from that CLI's own config with `--client cc`, `cx` or `ag`, and adds it to every call; no tool takes a type from the agent.
- **Who may call what.** `take`, `items` and `check` are open to any agent. `read`, `review`, `ask` and `done` are the holder's alone.

## Which items are reviewed

**Every changed file of every worktree waits for master**, whether or not an agent marked it.

A file is changed when it differs from what master last approved of it in this worktree; for a file master never decided on, from the file at the merge base of the worktree's HEAD and the main checkout's HEAD.

| Path in a worktree | Reviewed as |
|---|---|
| under `openspec/` | a document: `markdown`, `latex`, `pdf`, `image` or `text`, by its ending and its first bytes |
| anywhere else | `code`, when it is text; a binary file there is not watched |

- **What is watched:** plain files of at most 64 MB, without what git ignores, with no part of the path starting with `.`, never through a link. A PDF beside a `.tex` of the same name is built from it and never waits by itself when it changes; an agent may still put it in review as an item of its own. The PDF of a LaTeX document stands open for master's comments at any time (*A paper's PDF*).

- **Files that say nothing of the content are left out** under `openspec/`: a LaTeX build file, whose name is the stem of a `.tex` file in the same folder with one of the endings `.aux .log .out .toc .lof .lot .bbl .blg .bcf .run.xml .fls .fdb_latexmk .synctex.gz .synctex .xdv .dvi .nav .snm .vrb .idx .ilg .ind`, any file named `paper.yaml`, OpenSpec's own configuration of the project (`openspec/config.yaml`, or `openspec/config.yml`; a file of that name deeper in `openspec/` is a file like any other), the project's own OpenSpec schemas (everything under `openspec/schemas/`: the form a change's files take and their templates; a folder of that name deeper in `openspec/` is a folder like any other), and any file git ignores. Such a file never waits, an agent's call to put it in review or to check it is refused in words that say why, and `tree` does not list it. It is still merged with its worktree like any other file: it is only not reviewed. What else OpenSpec's tooling writes there is hidden by a dot (a change's `.openspec.yaml`, `openspec/.local/`) and is not watched.

- **Evidence takes no decision.** These are evidence: everything under a folder named `experiments`, `findings` or `records` directly inside `openspec/changes/<change>/` (also where the change lies under `openspec/changes/archive/`; a spec capability named `experiments` deeper inside is no evidence), and everything in `openspec/ideas/<idea>/` but the file `idea.md` itself. Evidence is never listed for review, never approved and never put in review; master reads it on the page (`tree`, `doc` with `worktree`), and master's comments on it make an item in state `evidence`, which waits for no one. `openspec/experiments/` is no evidence: a record there is settled and waits like any document.

- **A changed file no agent marked** is an item with an empty `by`, its kind as the table says. When it is again what it is compared with, it leaves review.

- **An item master decided waits again when its file changes**, whether master approved it or commented on it; it says which (`last`), and its comments stay until an agent puts it in review. An approval whose note stands is the one exception.

- **A deleted file is a decision.** A file that was approved or stands in what it is compared with, gone for ten seconds, waits as a deletion (`gone`, hash `gone`): master approves it or comments on what it held. Approved, it stays an item: a file that comes back at that path is new.

- **An agent's mark** says the item is ready for master as it is now (`marked`). Only a mark is told by Notify. An agent takes an item out (`need: false`) only when master has nothing to decide on it: an outer thing, an evidence item, or a file that is again what it is compared with.

| Who | Call | Effect |
|---|---|---|
| Holder | needs review | `needs_review`, `by` its type; the item's comments are dropped; it is `marked` |
| Holder | no need of review | The row and its comments are removed, where master has nothing to decide on it |
| Master | comment | Written in the page or VS Code and kept there until master's Send; then a comment on the item, `commented`; on an item that is `approved`, the item stays `approved` and holds the comment (*Send*) |
| Master | approve | `approved` at once; for a file, its content becomes the item's `base`; for a latex item, its compiled PDF becomes its `compiled` when it is the one master was shown (or, approved without being shown, when it is no older than the item's source), and otherwise the PDF kept at the approval before stays; the approval is told to the holder at master's next Send. With a note, master asks for a small change that needs no new review |
| Master | quick reject | Written in the page or VS Code and kept there until master's Send; then `commented`, with a comment that holds no words: "rejected" |
| Master | Send | Carries master's comments, the answers given with them and every approval not yet sent, in one go: each holder it gives something to is woken once |

- **No gate on master.** Master can approve or reject an item straight from the inbox or the VS Code list without opening it. The only check is that the item is still what the list showed (its hash); if it changed, the decision is refused and the list shows it again.
- **The base is kept in git without a commit.** On approval the hub writes the file's content into the repository's object store (`git hash-object -w --no-filters`) and keeps that blob alive with a ref of its own, `refs/hub/approved/<blob>`; the ref of the base it replaces is deleted. What changed since master last approved a file is the diff between that blob and the file as it is now. A latex item's compiled PDF is kept the same way, once for all the items that were approved beside it, and its ref dropped when no item uses it any more. The hub's git never runs a repository's hooks, fsmonitor, diff drivers or textconv.
- **A file that is gone.** When the file of an item has been gone for ten seconds (deleted, a dangling link, a folder on the way that became a file), it is a deletion master decides where the file was approved or stands in what it is compared with; otherwise its row and its comments are dropped. A shorter gap, such as a checkout or an editor's save, changes nothing.
- **What is read is what is decided.** The hub reads a file once per look, inside its worktree where links lead, outside `.git`, a plain file of at most 64 MB; the hash, the bytes served to master and the bytes kept as base are those same bytes. The hash is the file's git blob name (`git hash-object`).
- **Text files, PDFs and pictures.** A `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` file whose first bytes say so is reviewed as a picture (`image`), a `.pdf` whose first bytes say so as `pdf`, both under `openspec/` only. An agent's call to put any other binary file in review is refused (a NUL byte in the first 8 KB is binary).
- **Parallel.** Putting an item in review or asking a question never stops the agent: it works on while the item waits, and master's comments and answers reach it when they come. An item that changes while it waits is shown to master as it is now.

## A paper's PDF

In every worktree, the PDF of each LaTeX document under `openspec/` (as *Builds* defines a document; the PDF and its `.tex` listed by git, not ignored) is a **standing item**: a row of kind `pdf` in state `standing`, made by the watch as soon as both are there, and gone, with its comments, once the PDF is no document's any more (after the grace). Master opens it and comments on it at any stage, whether it changed or not, whether or not any of its sources is in review; master's comments on a passage of a source not in review are kept on it too (*A comment on a paper's source*).

- **It waits for no one.** It is not counted in `waits`, `commented` or `approved`, is not in the inbox, is not told by Notify and names no OpenSpec change of its worktree. With no comment on it, it does not hold back `settled`; **while it holds master's comments, its worktree is not settled** (as any item's comments hold it back), until its holder deals with them (`review {need: false}`). It takes no approval (refused, 400) until an agent puts it in review (`review {need: true}`), at the last gate: it is then an item as any, `needs_review`, approved by master as before.
- **Master's comments on it** are kept until master's Send, sent, kept until read, read and woken exactly as comments on any item; the item stays `standing`. Its holder deals with them, works them into the sources, and once the PDF is built again says so with `review {need: false}`: its comments drop, and it stands open again. `need: false` on a document's PDF in any state takes it back to `standing` (an approval it held for the Send goes with it).
- **No comment in the main checkout.** The main checkout is never reviewed: a paper no worktree holds takes no comment. What a worktree nobody holds was sent is kept for the one that takes it.
- **Its item says its paper:** `paper: {document, pages, modified_at}`, the document (from the worktree's top), how many pages the PDF holds (0 where the hub cannot read it from the PDF), and when the PDF was last written. Any item whose file is the PDF of a document of its worktree carries it, in any state.
- **Found in the sources.** At the Send, each comment on a region of a page (`{page, rect, quote?}`) of a document's PDF (a standing or reviewed PDF of a document, or the PDF beside a latex item) is looked for in the document's sources, and kept with it as `source`:
  - **by SyncTeX**, when the hub holds SyncTeX data of that very PDF (the one master was shown: its hash; beside a latex item, the PDF there at the Send): `synctex edit` at points of the region gives the file and the lines, narrowed by the words under the region where they stand within 30 lines; `{file, lines: [first, last], by: "synctex"}`;
  - **by words**, where it is not (SyncTeX is off, the PDF is not the build of its sources as they are, nothing is typeset at that place): the words under the region (a word broken at a line's end joined again, ligatures read as letters) looked for in the `.tex` files of the document's folder and below, the document first; `{file, lines, by: "words"}`;
  - **not found**: `{unresolved: "<why>"}`, such as "SyncTeX is off on this hub, and the words under the region were not found in the sources"; the comment's page, region and words stand in its anchor and `where`.

  `file` is a path from the worktree's top. While the SyncTeX data of the PDF master commented on is still being made (*Builds*), the source says `unresolved: "its place in the sources is being found: …"` and is found again at the next `read` or `items` that answers the comment, once the data stands or will not come.

### A comment on a paper's source

Master comments on the sources of a paper as on its PDF, at any time: a passage of a `.tex` or `.bib` file of a document of a worktree, in review or not.

- **Not in review, it is the paper's.** A comment on a passage of a source that is not in review (no row) is kept with the paper: on the item of its document's PDF (standing, or put in review), beside the PDF's comments, anchored at the file and its lines. It is sent, kept until read, read, woken and dealt with (`review {need: false}` on the PDF) exactly as a comment on the PDF is, and holds back `settled` as they do. The document a source belongs to is found as a latex item's compiled PDF is (*A latex item's compiled PDF*); a source whose document's PDF is no item (the main checkout, a document with no PDF) takes no comment.
- **In review, it is its own.** A comment on a passage of a source in review belongs to that item's round, as any comment on a latex or text item.
- **Its anchor** names the file: `{"file": "<path from the worktree's top>", "lines": [first, last], "quote": "…", "prefix"?, "suffix"?, "nth"?}`, the passage as a passage of any text (*The kinds of review*). `file` is a `.tex` or `.bib` file of the document's folder or a folder below it (its sources, *Builds*), written plainly from the worktree's top, reached through no link, there as a plain file, and the lines lie in it. Any other file is refused (400) in words that say why: a path with `..` or an empty part, outside the document's folder, hidden by a dot, through a link, a build file, any other ending, not there. A `file` in the anchor of a comment on any other item than a document's PDF is refused.
- **Its source** is that passage, said by master: `{file, lines, by: "master"}`, set at the Send; nothing is looked for by SyncTeX or by words. Its `where` names the file and the lines (`in openspec/paper/sections/02-method.tex, lines 14–16`).
- **Two ways in, two hashes.** A round may name the source itself (`{item: "<worktree>:<source>", hash, comments}`), as master writes on the source's own page: where the source is not in review, the round is taken to its paper's PDF, each comment's anchor a passage of the source (a region, a `file` of another source or no anchor is refused), the hub adding `file`. Its `hash` is **the source's**, checked as a passage's always is: a source that changed since master wrote is refused (`changed`), the round named by the source, and the page finds each passage again by its words, or marks it lost, before it sends again. A round on the PDF itself may carry the anchor too; its `hash` is then the PDF's, as for any comment on it, and the file is only checked to be a source holding those lines. Such an anchor is taken for a source in review as well: its place is the paper's, and a source going into review between master's writing and the Send does not refuse the Send.

## Send

Nothing master gives reaches an agent until master's Send: one request per project carries master's rounds of comments, the answers master gives with them and every approval of the project not yet sent, written together or not at all. With `worktree`, a Send carries that worktree's comments and approvals alone (VS Code sends so). An answer master gives on its own goes at once, as a Send of that answer alone, since an agent waits on it.

- **An approval is final when given.** The item is `approved` and leaves the inbox at once; it is told at the next Send. What follows it before the Send (the item put in review again, its file changed or gone) replaces it, and it is never told. It clears the comments the item held from earlier Sends: what master approved answers them.

- **Comments are master's until Send.** They are written and deleted in the page and in VS Code; the hub keeps none before the Send that carries them.

- **A comment's kind.** A comment on a passage or a region may be `explain` (master asks the agent to explain it; with no words it reads "Explain this passage") or `approve` (master approves that passage alone, such as one proposal of a doc; with no words it reads "Approve"). Either needs an anchor. An item that holds one is `commented`: the agent works it in and puts the item in review again.

- **An approval with a note** asks for a small change that needs no new review. Only an approval master gives with a note has one. The holder is told the note with the approval. While the note stands, a change of the file does not bring the item back to review; when the agent has made it, it says so with `review {settle: true}`, and the file as it then is becomes the item's base, with no new review.

- **Comments on an approved item are no note.** Comments a Send carries for an item that is `approved` stay on the item, which stays `approved`: the agent works them in and puts the item in review again, for master to see the change.

## What master sent reaches the holder

Everything master sends about a worktree goes to **the agent that holds it now**: comments on its items, approvals of its items, and answers to the questions asked from it. `read` brings it and marks it read, together or not at all.

- **Kept until read.** A comment is unread until the holder's `read` (`comments.read`), an approval from master's Send on until the holder's `read` (`reviews.news`), an answer until the holder's `read`, after which the question is dropped. All of it is kept in the store: a restart loses none, and a worktree that has no holder keeps it for the one that takes it.
- **Comments** stay on the item until they are dealt with: when an agent puts the item in review again, or says it needs no review, its comments are dropped at once. An approval drops the comments of earlier Sends; comments a Send carries for an approved item stay on it (*Send*).
- **What follows an approval replaces it:** the item put in review again, taken out, its file gone, its worktree gone. Approving again what is approved already and has not changed is the same approval, and is not told again.
- **The wake.** When a Send, or an answer on its own, gives a holder something to read and that holder named a terminal, the hub tells that terminal through Orca's command line (`--orca`): one status message per holder, which says that master sent something for `<project>/<worktree>` and to call `read`. The wake carries none of master's words. It is tried once per Send and once more when what was sent stands unread after `--pickup-after`; a wake that fails is said in the log and changes nothing: what was sent waits in the store. With `--orca ""` nothing is woken.
- **Unread is shown.** Each worktree says how many things its holder has not read (`unread`) and since when; the page shows it.
- **Where every item stands** is answered at any time by `items`: each item in review with its state, for an agent that takes up the work and was not there when master decided.

## Checks

An agent of another type than the worktree's holder checks what the holder made and, finding nothing to hold, says so with `check`, naming each file by the hash it read. A check stands while the file is still that; a new check of the item takes its place. The hub keeps no point of a check: a checker that holds a point says it to the agent that made the work, or to the coordinator.

- **Another type.** A check is refused from an agent of the holder's own type, in words that name it (`cx holds add-head: a check counts only from another type`), and for a worktree nobody holds.
- **The gate.** For an item of kind `code`, and for a file under `openspec/experiments/`, the holder's `review {need: true}` and `review {settle: true}` are refused unless a clean check stands on the item as it is now, made by a type other than the holder's. For every other item a check is optional. No agent can waive the gate.
- **A check falls with its maker's type.** A check stands only while its `by` differs from the type of the holder now: when a worktree goes to an agent of the type that checked it, that check no longer counts.
- **Master is never gated.** Master approves with or without a check; an approval of a gated item with none standing is recorded as `unchecked`, and the page and VS Code say so. The approval of a deletion is never `unchecked`.
- **Each item says it.** `items`, the inbox and the stream give each item `check`, who checked it (the type) and when, while a check stands on it as it is now.

## Builds

The hub builds the PDF of every LaTeX document under `openspec/`, in every worktree and in the main checkout of every project that is there. It does so whoever changed a file: an agent, or master in an editor. No agent runs a build after an edit.

- **A document** is a `.tex` file under `openspec/` that holds `\documentclass` outside a comment, in its first 1 MB. Its name and the layout of its folder are free. Its PDF is the file of the same stem beside it: `openspec/paper/main.pdf` for `openspec/paper/main.tex`. No document: a link, a file git ignores, evidence, and a file with a part of its path starting with `.`. A checkout's first 32 documents by path are built; more are said once in the log.
- **Its sources** are the files of the document's folder and of every folder below it that end in `.tex .bib .bst .cls .sty .clo .def .cfg .bbx .cbx .lbx .tikz .eps .ps .pdf .png .jpg .jpeg .svg`, and a file `latexmkrc` or `.latexmkrc` in the document's folder. No source: the document's own PDF and the PDF of another document in the same folder, a link, and what lies under a name starting with `.`. The PDF of a document in a folder below (a figure that is a document of its own) is a source: when it is put, the document above is built again. A file outside the document's folder is no source: a paper keeps everything it is built from in its main file's folder.
- **When.** At each PDF it puts, the hub keeps the hash of the sources it was built from beside the hash of the PDF (`built`). A document whose sources and PDF are such a pair is `built`, in whatever checkout they lie: a new worktree, or a merge that brings both as one worktree had them, starts no build. Every other document is due: one with no PDF, one of which a source changed, came or went, one whose PDF did not come from the hub.
- **Order.** A due document waits until its sources have stood unchanged for the settle time (`--build-settle`, two seconds), then it is built. One build runs at a time per document and two in all. A source that changes during a build makes the document due again: one more build follows. A build that takes longer than `--build-limit` (five minutes) is stopped and has failed.
- **What runs** is `latexmk`, started in the document's folder:
  `latexmk -norc [-r latexmkrc] -e '$pdf_mode = 1 unless $pdf_mode;' -synctex=1 -interaction=nonstopmode -halt-on-error -file-line-error -outdir=<build folder> <main>.tex`
  latexmk works out the passes and the bibliography's program. The machine's own latexmk settings are not read (`-norc`): a document is built with pdflatex, unless a `latexmkrc` (or `.latexmkrc`) beside it says otherwise; that file is read as it is, so a template that needs xelatex, lualatex or biber is built as it asks. A `latexmkrc` is a program and runs as the hub does: it is master's or the template's, like the template itself.
- **Apart.** Every file a build writes goes to the hub's own folder for that document, `<store>/build/<project>/<worktree>/…` (`@main` for the main checkout), which a worktree that is gone takes with it. The document's folder gets no build file: the SyncTeX data (`<main>.synctex.gz`) stays in that folder too, beside a note of the PDF it maps (its hash).
- **SyncTeX data for a PDF the hub did not build there.** A document that is `built` (a new worktree, a merge, a restart that left its folder empty) and whose build folder holds no SyncTeX data of the PDF beside it gets it by a **build apart**: latexmk run as above into the build folder, whose PDF is not put; the document stays `built` meanwhile, and the data stands for the PDF there when the sources did not change during the build. A build apart that fails is said in the log and not run again for that PDF. It takes a build's place in the count of builds at once, and runs only where SyncTeX is on (`--synctex`, a program found at the start).
- **The put.** When a build stands (latexmk ended clean and wrote a PDF), the hub copies that PDF beside the main file under a hidden name and moves it onto `<stem>.pdf` in one move, so the page never reads half a file. A build that failed puts nothing: the last good PDF stays. This PDF is the one file the hub writes into a project. The hub never commits it: the worktree's holder does, and after a merge the coordinator. Beside its `.tex` it never waits for master by itself (*Which items are reviewed*).
- **Its state** is `built` (the PDF beside it is the build of its sources as they are), `waiting` (due, until its sources have settled or a build is free), `building` or `failed`, each with since when. A failed build carries `errors`: the log's error lines (a line that starts with `!` or with `<file>:<line>:`, with the two lines after it), at most 20 lines; where the log holds none, the last lines latexmk printed. It is built again when a source changes. A `built` document carries `undefined`, the log's lines that name an undefined reference or citation, at most 20, when there are any. The states are known while the hub runs; after a restart a failed document is built once more.
- **Who sees it.** The page reads `GET …/builds` and follows `builds.changed`: it shows over a latex item's PDF, in sight wherever that PDF is read, that its document waits or is being built, and for a failed build the error lines. An agent reads `builds` in the answer of `items`.
- **Off.** With `--latexmk ""`, or where the program is not found at the hub's start (said in the log), nothing is built, `builds` is empty, and `health` says `latexmk: off`. With `--synctex ""`, where the program is not found, or where nothing is built, `health` says `synctex: off`: comments on a PDF are found in its sources by their words alone (*A paper's PDF*).

## Things done

A holder that has finished what it was asked says so with `done` and one or two lines of what was done. It is taken only while nothing of its worktree waits for master: no item in `needs_review` and no question not answered. A notice "things done" then enters the inbox, in place of one of that worktree master has not known yet, and stays until master presses "I know", its one button. Notify does not send it. The hub enters none by itself.

## The kinds of review

| Kind | Where master reviews | A comment's anchor |
|---|---|---|
| `markdown` | the page: the doc drawn, with what changed since `base` marked in place | a passage: lines and the quoted words |
| `latex` | the page: the `.tex` source, with what changed since `base` marked in place, and its compiled PDF side by side, with what changed since the PDF kept at approval marked on its pages | a passage of the source, or a region of the PDF, which carries the words under it and, where the page finds them in the source, their lines |
| `pdf` | the page: the pages drawn, and what changed since `base` marked on them; a standing PDF (*A paper's PDF*) drawn with master's comments on it, sent and not | a region of a page: page number, rectangle as fractions of the page; on a document's PDF also a passage of one of its sources (*A comment on a paper's source*) |
| `outer` | outside the hub (an HTML page, a running program, a UI): master opens `open`, comes back and comments or approves on the page | none: the whole thing |
| `code` | VS Code: the worktree's changed files, the diff since `base`, or since the merge base for a file never approved | lines of the file |
| `image` | the page: the picture drawn, with the one master approved beside it | a region of the picture |
| `text` | the page: any other text file under `openspec/`, drawn as text, with what changed since `base` marked in place | lines of the file |

**A latex item's compiled PDF** is the PDF of the document its source belongs to: walking up from the item's own folder to the `openspec` folder of its worktree, the PDF of the first `.tex` that holds `\documentclass` and has a PDF of its stem beside it. A section `paper/sections/02-method.tex` is reviewed beside `paper/main.pdf`, the whole paper's, which the page opens at the section's place; the item itself when it is such a document; of several documents in one folder the one that names the item in braces (`\input{sections/02-method}`, also with spaces around the name, a leading `./`, the `.tex` ending, or folder and name apart as in `\import{sections/}{02-method}`), else the first by name. Where none is found it is the PDF of the item's own stem beside it. `compiled` means that one PDF everywhere: as it is served, as it is kept at approval, and in what a never-approved item is compared with. No PDF is cut out for a section.

**A comment's anchor** is a JSON object in one of four shapes, written by the page and VS Code,
kept by the hub as it was given, and read by agents through `read`. A comment on the whole
item has none.

| Anchor | Shape | Holds |
|---|---|---|
| A passage: of a markdown doc, of a LaTeX source, of code | `{"lines": [first, last], "quote": "…", "prefix"?: "…", "suffix"?: "…", "nth"?: n}` | The file's lines, counted from 1, both included; the words marked (for code, the text of those lines, at most 20 lines); optionally a few words before and after, and which occurrence it is when the words stand more than once in those lines |
| A passage of a paper's source, on a document's PDF | `{"file": "…", "lines": [first, last], "quote": "…", "prefix"?: "…", "suffix"?: "…", "nth"?: n}` | A passage as above, of the file named, a path from the worktree's top: a `.tex` or `.bib` source of the document (*A comment on a paper's source*) |
| A region: of a PDF, of a LaTeX item's PDF | `{"page": n, "rect": [x, y, w, h], "quote"?: "…", "lines"?: [first, last], "bands"?: [[x, y, w, h], …]}` | The page, counted from 1; the rectangle as fractions of the page from its upper left, `w = h = 0` for a point; the words under it; for a LaTeX item the lines of the source where those words stand, when they are found; for words master selected on the page (not a region drawn), the box of each line they cover, at most 24, which the page underlines. The hub keeps `bands` as it came and reads nothing of it |
| A region of a picture | `{"rect": [x, y, w, h], "size": [width, height]}` | The rectangle as fractions of the picture from its upper left, `w = h = 0` for a point; the picture's size in pixels as master saw it |

Agents read each region of a picture or a PDF with `where`: the place in words, with its numbers; and a passage of a paper's source with `where` naming its file and lines.

**VS Code review.** VS Code opens a worktree's folder, whose path `GET …/worktrees` answers. It shows every changed file of kind `code` of that worktree, with its state and its facts, and takes comments and approvals as the page does; its Send carries that worktree alone.

## Questions

A holder asks master a question with options, `choose: one` (a fork of two to four options, keys A to D) or `choose: several` (two to eight, keys A to H, with the `least` and `most` to choose). Every option has a line of detail: what choosing it means, with an example. Master answers with the chosen keys, own words, or both. A question stays in the inbox until master answers it, and the answer is kept until the holder of the worktree it was asked from has read it; then the question is dropped.

## Inbox

Every item whose state is `needs_review`, every question not yet answered and every `done` notice not yet known, across all projects that are there, ordered by the priority of the project, higher first, then oldest first. It is read from the store and stores nothing of its own.

## Notify

Notify tells master what needs master, while master is away. Master's **away switch** decides: off, nothing is sent; turned on, everything that stands and was never told leaves at once. It is kept in the store and read again just before a message leaves. A new store starts with it off.

| Kind | Told when | Leaves |
|---|---|---|
| question | an agent asks | within seconds |
| review | an agent puts an item in review | after one minute |
| not picked up | what master sent is not read by the worktree's holder within five minutes | after one minute |

- **One message per project.** What leaves within seconds takes along everything else of its project that waits to be told. A message names what waits, a question's own words and its options, the items to review, at most 700 characters, then how many more follow; only what it names is told. What left before the message leaves is not named, and a project forgotten meanwhile gets none.

- **Told once.** What was told is kept in the store, so a restart tells nothing twice; a thing that left and comes back is new.

- **Never twice.** A send that may have arrived (it broke off after it was written, its answer does not say, or QQ holds it for review) is never sent again; it is listed as unsure. A send that failed is tried again, later and later, without holding back what arrives meanwhile.

- **Not picked up.** What master's Send carried, or an answer sent on its own, counts for each worktree it gave something to read. Five minutes on (`--pickup-after`) it stands as a notice `not_picked_up`, with why: no agent holds the worktree, or its holder has not read it; the holder is woken once more then (*The wake*). The holder's `read` settles it, and so does everything it had to read having left (the item put in review again, the approval replaced, the worktree gone). A new holder taking the worktree does not settle it: its `read` does. One such notice stands per worktree: a later Send gets its own wake and joins the notice that stands. Master's "I know" is not taken on it. It is kept in the store across a restart.

- **Its state** is answered by `GET /v1/notify`: the switch, whether the channel is ready (or the name of the setting that is missing, never a value), the last result, and every failed or unsure message with its reason.

- **No key in any word.** A failure's reason, a message and every log line are cleaned of the settings' values and every token, in every form they can be written.

- **Only the workspace's own hub reads the settings.** A hub on another store reads no settings folder unless one is named (`--settings`), and so cannot message master.

- **Things done is not sent.** It stands in the inbox until master knows it.

This version has one channel, QQ, which reads `QQBOT_APP_ID`, `QQBOT_CLIENT_SECRET` and `CLAW_HOOK_TARGET` from the settings folder's `env`.


## Vault

The vault is the folder `--vault` names (by default `<workspace>/00-brain`). The hub reads its folders for the page, read only, with the guards of `tree` and `doc`, and knows nothing of its layout: the page names the folder it shows. Its only write to a folder is one: the box of one task-list line of a markdown file, ticked or unticked on master's press, refused when the line is not the one master was shown. It makes no commit of it.

The vault's `01-project/<project>` is a link to that project's `openspec` folder, for master's reading in Obsidian. The hub follows no link: the page shows a project's merged docs through `tree` and `doc`, and nothing in the vault is an item.

## The coordinator

The coordinator of a project is the one session master talks with about it. It starts agents and worktrees outside the hub; the hub knows of it only the Orca terminal it runs in, which it names itself, and sends one line there when it is asked to.

- **Named by itself.** The coordinator's session names its terminal for a project with `hub coordinator --project <id>` (`PUT /v1/projects/{id}/coordinator {terminal}`). A terminal named later takes the place of the one before; an empty terminal names none. The name is kept in the store until then: the hub cannot tell that a session ended. The stream says `coordinator.changed`.
- **One line.** `POST /v1/projects/{id}/coordinator/line {line}` sends one line, 1 to 2,000 characters with no line break, to that terminal through Orca's command line, as the wake is sent: a status message whose subject is `hub: a line for the coordinator of <project>` and whose body is the line. It answers once Orca took the line.
- **The hub keeps no line.** A line is refused, and nothing is sent, when no coordinator is named for the project (409), and when the hub has no command to reach a terminal or Orca did not take the line (502, with Orca's words). The caller keeps what the line was about and tries again: the papers service keeps a job's line until it is taken, and the page keeps what master typed.
- **Who sends one.** The papers service, for a task of the Console; the page, for what master asks in a Read view. A line is master's word passed on, never a decision of the hub's.

## Media

A project's media are the large files its documents show (a video, a 3D scene, a chart's data): the folder `media/` at the top of a checkout, outside git and outside review. The hub lists nothing of it, watches nothing in it and makes no item of it. It sends one file of it at a time to the page (`GET …/media/<name>/<file>`), which draws it in the document that names it.

- **Which folder.** The main checkout's `media/`, which may be a link to where master keeps the files. With `worktree`, that worktree's `media/` when it is that same folder (the link the workspace's link step makes) or a folder inside the worktree itself; where the worktree has none, or one that leads anywhere else, the main checkout's.
- **Which file.** `<name>/<file…>` inside that folder: a plain path, no part of it starting with `.`, to a plain file. Below the folder no link is followed out of `<name>`: a link that stays inside `<name>` is the file it names, any other is not found. A folder is never listed.
- **How it is sent.** Whole (200, with its size and `Accept-Ranges: bytes`) or the part a `Range` header asks for (206; 416 for a part past the end), read from the disk as it is sent: a video is sought in, and a scene of hundreds of MB never lies in the hub's memory. `HEAD` answers the size alone. A file is sent as the type of its ending (`.png .jpg .jpeg .gif .webp .svg .mp4 .m4v .mov .webm .mkv .json .html .htm .csv .txt`), any other as `application/octet-stream`; never sniffed, sandboxed (`Content-Security-Policy: sandbox`), and asked for again before a kept copy is used (`Cache-Control: no-cache`, 304 when it did not change).
- **Whose they are.** `<name>` is free to the project. In the project of the progress pages it is the project a page reports on: a page `openspec/progress/<project>/<page>.md` names a media file as `media/<file>`, the file `media/<project>/<file>`, and the page draws it there. No other document's media are drawn.
- **A page among them.** An `.html` file is made for a frame of the hub's page. It is sent with `sandbox allow-scripts`, so its scripts run as a page of no origin, which cannot read the hub; it loads from the hub's own address and from nowhere else, and no page but the hub's can show it in a frame.

## The papers service

Requests under `/v1/papers` are passed to the service named by `--papers`, after the hub's own guards, and its answers passed back as they come; the hub keeps nothing of them. The default is `""`: they answer 404.

The service is a program of its own beside the hub (`.dev/papers`, the service `cortex-hub-papers`, by default on `127.0.0.1:46601`, which the hub's service names in `--papers`). It holds what the page's Read views show of Zotero, the Console's jobs and the candidates. Of the hub it asks two things: the projects (`GET /v1/projects`: a job belongs to a project the hub lists with its folder there) and the coordinator's line (`POST /v1/projects/{id}/coordinator/line`: one line per job asked, decided or stopped, kept by the service and tried again until the hub took it). Its own contract is `.dev/papers/README.md`.

## Commands

| Command | Does |
|---|---|
| `hub serve` | Runs the hub on `127.0.0.1:46600` (`--addr`), with its store in `.dev/var` (`--var`), and the page (`--ui`, a folder; one that holds no `index.html` is said in the log); one hub per store. `--workspace` is the workspace whose `01-projects` and `03-present` it reads (default: two folders above the store) and `--settings` the settings folder (default: `<workspace>/.settings`, read only by the hub whose store is `<workspace>/.dev/var`); `--orca` is Orca's command line for the wake (default: where Orca puts it on this system, `""` for none); `--latexmk` is the program that builds LaTeX documents (default `latexmk`, found on `PATH`; `""` for none), `--synctex` the program that reads a build's SyncTeX data (default `synctex`, found on `PATH`; `""` for none), `--build-settle` how long a document's sources must stand unchanged before it is built (two seconds), `--build-limit` how long one build may take (five minutes); `--notify-after` is how long Notify gathers (one minute), `--notify-soon` how long it gathers a question (five seconds), `--pickup-after` how long what master sent may stay unread by its holder (five minutes), `--missing-grace` how long a file must be gone (ten seconds); `--notify-platform` stands in for QQ's address, for tests only; `--vault` the vault (default `<workspace>/00-brain`), `--papers` the papers service's address (default `""`, none) |
| `hub mcp --client cc\|cx\|ag` | The MCP server an agent's CLI starts (stdio). It adds its `--client` to every call, and to `take` the terminal named by the environment's `ORCA_TERMINAL_HANDLE` when the agent names none |
| `hub coordinator --project <id>` | Names the Orca terminal of the session that coordinates the project: the one `--terminal` names, by default the environment's `ORCA_TERMINAL_HANDLE`; `--none` names none, `--show` prints the one that is named and changes nothing. It finds the hub as `hub mcp` does and prints the hub's answer, `{project, terminal, since}` |
| `hub version` | Prints the version |

**Finding the hub.** `hub mcp` takes the hub's address from `--url`, else from `HUB_URL`, else from `engine.json` in the store folder (`--var`, by default the `var` folder beside the folder of the binary: `.dev/bin/hub` reads `.dev/var`), which the hub writes at its start (`url`, `pid`, `version`, `started_at`) and removes at a clean stop.

## MCP tools (agents)

| Tool | Takes | Does |
|---|---|---|
| `take` | `dir`, `terminal?`, `agent?` | Holds the worktree that the folder `dir` (a full path: the agent's working folder) lies in. Answers the agent's id (`agent`), the `project`, the `worktree`, its `path`, the project's `repo`, who held it before (`replaced: {client, since}` or null), how many things wait to be read (`unread`), and `next`, a line of what to do. `agent` is the id the caller already holds for that worktree, which the hub's MCP server adds by itself for its own session: taking again with it changes nothing but a new `terminal`, and answers the same id. Any other take replaces the holder, also one of the same type (*Holders*) |
| `read` | `agent` | What master sent for the worktree and its holder has not read: comments per item (the item, its kind and state, each comment with its `kind`, anchor and `where`, for a region of a document's PDF or a passage of one of its sources its `source`, and `base`), the items master approved and sent (with master's note where one stands), and answers per question; and whether the worktree is `settled`: `{agent, project, worktree, comments: [{item, kind, state, base, comments}], approved: [{item, kind, note?, at}], answers, settled, next}`. It marks all of it read |
| `items` | `project`, `worktree?`, `kind?`, `state?` | Where the items in review stand: each with its kind, state (also `standing`: a paper's PDF, *A paper's PDF*), `hash`, `by`, comments (each with its `source` where it has one: found in a paper's sources, or a passage of one named by master), `marked`, `gone`, `last`, `baseline`, `check`, `unchecked` and, for a document's PDF, `paper`; of one worktree, kind or state, or all; and the project's worktrees as `GET …/worktrees` answers them; and `builds`, the builds of the LaTeX documents (*Builds*) of the worktree asked for, or with no worktree of every worktree and of the main checkout (`worktree: ""`): each `{worktree, document, pdf, state, since, errors?, undefined?}`, `document` and `pdf` paths from the checkout's top. It marks nothing read. `agent` may be given in place of `project` and `worktree` |
| `review` | `agent`, `item`, `kind?`, `need?`, `open?`, `settle?` | `item` is a path from the worktree's top (`src/loss.py`), or the whole name (`add-head:src/loss.py`) of an item of the holder's own worktree. `need: true` puts the item in review; `need: false` takes it out (a document's PDF back to `standing`); either drops its comments. `kind` is needed only for `outer`, with `open`. With `settle: true` (and no `need`), the change asked by master's note on the item's approval is made: the file as it is now becomes its base, with no new review; refused when no note stands, when the file is as master approved it, when the approval still waits for master's Send, or when the note was settled already. Gated items are refused without a standing check of another type (*Checks*). Evidence, and a file that says nothing of the content, are refused |
| `check` | `project`, `worktree`, `items: [{item, hash, kind?}]` | A clean check of each item's file as the hash given (`git hash-object` of the file read), together or not at all; `item` as `review` takes it. Refused from the holder's own type, for a worktree nobody holds, and for a file that is no longer that hash. At most 200 items; `kind` for an outer thing, whose check takes no hash |
| `ask` | `agent`, `question`, `context?`, `options`, `choose?`, `least?`, `most?` | A question for master; refused in words when the options do not fit `choose` |
| `done` | `agent`, `text` | Things done in the worktree, one or two lines (at most 1,000 characters); refused while an item of the worktree is in `needs_review` or a question from it is not answered |

A call that names a project that is not there is refused with the projects named; one that names a worktree that is not there, with the project's worktrees named.

## HTTP (the page and VS Code)

| Request | Does |
|---|---|
| `GET /v1/projects` · `DELETE /v1/projects/{id}` | List: each project with its `id`, `repo`, `docs` (the main checkout's `openspec` folder), `there`, `priority`, `created_at` and `held`, how many of its approvals wait for master's Send; higher priority first, then by name. Delete forgets one that is gone (*Projects*) |
| `PATCH /v1/projects/{id} {priority}` | Master's priority of the project: a whole number |
| `GET /v1/projects/{id}/worktrees` | The project's worktrees by name: each with its `name`, `path`, `branch`, `head`, `holder` (`{client, terminal, gen, since}` or null), `openspec` (the names of its OpenSpec changes), `waits` (items in `needs_review`), `commented`, `approved`, `held` (approvals waiting for Send), `unread` and `unread_since` (what master sent and its holder has not read: one per comment, per approval sent and per answer; since the oldest of them, `""` when none), and `settled`. A project that is gone answers an empty list |
| `GET /v1/projects/{id}/worktrees/{name}` | `{project, worktree, items, questions, notices}`: the worktree as the list gives it, its items (as `items` lists them), its questions not yet dropped (also the answered ones whose answer the holder has not read) and its notices that stand (`done` not known, `not_picked_up`) |
| `GET /v1/inbox` | Every item in `needs_review`, every question not answered and every `done` notice not yet known, over all projects, in master's priority order. An item entry is `{type: "item", at, item}`, a question entry `{type: "question", at, question}`, a notice entry `{type: "notice", at, notice: {id, project, worktree, kind: "done", agent, text, at}}`, `agent` the type of the holder that said it |
| `POST /v1/notices/{id}/known` | Master's "I know" on a notice: 200 with the notice, `known` its time; a known notice answers as it is; 404 for none |
| `GET /v1/away` · `PUT /v1/away {away}` | Master's away switch: `{away, since}`; `PUT` takes `true` or `false` and answers the switch, 400 for anything else |
| `GET /v1/notify` | Notify's state: `{away, since, channel, ready, missing, why, state, last, failed, unsure}`, as before; a message's `kinds` are `question`, `review` and `not_picked_up` |
| `GET /v1/projects/{id}/items?kind=&worktree=` | The project's items, a list, each with its `worktree`, state and facts: `hash`, `by`, `marked`, `gone`, `last`, `baseline`, `held`, `note`, `note_done`, `check` (`{by, at}` or null), `unchecked`, `comments` (each with `source` where it has one), and `paper` for a document's PDF (*A paper's PDF*); a standing PDF is listed with them. `kind=code` is what VS Code asks for; `kind=docs` every document kind |
| `GET /v1/projects/{id}/file?item=` | The file as it is now; its hash in `X-Hub-Hash` (`HEAD` answers the hash without the bytes). With `compiled=1` on a latex item, its compiled PDF, named by its path from the worktree's top in `X-Hub-Compiled` (URL-escaped, slashes kept), and `X-Hub-Compiled-Stale: 1` when that PDF is older than the item's source and its document is not `built` (*Builds*). With `base=1`, the bytes master last approved (`X-Hub-Base: approved`), or, for a file master never approved, the file in what it is compared with (`X-Hub-Base: baseline`), their hash in `X-Hub-Hash`; 404 for a file that is new. A deleted item answers 404 with `X-Hub-Hash: gone`, and its `base=1` what it held. A picture is sent as its own type, sandboxed. `compiled=1&base=1` on a latex item answers the compiled PDF as master approved it, or for an item never approved the document's PDF in what it is compared with; 404 when none |
| `GET /v1/projects/{id}/builds?worktree=&item=` | The builds of the project's LaTeX documents (*Builds*), a list by worktree and document, each `{worktree, document, pdf, state, since, errors?, undefined?}`, the main checkout's with `worktree: ""`. With `worktree`, those of that worktree; with `item`, a latex item in review, the one build of the document it belongs to: the document whose PDF is its compiled PDF, or, while none has a PDF yet, the document found the same way without asking for its PDF. An empty list when nothing is built there |
| `GET /v1/projects/{id}/tree?worktree=` | Without `worktree`: the main checkout's `openspec` folder, what is merged. With it: that worktree's `openspec` folder as it is now. Every plain file, with its `path` (from the `openspec` folder), `size`, `modified_at` and `type` (`markdown`, `latex`, `pdf`, `image`, `text` by its ending, else `other`), and `evidence` when it is evidence. Nothing whose name, or the name of a folder on its way, starts with `.`, and no link (a symbolic link, or a file with other names: a hard link), is listed or followed. A file that says nothing of the content is not listed. `exists` is false when the folder is not there; `truncated` is true past 5,000 files, 50,000 entries or 32 folders deep. It lists files, not items: what is in review is `items` |
| `GET /v1/projects/{id}/doc?path=&worktree=` | One file of that folder as `tree` reads it, read only, in review or not: a text file, a PDF or a picture, its bytes and their hash in `X-Hub-Hash` (`HEAD` the hash alone), as `text/plain; charset=utf-8`, `application/pdf` or the picture's type, sandboxed and never kept by the browser, with the guards of every look at a file. No comment or approval binds to it |
| `GET /v1/projects/{id}/asset?item=&path=` | A picture that a markdown doc links to: `item` a markdown item in review, or with `worktree=` (or none, for the main checkout) and `item` a `.md` path that `tree` lists; `path` as the doc writes it, resolved from the doc's folder, inside the worktree and with no part whose name starts with `.`, a `.png .jpg .jpeg .gif .webp .svg` file only; anything else is not found |
| `GET /v1/projects/{id}/media/{name}/{file…}?worktree=` | One file of the project's media folder (*Media*): `{name}/{file…}` its path there, the file's own name ending the address; of the worktree named, or of the main checkout. Whole, or the part a `Range` header asks for (206); `HEAD` its size alone. Anything that is no plain file inside `media/{name}` is not found (404) |
| `GET /v1/projects/{id}/diff?item=` | The diff between `base` and the file as it is now; for a file master never approved, from the file in what it is compared with |
| `POST /v1/projects/{id}/send {rounds?, answers?, worktree?}` | Master's Send: the rounds of comments (`{item, hash, comments: [{anchor?, text, kind?}, …]}`, at most 200 items, each once; a round may name a source of a paper that is not in review, with the source's hash, and is then taken to the paper's PDF: *A comment on a paper's source*), the answers (`{question, options?, text?}`, questions of this project) and every approval not yet sent, or with `worktree` those of that worktree alone (documents and code alike; a round or an answer of another worktree is refused, 400), in one transaction, all or nothing; each holder it gives something to is woken once. `{}` is a Send of the approvals that are held. A refusal names the item or the question (`add-head:src/loss.py: changed since it was shown`) and writes nothing; nothing to send is refused (400). A round on an item with no row is refused so (`404 not_found`, `<item> is not in review in <project>`): the page takes that round out, keeps its comments for master as held back, and sends the rest again. It answers the items and questions it carried and how many comments, approvals and answers |
| `POST /v1/projects/{id}/comments …` | As Send carries rounds: `{item, anchor?, text, hash}`, `{item, hash, comments}` or `{rounds}`; it is master's Send of those comments, and approvals not yet sent go with it |
| `POST /v1/projects/{id}/approve {item, hash, compiled?, note?}` · `{items: [{item, hash, compiled?, note?}, …]}` | Approve; refused when the item's hash is no longer `hash` (an outer thing has none), and for a standing PDF (400). `compiled`, for a latex item, is the hash of the compiled PDF master was shown beside it (`none` when none stood there); sent with an item of another kind, the request is refused (400). The approval waits for master's Send. A note is 1 to 2,000 characters. A list (at most 200 items, each once) is approved in one transaction, all or nothing, a refusal naming the item |
| `POST /v1/questions/{id}/answer {options?, text?}` | Master's answer; refused for neither, or for options that do not fit the question. It goes at once, as a Send of that answer alone |
| `GET /v1/stream` | Server-sent events: first `hello` (`{version}`), then `projects.changed`, `worktrees.changed` (`{project}`: a worktree came or went, or anything its entry in `…/worktrees` says changed), `items.changed` (`{project, item, review}`: the item with its hash, its facts and its comments, `review` null when it left review; also sent when a file changed on disk and when a check of it is recorded), `inbox.changed`, `questions.changed`, `notices.changed` (`{project}`), `builds.changed` (`{project, worktree, document}`: the build of that document changed its state, `worktree` `""` for the main checkout), `vault.changed`, `away.changed`, `notify.changed` and `coordinator.changed` (`{project}`: the project's coordinator named a terminal, or none) |
| `GET /v1/health` | `ok`, the version, the workspace, whether Notify can send (`ready`, or `not ready` with the name of the setting that is missing, never a value), the vault's folder (`vault`), whether the wake has a command (`orca`: `ready` or `off`), whether LaTeX documents are built (`latexmk`: `ready` or `off`), and whether a comment on a document's PDF is found in its sources by SyncTeX (`synctex`: `ready` or `off`) |
| `GET /v1/vault/tree?root=` · `GET /v1/vault/doc?path=` · `POST /v1/vault/tick {path, line, was, checked}` | The vault, as *Vault* says; an empty `root` lists the vault's top |
| `GET /v1/projects/{id}/coordinator` · `PUT /v1/projects/{id}/coordinator {terminal}` | The project's coordinator: `{project, terminal, since}`, `terminal` and `since` empty while none is named. `PUT` names the terminal, or with `""` none (*The coordinator*) |
| `POST /v1/projects/{id}/coordinator/line {line}` | One line for the project's coordinator, sent to its terminal: `{project, terminal, sent: true}`; 409 while no coordinator is named, 502 in words when the line was not taken, 400 for a line that is none |
| `/v1/papers…` | Passed to the papers service; 404 when none is named, 502 in words when it does not answer |
| `POST /v1/mcp/{tool} {client, args}` | A tool's call, as the hub's own MCP server relays it; it answers what the tool answers |

Every request must name a loopback host (`Host`), and an `Origin`, when sent, must be `http` on a loopback host: no web page reaches the hub. VS Code's plugin calls it from its extension host. `POST /v1/mcp/{tool}` takes the header `X-Hub-Client`, which only the hub's own command sends; without it it is refused (403).

The page's own files are served so that no other page can show them in a frame (`X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`) and no browser keeps an old page after a new build (`Cache-Control: no-cache`). A file served by `doc` and a picture served by `asset` are sent as their own type and sandboxed (`X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, `Cache-Control: no-store`).
