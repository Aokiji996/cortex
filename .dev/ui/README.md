# The page

Master's page of Cortex: the inbox, each project's worktrees, the review of documents (markdown,
LaTeX, PDFs, pictures, any other text) and outer things, agents' questions, and the vault. It talks
to the hub over HTTP and its stream only (`../contract`), and the hub serves it from its own
address (port 46600 by default).

The hub's contract is the source of truth for every request and answer named here. The page keeps
no copy of the hub's state beyond what it shows: it reads lists, follows the stream's events, and
reads again.

## What master does on it

| Place | What master sees and does |
|---|---|
| The side menu | **Inbox** with how many things wait, **Vault**, then "Projects · N": each project a fold chevron, its name (opens the project), `problem 2` while questions of it wait for master's answer (below, "problem N"), a dot when something of it waits for the Send, and what waits there, higher priority first; a project whose folder is gone is struck through. An unfolded project shows its worktrees and, last, its merged docs (below, "The side menu's trees"). Under the menu, the legend of the marks |
| Send the feedback | In the top bar: what waits to be sent in the project shown, or, on the inbox, Projects or the vault, in every project ("2 comments · 1 approval waiting in depth · 3 more in 2 other projects"), and the button that sends it (below, "Deciding and Send") |
| Away | In the top bar, before the connection: **Away** with its switch, off until master turns it on. On, the hub tells master by QQ what needs master; the words beside the switch say how that goes and open Notify's panel (below, "Away and Notify"). The switch is the hub's: every tab follows it. In a window 560 px wide and under it stands in the settings |
| The settings gear | At the right end of the top bar. **Notify** (off by default): a notification of this browser when an item, a question or "things done" comes to wait, told once each, from the stream; a click on one opens it (a file: its review; a worktree's code: the worktree's page; things done: the inbox); turning it on asks the browser's own permission, and a refusal is said. It is this browser's alone; the away switch is the hub's. **Theme**: Light or Dark. **Keys**: Show `?` opens the list of keys, as `?` does. Esc or a click outside closes the settings. Theme and Notify are kept in this browser |
| Inbox | What needs master across the projects, in sections (below, "The inbox"): **Questions**, **To review**, **Things done**. Approve a row without opening it (held for the Send), or Reject it (the row stays, "Rejected · waits for Send", with Remove). A worktree's code files are one row, a link that opens VS Code on the worktree |
| Projects | The projects the hub found, higher priority first (a row says "priority 5" when it has one), each with its folder. A project whose folder is gone (`there: false`) says so and has **Forget**, asked in place: `DELETE /v1/projects/{id}` takes it out of the hub's store. The page makes no project and deletes no folder |
| A project | Beside its name in the head, `problem 2` while questions of it wait. In the main column: first, when it holds a paper, **Paper** (below, "A paper's PDF"); its worktrees (below, "Worktrees"), its questions, its items under Needs review, Commented and Approved (and, in a window under 820 px, where the side menu is a drawer, its merged docs as a tree). On the right, 300 px and sticky: its folders (`repo`, and `docs`, the main checkout's `openspec` folder) and its priority. Under 1,100 px one column, that box on top |
| A worktree | Its own page at `#/p/<id>/w/<worktree>` (below, "Worktrees"): who holds it, its paper first when it holds one (below, "A paper's PDF"), what waits, what master sent that its holder has not read, what of it needs master, its items by state, and its own `openspec` folder as a tree |
| A question | One or several options, master's own words, the line of what will be sent, Answer. An answer goes at once |
| A review | The item by its kind (below), what it says (below, "What an item says"), `problem 2` at the end of the crumb while questions of that project wait, the margin of master's comments not sent yet (below, "Deciding and Send"), Reject (`r`), Approve with a note, Approve (`a`); what is said of the decision ("Approved · not sent yet"). The buttons go back to the list master came from; the keys open the next item waiting |
| A file not in review | Any file a tree lists, at the same address a review has: the same viewer, read only, a grey "Not in review": no Reject or Approve, no diff (its diff button stands disabled, "No diff"). A file of a worktree's evidence takes comments (below, "What an item says"), and so does a source of a worktree's paper (below, "A paper's PDF"); a file of the merged docs takes none. A LaTeX source shows beside it the PDF of the document it belongs to, and says when that PDF is older than the source. When the file comes into review the view becomes its review without a reload; when an item leaves review while open, the view becomes read only and says how many unsent comments this browser keeps |
| The vault | `#/vault`: the folders and notes of master's vault as a tree (`GET /v1/vault/tree`), a note opened read only in the page's viewers (`GET /v1/vault/doc`), and its tasks ticked in place (below, "The vault") |
| A Read view | `#/read/<entry>`: **Library**, **Math**, **Candidates**, **Console** and **Learn**, the five entries under "Read" in the side menu, each a view of its own on the project `library` and the papers service (below, "The Read views") |

| Kind | The review shows |
|---|---|
| `markdown` (`.md`, `.markdown`) | The doc drawn (formulas by KaTeX, mermaid by pele, pictures through `asset`), one column, with what changed since the last approval marked in place; a drawn diagram is commented on by a click on its parts (below, "A comment on a drawn diagram") |
| `text` | The text as it is, with line numbers, one column, its changes in place |
| `image` | The picture on its stage, one column, compared with the version approved in Swipe, Blink or Side by side, the regions of its comments not sent yet on it (below, "Pictures") |
| A file the tree names `type: other` | Read only, never read: "run3.pt is not a text, a PDF or a picture: the page does not draw it. It is 8 B." |
| `latex` | Both columns, the source alone or the PDF alone, by the switch at the end of the line under the review's head, beside "LaTeX · …", where it costs the decision no room (**Both**, **Source**, **PDF**, a group of pressed buttons) or `l`, which goes round them; kept in this browser (`hub.latex.columns`) for every LaTeX source, both until master picks another (`src/columns.ts`). One alone takes the whole width: the source centred at the reading measure, the PDF fitted at most at 125% of its own size; commenting works in each. In a window under 840 px both stack, the source over the PDF, and one alone fills the pane. Under 1,400 px the comments slide over the two, behind "Comments 3", and the PDF stands under the source until beside it it is drawn at about 60% (below, "The window's size"); with one alone the comments stand beside it from 840 px. An address with lines (`#/p/<id>/i/<name>/L4-5`) opens the source at them, banded for a moment, the PDF following, and shows both columns when master keeps the PDF alone. In both columns: the source with line numbers and its changes in place, left; right, the PDF of the document it belongs to, named in the pane's head: a section beside the whole paper's PDF (`main.pdf`), opened at the section's place; a source that is a document itself, or has no document above it, beside the PDF of its own name. The PDF is compared with the one kept at the last approval and follows the place read in the source, with "This PDF was built before the last change of the source" when the hub says so (`X-Hub-Compiled-Stale`), or "No PDF beside it"; while the hub builds the document anew, or its build failed, the pane says that in their place (below, "PDFs and every file") |
| `pdf` | The pages, drawn as they come near the view; zoom; "Comment on a region"; what changed since the last approval marked on the pages, and listed behind **Every change**. A paper's PDF is open for comments at any time (below, "A paper's PDF") |
| `outer` | The link (a new tab) or the command (with Copy); comments are on the whole thing |
| `code` | Never opened here: "Code is reviewed in VS Code", with the link that opens VS Code on the worktree (below, "Code review") |

A text over 5 MB is not read: its head gives its hash, and the review says "It is 12.0 MB, and the
page draws up to 5 MB." with **Open it in a new tab**; Approve, Reject and `a` stand, bound to that
hash. An item marked `gone` (its file deleted, a deletion that waits) shows what it held, read only:
the head says "Deleted · waits for you", a line says the file was deleted, the button reads
**Approve the deletion**, and a comment goes on what it held. Evidence (a file the
tree marks `evidence: true`, or an item in the state `evidence`) is read as its kind with no diff
and no decision, and takes comments.

**What changed: shown in place.** A review of a text master approved before draws what changed
since then inside the text itself: in a drawn doc, the words added on green and underlined, the
words removed struck in red where they stood, a block added on green, a block removed put back
struck, a formula changed drawn as it is now on green (a formula is compared whole, by its source,
and the old one is not drawn), a changed
property named on top, and a bar in the left gutter beside each block that holds a change (green
added, amber changed, red removed); a drawn doc is compared as drawn, against its approved text
(`file?base=1`), block by block, then word by word. In a text shown as it is (a LaTeX source, a
`.txt`), the same, line by line from the hub's diff: a removed line struck between the lines
with `−` for its number, a changed line's number on amber, an added one's on green; a line is
never wrapped, and a step to a change (as the first look when it opens) scrolls the text sideways
to a changed word past the pane's width; a LaTeX source shown with its PDF in a window under 1,400 px
opens at the beginning of its lines. The head's
button ("Changes shown" / "Changes hidden") and the key `h` hide and show them, keeping the place
on the page; the choice holds for every review and is kept in this browser. The head counts the
changes ("4 changes since your approval", "2 of 4 changes" after a step); its ↑ ↓ go to the
previous and next change, around the ends, and show the changes first when they are hidden. A
file never approved is compared with the merge base or with master's last comments (below, "What
an item says"); one the merge base does not hold says "New file", one with nothing to compare with
"First review"; a text that only differs where the doc does not show it says "No
change as drawn", and a diff that does not fit the text shown offers Reload. A LaTeX review counts
its source and its PDF: "2 changes in the source · 1 change in the PDF" when both changed, "No
change in the source · 1 change in the PDF" when only the PDF was built anew (a figure, a `.bib`
entry, a style), and "No change since your approval" only when neither changed; `h` shows and
hides both. What was removed is
never part of a quote, its surroundings or a line count: a comment's anchor and its mark are the
same with the changes shown or hidden. A LaTeX source tells where master is in it (the lines in
view, the line clicked, the lines selected, the change stepped to), for the PDF beside it.

**A comment on a drawn diagram.** Where a doc takes comments (a review that is not read only),
master comments on a mermaid diagram on its drawing; the source stays one click away ("Source"),
and words selected there are commented on as before.

| Master | The page |
|---|---|
| Moves the pointer over the drawing | The part under it is drawn in the focus colour: a node, an edge with its words, a subgraph, any words drawn; over the empty ground, the frame |
| Clicks a part | The menu of a selection opens there (Comment, Explain, Approve; Alt+E, Alt+A), on that part's words in the diagram's source: a node's words, or its id when it has none; an edge's words, or, for an edge without words, its statement (the arrow with both ends); a subgraph's title. The passage is the page's ordinary one (the line of the file, the words, what stands around them, which of several equal ones): of two nodes that say the same, the one clicked |
| Clicks the empty ground | The same menu, on the diagram's whole source: its lines and its text |
| Presses and moves (the diagram scrolled sideways, a touch), clicks a link in a node, or clicks with a modifier key | No comment: a click is a press and a release within 4 px |

A flowchart (`flowchart`, `graph`) is read statement by statement, so each node, edge and subgraph is
found by its id whatever it says (`src/diagram-map.ts`; pele's own reading of the source decides
which parts there are). Every other kind (a sequence, state, class or entity diagram, a pie, a
gantt chart, a mindmap and the rest) is matched by its words: a part stands where its words are
written, the longer words first, the first drawn of several that say the same at the first
written; a part whose words the source does not hold (a pie's percentages, a start state, an edge
without words) is commented on as the whole diagram.

A comment not sent yet shows on the drawing: the part whose place in the source holds its mark
most closely is drawn dashed in the colour of an unsent comment's mark (an Explain and an Approve
in theirs), the whole frame for a comment that stands in no part's place. This holds for a comment
made on the source too: words of a node's label, a whole statement, an arrow alone. The pointer
over a marked part says the comment's words; a click on it shows its card in the margin, and a
click on a card scrolls the drawing into view and shows the part.

What changed since the approval is marked on the drawing as well as by the frame: a changed node,
edge or subgraph in the colour of a change, a new one in green, and under the drawing one line
names what it holds no more ("Removed: LOG “Log file”, OPT → LOG"); a flowchart is compared part
by part (a node by its id, an edge by its two ends, a subgraph by its id or title), any other kind
line by line. In the source the changed words are marked as in any text. `h` hides all of it. In a
read-only view (the vault, a merged doc, the Progress view, Learn) a click on a diagram does
nothing.

**What changed in a PDF.** A PDF is compared with the version master approved: a pdf item's base
(`file?base=1`), or for a LaTeX section the PDF the hub kept beside it at the approval
(`file?compiled=1&base=1`; Approve sends the hash of the PDF shown, as `compiled`, and "none" when
no PDF stood beside it). First by the words of every page: pages that read the same are paired,
a page that reads at least half like one of the next eight approved pages changed, the others were
added, removed or moved. Then by the pictures: each page pair is drawn (at most 1,536 pixels on the
long side) and the bands where its grey differs are outlined; a page that reads the same but looks
otherwise changed ("changed: not its words"). It all runs in slices beside the drawn pages, the
pages in view first; a 10-page paper takes well under a second. The PDF says its changes once, on
its pages: a changed page is framed amber, its new words green where they stand, the bands of its
picture that changed outlined; an added page is framed green; a removed page is a dashed note where
it stood, with its first words struck. No line under the PDF's bar says what differs, that the pages
are being compared or that the changes are hidden, and no page has a label above it (its number, a
tag, the words taken out): the review's head counts the changes. A line stands under the bar only
when it says why nothing is compared (a first review, no PDF kept at the approval or none at the
merge base, the approved PDF unreadable). `h` hides all of it and keeps the page at the top where it
stood. On a pdf item the head counts the changes (each band, removed note, and added or moved
page) and `n` / `p` (and ↑ ↓) bring the next or previous to the top third of the pane, ringed for a
moment; beside a LaTeX source they step through the source, or through the PDF when the source has
no change. `f` draws the changed page in view as
it was approved, saying "as approved · f shows it as now" above it meanwhile, and `f` again as it is
now. Beside a LaTeX source the PDF
follows the source: on a scroll of the source (settled for 150 ms) the lines at its top third, on
a click, a selection or a step the lines pointed at, are looked for in the PDF by runs of three
words (`src/texplace.ts`), a bar marks their place on the page, and the PDF scrolls when that place
lies outside 15–60 % of its pane; master's own scroll of the PDF holds it for 2 s.

## Worktrees

A project's work happens in worktrees; the hub lists them (`GET /v1/projects/{id}/worktrees`) and
the page shows each one wherever master reads the project (`src/worktrees.ts`, `src/ui/projects.tsx`,
`src/ui/worktree.tsx`).

**On a project's page**, under "Worktrees · N", each worktree is a card:

| On the card | From |
|---|---|
| Its name, a link to its own page; `problem 1` while questions asked from it wait | `name` |
| Who holds it: the agent's type and name ("cc Claude Code · since 3 min ago"), or, in the warning colour, "Nobody holds it" | `holder` (`{client, since}` or null); `cc` is Claude Code, `cx` Codex, `ag` Antigravity |
| What waits: "2 to review, 1 commented, 3 approved · 1 approval not sent"; "nothing in review" | `waits`, `commented`, `approved`, `held` |
| What master sent and the holder has not read, in the error colour: "2 things you sent are not read by Codex yet · since 5 min ago"; with no holder, "1 thing you sent waits for an agent to take it · since 5 min ago" | `unread`, `unread_since` |
| `settled`, with a green border: it has items, every one approved and sent, none holding comments and none whose note waits | `settled` |
| Its branch and the first seven characters of its head | `branch`, `head` |
| Each OpenSpec change it holds, with the files of that change that are in review, each with its mark and a link to its review | `openspec`, and the project's items |
| **Code in VS Code**: the link that opens VS Code on the worktree's folder | `path` |

**A race.** Worktrees that share the name of an OpenSpec change work on the same change: master
compares them and says which one stays. They stand first, grouped in one frame under the change's
name ("race · add-head · 2 worktrees hold this change: compare them and say which one stays"),
their cards side by side in equal columns (a frame of more cards than fit scrolls sideways), so the
same files are read across. Sharing is transitive: worktrees joined through any common change are
one race, named by all the names they share (`racesOf`). The other worktrees stand after, by name.

**A worktree's own page** (`#/p/<id>/w/<worktree>`, read from `GET …/worktrees/{name}`): the crumb
`depth / add-head-cc` with `problem N` for the questions asked from this worktree; a head with
"Held by Claude Code · since …" or "Nobody holds it", `settled`, what waits, a line for what its
holder has not read, its branch and head, its folder, its changes and **Code in VS Code**. Then:

| Section | Holds |
|---|---|
| **Needs you · n** | Its questions, answered in place; its "things done" with **I know**; its items to review with Approve and Reject; its code as one row that opens VS Code |
| **Sent, not read yet** | A "not picked up" notice the hub raised for it (`not_picked_up`: what master sent and the holder has not read in time), and each question master answered that its holder has not read yet ("You answered L1 · 2 min ago · its holder has not read it yet") |
| **Commented (waits for the agent)**, **Approved**, **Evidence** | Its items in those states |
| **Its docs** | The worktree's own `openspec` folder as a tree (below, "The side menu's trees"): a file in review opens its review, any other file and evidence open read only |

A worktree the hub does not list says "No such worktree" and is drawn as soon as it comes.

**Fresh.** The worktrees of a project are read when the project is shown or unfolded and on every
`worktrees.changed` and `items.changed` of it; the worktree's page shown is read again on those
and on every `questions.changed` and `notices.changed`.

## The side menu's trees

An unfolded project shows, in this order: each worktree as a row that unfolds into the tree of its
own `openspec` folder (`GET /v1/projects/{id}/tree?worktree=<name>`), and last **docs** ·
*merged*, the tree of the main checkout's `openspec` folder (`GET /v1/projects/{id}/tree`), which
is read only: nothing in it is reviewed. A worktree's tree also stands on its page ("Its docs"), and the merged
docs on a project's page in a window under 840 px ("Merged docs").

- **A worktree's row**: the fold chevron, the branch icon and the worktree's name (a link to its
  page), its holder's type (`cc`, `cx`, `ag`) or a warning mark when nobody holds it, a red square
  while its holder has not read what master sent, `problem N` for the questions asked from it, and
  the ring with how many of its documents wait. Unfolded, its tree follows, and after the tree its
  code review: the row `vscode` (below, "Code review").
- **What a tree lists.** The hub's `tree`: every plain file of that `openspec` folder, with its
  type (`markdown`, `latex`, `pdf`, `image`, `text`, else `other`); nothing whose name starts with a
  dot, no link. The hub leaves out the files that say nothing of the content (a LaTeX build file
  beside its `.tex`, `paper.yaml`, OpenSpec's `config.yaml` of the project and what lies under its `schemas/`, what git ignores). A picture, a text that is no doc (a `.csv`, a
  `.log`) and a file the page does not draw carry their own mark beside their name, the last greyed;
  each opens, in review or read only. The page joins a worktree's tree with that worktree's items (of
  every kind but code and outer things), so an item in review whose file is gone stands, struck
  through, "deleted: waits for you", until master decides on the deletion.
- **Evidence** (a file the tree marks `evidence: true`) is listed with the book mark, opens read
  only through `doc`, and takes comments; the first comment sent on it makes an `evidence` item.
- **A folder's pictures.** A folder holding pictures, in it or deeper, has its grid beside its name
  (the grid's icon and how many: "Pictures · 6"); a press opens the grid (below, "Pictures").
- **The order.** In a folder its files first, then its folders. Files: the one named like its
  folder, then `proposal.md`, `idea.md` or `spec.md`, then `design.md`, then `tasks.md`, then by name with numbers in order (`02-` before
  `10-`). Folders by name, with `changes/`, `specs/` and `ideas/` first and `experiments/`,
  `findings/`, `records/` and `archive/` last. `[` and `]` walk the files of one tree in this order.
- **A folder that is a page.** A module of `specs/` (`specs/<module>/`) is a row of two parts: the
  chevron folds and unfolds the folder and goes nowhere; the book icon and the module's name open
  `specs/<module>/<module>.md`, else the module's first file in the tree's order, its `spec.md`.
- **The marks** (the legend under the menu names each):

  | Mark | Says |
  |---|---|
  | A ring | Needs review; the name struck through: a deletion that waits |
  | A back arrow | Commented, waits for the agent |
  | A check | Approved (the row dimmed; its title says "approved; changed since" when the file moved) |
  | A book | Evidence: read, not decided on; in no count |
  | A warning after the name | A gated document (one under `openspec/experiments/`) no check stands on ("No check stands on this version: …" on hover) |
  | A dot after the name | Master's comment, reject or approval on it waits for the Send; the project's row carries the same dot, "1 comment, 1 approval waiting to be sent" |
  | A red square on a worktree's row | Its holder has not read what master sent |
  | No mark | Not in review |

  A file's title says its mark and its facts ("needs review; Changed since you approved it; Checked
  by Codex · 3 min ago"). A folder's ring counts the files inside that wait for master.
- **Approve all.** A folder of a worktree's tree with files waiting has a check beside it (shown on
  hover). The first press arms it: "Approve all 4 files in changes/add-head"; the second, at least
  400 ms later, "Yes, approve 4 files (2 of them without a check)", approves them in one request,
  held for the Send like any approval; "without a check" counts the gated documents no check stands
  on. The files are those that wait, at any depth, save evidence and a file with master's comment
  or reject waiting for the Send. Armed, the pictures among them are looked at as a picture's own
  review looks at them: one that is cut short or damaged is approved like any other file, by its
  hash, and the confirmation says so ("Yes, approve 4 files (1 picture could not be drawn)"); the
  second press waits for that look. Escape, a press elsewhere, leaving the place, or a change of
  what waits disarms it. A refusal approves none, and the notice names the file:
  "changes/add-head/plan.md: changed since it was shown: look at it again. Nothing in
  changes/add-head was approved."
- **Guide lines.** Under an unfolded row a line runs down from its chevron to its last child, and
  an elbow turns from it into each child at the child's first line, so a file is seen to hang on
  its folder, a folder on its worktree, a worktree on its project; the line ends at the last child
  (in a worktree, at its `vscode` row). Each level has its own colour (six, then again from the
  first; the first is the project's line, or in a tree that stands alone its top folders').
  A folder's rows stand in one box (`.ft-dir`), which draws the line past all it holds
  (`styles/tree.css`). The trees beside the Read views' lists are drawn the same way
  (`read/views.css`).
- **Long names.** A name is shown whole: a project's, a worktree's, a folder's or a file's name
  that is longer than its row wraps onto further lines inside the row, after `-`, `_` and `/` and
  before a dot (never before a file's ending; `joints`, `src/text.ts`, `Name`, `src/ui/parts.tsx`),
  and anywhere where a part is still too long. The chevron, the mark, the counts and the chips
  beside the name keep to its first line; the row's title holds the whole path; the side menu
  never scrolls sideways. The same holds for the vault's tree, the Progress view's list, the rows
  of the inbox and of a project's lists, a worktree's card, and the crumb of every head.
- **Folds.** Every row that folds (a project, a worktree, the merged docs, a folder) stands folded
  until master unfolds it; a folded folder still says how many files wait inside it, and keeps its
  grid and its Approve all. What master unfolded stays unfolded and what he folded again stays
  folded, in this browser (`dirs` in `hub-ui`: at most 2,000, the newest).
- **The way to the place shown.** The worktree and the folders down to the open file stand
  unfolded while it is shown, by a link, a reload or a key alike, and its row is brought into
  sight; so do the folders above the folder whose pictures are shown as a grid, and a worktree's
  row while its page is shown. They stay unfolded when master goes on. A folder on the way that
  master folds stays folded until he goes to another place in it. Opening a place also unfolds its
  project in the side menu, once.
- **Fresh.** The hub sends no event for a file outside review, so a tree shown is read again: when
  its row is unfolded or its page shown, at every `hello`, at every change of the project's items
  or worktrees, on a return to the tab, and every 15 s while the tab is shown (redrawn only when it
  changed). A file shown read only is looked at every 10 s, and when its size or time in the tree
  moves.

## What an item says

The head of a review says, from the hub's facts (`src/facts.ts`, `src/ui/review-head.tsx`):

| Fact | Head |
|---|---|
| Where it is | The crumb: the project, the worktree (a link to its page; "merged" for a file of the merged docs) and the item's path from the `openspec` folder. All of it is shown: short of room the crumb wraps onto further lines (at the names' joints, or anywhere), the head grows with it, Back keeps to the crumb's first line, and what no longer fits beside the crumb (the state, the diff, the decision) stands on a line under it; the head never scrolls sideways. While questions of the project wait for master's answer, `problem 2` ends the crumb (below, "problem N") |
| Its place | `‹ 3 / 12 ›`: where the file stands among the files of its tree; the arrows go to the previous and next file, as `[` and `]`; the ends are disabled |
| Who put it in review | "Marked by Claude Code" (`by` is an agent type), or "No agent marked it: the file changed" (no agent marked it as it is now). An inbox row leaves an empty "by" out: "Markdown · no agent marked it · just now" |
| `last` | "Changed since you approved it", "Changed since you sent it back" |
| `gone` | "Deleted · waits for you", Approve the deletion (above); the approval is sent with `hash: "gone"` |
| A paper's PDF (`standing`) | "Open for comments", and "Waits for no approval"; a line under the head: "Open for your comments at any time; it waits for no approval. Select words or draw a region on a page, then Send: …". No Approve, no Reject; `a` and `r` say "…/main.pdf is open for your comments and waits for no decision: comment on it, and Send." (below, "A paper's PDF") |
| Evidence | "Read, not decided on": no Approve, no Reject, no diff; `a` and `r` say "…/findings/a.md is evidence: you read it and decide nothing on it."; comments go, and the hub makes an evidence item of the first one sent on an evidence file |
| `check` | "Checked by Codex · 3 min ago" (a check's `by` is an agent type). A gated document, one under `openspec/experiments/`, with none says "No check stands on it"; any other document says nothing of a missing check |
| `unchecked` | "Approved without a check" |
| Never approved | Compared with what `src/compare.ts` names: the text master was shown when the comments on it were sent, when the file changed since ("1 change since your comments", only what changed since marked); else the merge base (`file?base=1`, `X-Hub-Base: baseline`: "4 changes since the merge base"); a file the hub says the merge base does not hold (`baseline: false`) is shown whole, "New file", with no request |

- **The text at the Send of comments** (`src/commented.ts`): when master's Send carries comments on
  a markdown, LaTeX or text item never approved, the text master was shown (the open review's, or
  the file read again while its hash is still the one the comments were bound to) is kept in this
  browser's IndexedDB (`hub-ui-commented`), the last 200 items. Every approval drops it. A text
  shown as it is (a LaTeX source, a `.txt`) is compared with it line by line by the page itself
  (`unifiedDiff`, read as the hub's diff).

- **What is decided is what was shown.** Every comment and approval carries the hash of the bytes
  drawn (a LaTeX item's: its `.tex`). When the file changes on disk (the stream's `items.changed`,
  a look every 10 seconds, a return to the tab) the review reloads at once, or, while a comment is
  unsent or being written, says "This file changed since it was shown" and offers Reload. After a
  reload each unsent passage is looked for again; one whose words are gone is marked. A PDF is
  read anew only when its own bytes change (a LaTeX item's `.tex` alone leaves its PDF as it is),
  and a new PDF is shown at the page master was reading.
- **Pictures.** A markdown picture is loaded through `asset` (for an item in review `item=<its
  name>`; for a file read only `item=<its path from the openspec folder>` and `worktree=<name>`,
  none for the merged docs), from the doc's folder as the doc writes it. A wiki embed `![[name.png]]` is looked for beside the doc, at the `openspec` folder's top,
  then in an `attachments` folder beside the doc and at the top, one after another. Obsidian finds
  it anywhere in the vault; the hub serves a picture only by its path, so a picture elsewhere is
  named in its place ("image not loaded: …"), as is any picture the hub does not serve. A click
  on a doc's picture, or Enter on it, opens it larger (below, "Pictures"); one whose bytes are cut
  short stands as the page's notice ("broken.png could not be drawn whole: …: it is cut short.").
- **Obsidian's ways, as a paper's note uses them.** A comment `%% … %%` (on lines of its own, over
  several lines, or inside a line) is hidden as Obsidian hides it: the regions of a note
  (`%% begin review %%` … `%% end review %%`) and its hidden state are kept out of the drawn text.
  A lone `%%`, or one that would close only past a code fence, is shown as written. A field on a line of its own
  (`> ai_score:: 7`) keeps its line. A wiki link to a page that is neither in review nor a file of the same tree (a math chapter,
  `[[05-math/<category>/<Chapter>]]`) is its words, no link, with what it names in its title. A
  figure cited as `[Fig. 1](zotero://open-pdf/library/items/<key>?page=1)` opens that page in Zotero.
- **A paper's note drawn on the page.** Master said, "this note page not rendering correctly". A
  `dataviewjs` or `dataview` fence stays folded as "Dataview script · not run on this page". Master
  can unfold it to read its source. When the note holds paper state, even inside a comment, its
  first Dataview fence shows a card with the status, Rate and Interest out of five stars, AI score
  and the code link. The card reads what the file says. An `ad-` fence is a callout with its title.
  `collapse: closed` folds it and `collapse: open` leaves it open with a fold. Its body is drawn
  as markdown and comments point at the lines of the file. `<mark>` is a highlight. A mark with a
  hex background colour takes the nearest of Zotero's eight annotation colours, drawn strong (below,
  "Highlights and marks"). `<br>`, `<br/>`
  and `<br />` start a new line.

## Pictures

A picture (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, kind `image`) is reviewed in one column
(`src/ui/viewers/picture.tsx`).

| What | The page |
|---|---|
| The stage | The picture fitted to the column; zoom with the buttons, `+ − 0 1`, Ctrl and the wheel, a double click; a drag pans once it is larger; the level in percent; a ground of Light, Dark or Checkerboard, kept in this browser (`hub.picture.bg`) (`src/ui/stage.tsx`, `src/zoom.ts`) |
| A picture changed since master approved it | Compared with the version approved (never approved: with the one in the merge base, when `src/compare.ts` names it). **Swipe** first: the version approved under the one now, a handle between (dragged, or the arrow keys), one column. **Blink**: the two in turn, `f` flips them by hand and stops the blink, Play and Pause. **Side by side**: two stages, zoom and pan locked. The mode master picks is kept in this browser (`hub.picture.compare`); `h` hides and shows the comparison in every mode. The head says "Changed since your approval"; `n` and `p` say a picture is compared as a whole |
| A first review, the same bytes, nothing kept | "First review"; "No change since your approval"; "Nothing to compare" (the version approved was not kept) |
| Comment on a region | The button turns the pointer into a cross on the picture as it is now (in Side by side, or with the comparison hidden): a drag draws a box, a click a point (under 4 screen pixels both ways), Escape stops. The region's menu offers Comment, Explain and Approve (Alt+E, Alt+A). The anchor is the hub's `{rect, size}`; the margin says "The region at the upper left, 30% × 20%". At the Send the hub adds its own words for the agents (`where`): "on changes/add-head/figures/curve.png, the region at the upper left, 30% × 20% (from 10% across and 10% down; the picture is 320 × 200 px: …)"; the page shows them nowhere. The regions not sent yet stand on the picture as boxes and points, their kind's colour; their border keeps its width at any zoom. A region sent is drawn no more (below, "Deciding and Send") |
| A damaged picture | Its bytes are looked at before they are drawn (`src/pictures.ts`: each chunk of a PNG, the segments and the scan of a JPEG, the blocks of a GIF, the chunks of a WebP; a PNG's picture data unpacked and counted): one cut short or damaged is not drawn, "figures/loss.png is not whole: its header says 400 × 300 px, but it ends inside its picture data, with no end chunk (IEND): it is cut short.", with Open it in a new tab; the button reads **Approve unseen**, and `a` says "loss.png could not be drawn: approve it with the button, unseen, or send it back." One the browser drew as one flat colour (looked at in a worker of the page's own, `src/flat-worker.ts`) says so; the button reads **Approve as drawn**, and `a` does not take it |
| The lightbox | A click on a drawn doc's picture, or Enter on it, opens it over the page on the same stage; Escape, the close button or a click outside closes it, and the focus goes back to the picture (`src/ui/lightbox.tsx`). A progress page's picture opens instead in the component library's own view, the one its export opens (`enlargeInPart` in `src/present.ts`, the part's `enlargePicture`; below, "Progress pages"); the lightbox stands in for it when the part cannot be loaded |
| A folder's pictures as a grid | `#/p/<id>/g/<worktree>:<folder>` (nothing before the colon for the merged docs): a thumbnail, a name and the mark of each picture in the folder and deeper, by name; a thumbnail is read through `doc` when it comes in sight, one cut short says why in its place; a press opens the picture, in review or read only (`src/ui/grid.tsx`). Opened from the folder's "Pictures · n" in the docs tree |
| A picture not in review | The same stage, read only: no region, no decision |

## PDFs and every file

| What | The page |
|---|---|
| Every file | The tree lists every plain file with its type. A `.csv` or a `.log` opens read only as text with line numbers, and in review (kind `text`) is reviewed as a `.txt` is. A file the page does not draw (a `.pt`) opens as "run3.pt is not a text, a PDF or a picture: the page does not draw it. It is 8 B." |
| A large text | "It is 12.3 MB, and the page draws up to 5 MB.", Open it in a new tab; Approve, Reject and `a` stand, bound to the hash its `HEAD` gave |
| Open in a new tab | On the PDF's bar, and in the words of a PDF the page cannot read: the PDF from the hub (`file?item=`, a latex item's `&compiled=1`, `doc?path=` read only, `vault/doc?path=` in the vault) |
| PDF comparison | On a PDF reviewed on its own, **Every change** in the PDF's bar, or `i`, opens the list of every changed page with a link ("Page 2 · changed words", "Page 3 of the version you approved · removed", "Page 4 · added", "Page 5 · moved from page 3", "changed: not its words"); a link closes it, shows the changes when they are hidden and brings that change to the top third of the pane, ringed. `i` on a PDF with nothing to list says why. Beside a LaTeX source there is no list and `i` does nothing: the head counts the PDF's changes and the pages show them |
| Words selected on a PDF | A comment on them is drawn as a passage of a text is: each line they cover underlined (`bands` of the anchor, the box of each line as fractions of the page), a broken line while it waits for the Send. A region drawn by "Comment on a region" is a box |
| A comment on a PDF region follows its words | A comment not sent yet, and on a paper's PDF one sent too (below, "A paper's PDF"): any other sent one is drawn no more (below, "Deciding and Send"). When the PDF is built again and the words under its region moved (the review says "This file changed since it was shown"; after Reload), the region is drawn where they stand now (runs of three words vote for the place, the one nearest its page), keeping its offset from their line as kept in this browser when it was drawn (`hub.pdf.offsets`), else centred on it; its title says "moved with its words". A region whose words are still under it, or are not found, stays as drawn (`src/pdfplaces.ts`) |
| The build of a LaTeX document | The hub builds a document's PDF by itself whenever a file it is built from changes, and answers the build's state (`GET /v1/projects/{id}/builds?item=<the latex item>`: the build of the document the item belongs to; contract, "Builds"). The page reads it when a latex item in review opens and at each `builds.changed` of its worktree, and says it over the PDF's pane, above what scrolls, so that it stays in sight wherever the PDF is read (a section opens it pages down); the line "This PDF was built before the last change of the source" is not shown beside it: for a document that waits or is being built (`waiting`, `building`), one quiet line, "This PDF is being built anew. The one shown is from before the last change."; for a build that failed, "The build of paper/main.tex failed. The PDF shown is the last good one.", with the error lines of the log under it as text, scrolled inside the note when they are many. A built document gets no word. Where no PDF is there yet, the same stands in the place of "No PDF beside it": "paper/main.pdf is being built. There is no PDF yet.", or "The build of paper/main.tex failed. There is no PDF yet." with the error lines. **When a build ends**, the new PDF is read and shown without a reload of the page, at the page master was reading; while a comment is unsent or being written the review says "This file changed since it was shown" and offers Reload, and the comment is kept. Master's decision is not held back by a build: Approve and Reject stand as before. A hub that knows no builds (it answers 404), or builds none (an empty list), changes nothing and is no error. A source that is not in review shows no build (`src/build.ts`, `readBuild` in `src/store-open.ts`) |
| A section beside the whole paper's PDF | The hub answers `file?compiled=1` of a LaTeX item with the PDF of the document it belongs to (walking up from the item's folder, the first folder that holds a `.tex` with `\documentclass` and a PDF of its name; of several such documents in one folder the one that names the item, else the first by name) and names it in `X-Hub-Compiled`, a path from the worktree's top; the pane's head names that file (`changes/method/paper/main.pdf`). No PDF is cut out for a section. The pane **opens at the section's place**: scrolled to where the source's first words stand in the PDF, before master does anything, and then follows the place master reads in the source. **The section's span** runs from the page of its first words to the page of its last (to the PDF's end when the last are not found): the head's "1 change in the PDF", and `n` / `p`, count and step through the changes inside the span; a change on another page is drawn where master scrolls to it and is not counted. A place is taken only when a quarter of the words' runs agree on it (`spanOf` in `src/texplace.ts`); where the section's words are not found the PDF opens at its top and one line says "The place of this section was not found in changes/method/paper/main.pdf: it is shown from its top." A comment on a region of the PDF is the section's item's, with the page of the whole PDF. A source that is not in review is shown the same way, the document found from the tree by the hub's rule (`documentPdf` in `src/store-open.ts`): of two documents in one folder, `handout.tex` and `slides.tex`, a part that `slides.tex` takes in (`\input{parts/01-opening}` outside a comment, however the name is spelt in its braces: with or without `.tex`, with spaces around it, a leading `./`, or its folder and its name in two braces, `\import{parts/}{01-opening}`; `namesFile`) stands beside `slides.pdf`, read only as in its review. Where no folder on the way up holds a document, the PDF of the section's own name beside it is shown |
| The PDF kept at an approval | The PDF beside a section is compared with the PDF kept at master's last approval, or, when that approval kept none (an Approve from the inbox while the PDF was older than its source), with the one kept at the approval before. "No PDF was kept at any of your approvals of this section" only when none ever was. A section never approved whose source stands at the merge base is compared with the PDF beside it there (`file?compiled=1&base=1`, `X-Hub-Base: baseline`): its words say "the PDF at the merge base" where they would say "the version you approved". With none there the PDF is shown whole: "No PDF at the merge base to compare with: it is shown whole." |

## A paper's PDF

The PDF of each LaTeX document of a worktree is open for master's comments at any time: the hub
keeps it as an item in the state `standing` (contract, "A paper's PDF"), with `paper` (the document,
the PDF's pages, when it was written). It waits for nobody: no inbox row, no mark in the trees, not
among what `j` and `k` walk, no Approve or Reject; while it holds master's comments, its worktree is not settled. The writer puts it in
review at the last gate; then it is decided as any PDF.

| What | The page |
|---|---|
| The project page, and a worktree's | First, **Paper**: one row per worktree's document PDF (its path in the `openspec` folder, the worktree (not on its own page), its pages, where its build stands as the hub's `builds` say it: "built 3 min ago" when the build ended, "being built", "its build failed …", the comments with the writer and those not sent), with one line above: "Open for your comments at any time; it waits for no approval. The writer works each comment into its section." A row opens the PDF full width beside the comment margin, with every tool (select words, Comment on a region, zoom). On the project's page, a paper the merged docs hold (a PDF beside a `.tex` of its name) and no worktree does says it in one line: "paper/main.pdf: nobody holds this paper, so it takes no comment. The coordinator opens a change for it; …" (with worktrees that hold none: "no worktree of it holds this paper as a document the hub builds, so none is open to your comments. The main checkout is never reviewed.") (`src/paper.ts`, `src/ui/paper.tsx`) |
| Its comments | Written, kept and sent as any. Once sent they stay, unlike any other comment: on their words on the pages (a solid line), and in the margin under "1 comment sent: with the writer until it works it in", each card with its kind, its age, its words, "not read yet" or "read by the writer", and where the hub found it in the sources (`source`): "paper/sections/method.tex · lines 4–6 · by SyncTeX" (or "by its words"), a link that opens the source at those lines; or "Not found in the sources: <why>. The page and the words show the place."; "Being looked for in the sources." while the hub makes the SyncTeX data. A sent mark follows its words when the PDF is built again, as an unsent one does |
| Since your comments | The Send of comments on it keeps the PDF master was shown in this browser's IndexedDB (`hub-ui-commented`, its own store, the last 6 PDFs); once the PDF changed, it is compared with that one: "2 changes since your comments", the pages marked, Every change, `f` (`src/commented.ts`, `pdfBaseOf` in `src/store-open.ts`) |
| The writer deals with them | `review {need: false}` drops its comments: the cards and the marks go, and the PDF stays open |
| Its sources | A `.tex` or `.bib` file of the document's folder (or below: `sections/02-method.tex`) that is not in review opens "Open for comments" in place of "Not in review", with no decision and no diff, under the line "Open for your comments at any time; it waits for no approval. Select words in the source or on the PDF, or draw a region on a page, then Send: the writer works each one into the paper." (a `.bib`, one column: "Select words, then Send: …"). Words selected in the source take Comment, Explain and Approve as anywhere; words or a region of the PDF beside it, as on the PDF's own page. A passage of the source is kept in this browser under the source's own name, bound to the source's hash, and the Send names the source (`{item: <the source>, hash, comments}`): the hub takes it to the paper's PDF, at its file and lines (contract, "A comment on a paper's source"). A region of the PDF, and Comment on the whole paper, are the PDF's own, bound to the PDF shown. The document is found as a source's PDF is (`documentPdf`), the paper being the item of that PDF; the deepest paper's folder that holds the source until the source is read (`paperOfSource` in `src/paper.ts`). A source of the merged docs, and one whose document's PDF is no item, stay read only; a source in review is reviewed as any LaTeX item, its comments its own round. A source that comes into review while a comment on it waits becomes its review, the comment found again by its words |
| One list of the paper | The margin of a source and the PDF's own margin list the paper's comments whole (`paperDrafts`): those not sent, on the PDF and on each source not in review, in the order written, and those sent and still with the writer, each with its place: "Page 2 · words on one line", "02-method.tex · line 4". A click shows the place: a region in the PDF, a passage of the source shown in the source (both columns come back for it when one is shown alone), a passage of another source opens that source's page at its lines. Edit and Remove act on the comment where it is kept. A comment on a source, sent, stays marked in the source (a solid line) and in the list until the writer deals with it, as a region stays on the PDF. The head's count, "Comments n", the phone's foot, the tree's dot and the Paper row's "n not sent" count the paper's comments whole; the row's "n comments with the writer" counts the sent ones of both kinds |

## Deciding and Send

Nothing master gives reaches an agent until master's Send, save an answer to a question, which
goes at once. What a Send carries waits for the worktree's holder, who gets it at its next `read`;
until then the worktree counts it as unread (above, "Worktrees").

The decision stands at the right end of a review's head as one group, Reject, Approve with a note
("With a note" in a narrow pane) and Approve, always on one line: short of room, the crumb wraps and
the group moves whole to the line under it, never split. In a `medium` window (below, "The window's
size") the head is one line and the group is a bar at the foot of the review, the note's box over it.

| Master | The page |
|---|---|
| Writes a comment (Comment, Explain or Approve on a passage, below) | It stands in the margin "not sent", with Edit and Remove, kept in this browser (also over a reload, and seen by every tab), bound to the hash of the bytes shown. The top bar counts it. j and k pass over the item |
| Presses Remove on an unsent comment or reject | It goes; the notice "Comment removed · Undo" stays 6 s, and Undo puts it back where it stood |
| Presses Approve (`a`, or a row's Approve) | `POST …/approve` at once: final, held by the hub until the Send (`held`). It leaves the inbox; the head says "Approved · not sent yet"; an approved item offers no Reject. Its unsent comments stay for the Send: the button reads "Approve with 2 comments", the head "Approved · 2 comments go with the Send: it comes back to you once they are worked in" |
| Presses Approve with a note | A box under the head (1 to 2,000 characters, Ctrl+Enter); approved with that note, held like any approval. The head says "Approved with a note · the agent makes the change your note asks", and "· changed as your note asked" once the agent settled it. Only this gives a note |
| Presses Reject (`r`, or a row's Reject) | An unsent comment with no words, waiting for the Send: "Rejected · waits for Send", with Remove; a row stays in the inbox and says so. With comments unsent, `r` adds nothing: they send it back, and the page moves on |
| Presses Send the feedback (or `s`, on any page) | One `POST …/send` per project, its rounds in the trees' order (each `{item, hash, comments: [{anchor?, kind?, text}]}`); the hub adds every approval it holds. The notice: "Sent to depth: 1 comment, 1 reject, 2 approvals". The comments sent leave the page at once (below, "A comment sent is shown no more"). On the inbox, Projects or the vault: each project with something waiting, higher priority first, one notice line each |
| Sends while the file of a comment changed | Nothing is sent (all or nothing): "changes/add-head/t1.md changed since your comment was written: open it, look again, then Send"; its comments stay, marked "the file changed". Opening the file as it is now binds them to it again |
| Sends while an item of a comment has left review | An item leaves review while a comment on it still waits in this browser: a new file deleted before it was ever approved, a changed file that is again what it is compared with, a file git came to ignore. The hub refuses such a Send whole (`404 not_found`, "… is not in review in …"); the page then marks that item's entry held back (`gone`) and sends again at once without it, in the same press, and again while the refusal is of that kind, so the rest goes: "Sent to depth: 2 comments, 1 approval. Held back: 1 comment on changes/…/aria_gen2/demo.json, which is no longer in review." (several: "Held back: 3 comments on 2 files that are no longer in review."; nothing else waiting: "Nothing was sent to depth. Held back: …"). What is held back is never sent, never counted as waiting, and never lost: the bar shows a chip, "1 held back", and its list names each item ("depth · no longer in review", its path) with every comment's words (a passage's quote, the kind of an explain or an approve, "rejected" for a reject) and a Drop per item; Drop removes the entry, and the notice's Undo puts it back for 6 s. A reload keeps it. When the hub lists the item in review again the mark goes, and the entry waits as before, bound to the bytes it was written on |
| Sends while a comment is being written in this tab | "A comment is being written on plan.md: it is not part of this Send"; the button reads "Send as it stands" and a second press sends without it |

- **What waits to be sent** (`src/send.ts`): this browser's unsent comments and rejects on a project's
  items (an entry per item: `{hash, list}`; a bare list kept by an earlier page reads as unsent and is
  bound at the item's next open), and the hub's `held` approvals of the project (`GET
  /v1/projects`). An entry marked `gone` (its item left review, above) is held back: it is no part of
  what waits. No list of what goes is shown; the one list of the bar is of what was held back.
- **Sending** marks the drafts `sending` in this browser until the answer is back, so a second tab
  never sends them twice; an answer lost on the way is settled by reading the items: a draft the
  hub holds (the same words as it keeps them, kind and anchor) is dropped, the others are unsent
  again. Another tab's Send empties this tab's bar and margin through the browser's storage.
- **A comment sent is shown no more** (save on a paper's PDF open for comments: above, "A paper's
  PDF"). Master: "the comments will be cleaned when it was sent to the
  agent", and "no need to keep it until the docs approve". From the moment a Send succeeds, a
  comment it carried is shown to master nowhere on the page: the margin has no group of sent
  comments and no card of one, no mark of it is drawn on the text, on a PDF or on a picture, the
  button "Comments n" counts the unsent ones alone, and a row of a list says nothing of it. With
  nothing unsent the margin says its hint ("Select words to comment on them: Comment, Explain
  (Alt+E) or Approve (Alt+A)."; on a markdown doc, "Select words to comment on them, or click a
  part of a drawn diagram: …"). A reload, another tab and another browser show none of them
  either. What is not the comment itself stays: the item's state ("Commented", the tree's back
  arrow, "Commented (waits for the agent)"), the notice of the Send, and "1 change since your
  comments" when the agent's next round comes (above, "What an item says"). The hub keeps a sent
  comment for the holder until it is dealt with (the contract's "What master sent reaches the
  holder") and `items` still answers it. The page reads those comments as a fact only: to know a
  sent draft again after a lost answer (above).
- **Approve without a check.** A gated document (one under `openspec/experiments/`) that the hub
  says no check stands on (`check: null`) reads "Approve without a check", and once approved the
  head says "Approved without a check" (the hub's `unchecked`). Any other document reads "Approve".
  Master is never gated: the button always approves.

## Comments and boxes

- **Explain and Approve on a passage.** Words selected, or a region drawn on a PDF (its menu opens where the drawing ended),
  offer **Comment**, **Explain** and **Approve**. Explain opens the box with "What is unclear here?
  (optional)": empty, the hub keeps it as "Explain this passage". Approve adds at once an unsent
  comment of kind `approve` on the passage, marked with a green double line: the agent takes that
  passage alone. Alt+E and Alt+A do the same, also from inside the box of a new comment (Alt+E makes
  it an Explain, its words kept; Alt+A approves its passage). A press held down acts once, and the
  same passage is not approved twice (`src/keys-comment.ts`).
- **A comment card** (of a comment not sent yet: a sent one has none) says its kind (Comment,
  Explain, Approve, Reject), its age ("3 min ago", the date and time on hover), two lines of its
  passage with the whole on hover, and "Show the passage" when it is longer.
- **Boxes grow** with their words: a comment, an approval's note, a question's answer. None scrolls
  inside (`src/grow.ts`, a textarea marked `data-grow`).
- **Each tab keeps the comment it writes** (`src/composing.ts`): under a key of its own in this
  browser, so two tabs on one file keep their own words, and a reload keeps them. A tab closed with
  words in its box leaves them for the next tab that opens the file; a tab that comes back to words
  another tab took meanwhile says "Your comment on this file was taken by another tab of this browser
  while this tab was away: add or drop it there." While this tab keeps words on a file it does not
  show, a row under the top bar says "Your words on plan.md · Show". Which tabs are open is known by
  a Web Lock each holds; a copy of a tab (Duplicate tab) takes a new name and none of its words.

## The inbox

The inbox is what needs master across the projects (`GET /v1/inbox`), in sections, each with its
count in its title; the view's head counts them all ("5 things need you"). A section with nothing
is not drawn; with nothing at all: "Nothing waits for you". The rows of a section keep the hub's
order: by master's priority of the project, higher first, then oldest first.

| Section | Its rows |
|---|---|
| **Questions** ("each answer goes at once") | A question's row, with its project, its worktree and the type of the agent that asks; it opens the question |
| **To review** | An item's row (its path, project, worktree, kind and facts) with Approve and Reject; a worktree's code as one row, a link that opens VS Code on the worktree |
| **Things done** | A worktree whose holder says its things are done: "depth / tune-loss · things done", the holder's one or two lines under it, "Antigravity says · 3 min ago". Its one button, **I know** (`POST /v1/notices/{id}/known`), takes it away; until then it stands |

- **What is counted.** The side menu's Inbox count and the title ("(5) Cortex") count every row of
  these sections: an item, a worktree's code once, a question, a "things done". A worktree whose
  code was sent back (any of its code items `commented`) has no code row, and no count includes
  its code.
- **A notice on any page** tells of a new question (below, "The shell").
- **This browser's Notify** (the gear) tells of an item, a question and "things done" as each comes
  to wait (`newWaiting`, `src/inbox.ts`).
- **What the hub sends** (`src/types.ts`): `{type: "item", at, item}`, `{type: "question", at,
  question}` and `{type: "notice", at, notice: {id, project, worktree, kind: "done", agent, text,
  at}}`. An entry of a type the page does not know is passed over. `inbox.changed`,
  `questions.changed` and `notices.changed` say when to read again.

## The vault

`#/vault` shows master's vault (`src/ui/vault.tsx`), which the hub reads and the page never writes
but for a task's tick.

| Part | What master sees |
|---|---|
| The tree | The folders and files of the vault from `GET /v1/vault/tree?root=<folder>`, folders first, every folder folded until master unfolds it: the view opens on the top folders and files only. What master unfolds stays unfolded in this browser over a reload, kept with the other trees' folds (`hub-ui`'s `dirs`, under the key `foldKey('', 'vault', <folder>)`), until a press folds it again. Back from a file (its address `#/vault/<path>`, then **Vault**), the folders on the way to it stand unfolded and its row is marked, and nothing else; they are the place's, not kept, and a press folds them until master goes elsewhere. **Folder** is a box that names the folder the tree starts from (empty: the vault's top), kept in this browser (`hub-ui-vault`); a folder the vault does not hold says so ("The vault has no folder …"). A tree the hub cut short says "The folder holds more files than are listed here." |
| A file | `#/vault/<path>` (the path is one encoded part): read through `GET /v1/vault/doc?path=`, drawn by the page's own viewers (a note as markdown with its formulas, diagrams and pictures, a text with line numbers, a PDF, a picture), read only: no comment, no decision. **Vault** in its head goes back to the tree |
| A task | A click on the box of a task (`- [ ] …`, `- [x] …`) of a note ticks or unticks it: `POST /v1/vault/tick` with `{path, line, was, checked}`, where `was` is the line as the page read it. The hub answers the line as it is now and the note is drawn again. When the line changed meanwhile the hub refuses (409): the page says "The line changed since it was shown: …" with the hub's words, ticks nothing, and reads the note again |
| Fresh | `vault.changed` reads the tree and the open file again |

## Progress pages

A progress page is a Markdown file `progress/<project>/<page>.md` of the `openspec` folder of the
project `progress` (`03-present/progress`). It is reviewed like every document, and its component
calls are drawn in place (`src/markdown.ts`, `src/present.ts`, `test/unit/progress.test.ts`,
`test/browser/progress.test.ts`). Any other document reads the same lines as text.

| Part | What master sees |
|---|---|
| A call | A line `::chart{…}`, `::svg`, `::html`, `::splat`, `::pointcloud`, `::video`, or a block `:::compare … :::`, drawn by the component library's own component (`.dev/present/components`), which the page loads the first time a page holds a call (`.dev/present/part`, built apart with React: `chunks/present-*.js`; Plotly, three.js and Spark each load when a chart or a scene needs it). Master sees the drawing and, under it, its caption. A call that is new or changed since master was shown it (since the approval, or the text master commented on) is drawn as it is now, framed in the diff's colour, with one quiet word above its top left corner, **New** (green) or **Changed** (amber); one taken out is drawn as it was, faded in a dashed red frame, its caption struck, under **Removed**. No word, no frame and nothing removed with the changes hidden (`h`) |
| A caption | Every figure of a page has one, and master comments on a figure by its caption: its words are selected like any sentence. A call's caption is the value of `caption="…"` in its braces (for `:::compare`, its label in brackets when it has no `caption`); a Mermaid block's stands after the language (```` ```mermaid caption="…" ````); a picture's is its title, else, for a picture alone in its paragraph, its words in brackets. The page draws the caption itself as the doc's text (`src/markdown.ts`), and the library draws none here. A call's caption is the caption's own characters of the call's source, one element in their place in it: a passage of it is a passage of the call's line, found again as any passage is, and a changed caption is marked in it word by word. A figure without a caption shows one line in its place, "No caption: nothing to comment on.", with where to write one; the check of a page (`.dev/present/scripts/check`) reports it |
| A call's source | Hidden: only the caption is left of it. It is shown, as one line with the caption in its place, when the component could not be drawn, when a comment stands on words of it outside the caption (a comment made on a whole call before captions were commented on), and when master presses the source switch. A call that is new, changed or taken out shows no source by itself: its switch shows it, and there what changed is marked as in any text |
| A figure's tools | A small bar of picture buttons in the figure's top right corner (the library's, `Figure.tsx`), shown while the pointer is over the figure or the keyboard is on one of its buttons, always and dimmed on a screen that does not hover: a chart's **Zoom in**, **Zoom out**, **Show the whole**, **Select a region to zoom** and **Enlarge**, the page's **source** switch (in review only), an enabled 3D scene's **Reset view** and **Disable**, and **Fullscreen**. Each is named by its `aria-label` and its `title`; no button with words stands under a figure |
| A figure looked at closely | A picture (the page's own `<img>`, `role="button"`, cursor zoom-in) or an SVG opens on a click, or Enter, as large as the window over the page, in the library's view: the wheel zooms at the pointer down to single pixels, drawn sharp past 1:1; a drag moves it; a double click flips between the whole and 1:1; `+` `-` `0` `1` and the arrows do it from the keys; a line says the zoom and the pixel under the pointer. A chart moves under a drag, zooms under the wheel, shows the values of every series at the pointer's x, and its **Enlarge** opens it over the page with the same tools. The view is a modal dialog: the page's keys and scrolling stop behind it; Escape closes it and the focus goes back. A selection of a caption's words, and a click that ends one, open nothing: the caption is commented on as before (`.dev/present/README.md`, "A figure looked at closely") |
| A comparison of any number of items | A `:::compare` of two items or more (pictures, charts, SVGs, HTML files, videos, splats, point clouds) is drawn by the library through the part: two pictures of the same proportions or two videos under a divider, anything else in a grid of labelled cells. Zooming one picture zooms them all to the same place; moving or hovering one chart moves or shows all at that x; a drag turns every scene alike (scenes of one place through one camera, others each framed on its own). A click on a cell, its label or the keys 1 to 9 show one alone in the frame; 1 to 9 and ←/→ swap at the same view ("Baseline · 2 of 3"); Escape goes back. The scenes wait behind one Enable and draw in one canvas. The keys a comparison takes (1 to 9; the arrows and Escape while one is alone) stop there and do not reach the hub's own (`.dev/present/README.md`, "A comparison of any number of items") |
| Its files | A file named `media/<file>` is the file `media/<project>/<file>` of the progress project, read through the hub's `media` request with the worktree looked at. A picture named so is drawn from there; any other picture comes from the doc's folder through `asset`, as in every document. A component's file is always a media file |
| A 3D scene | A splat and a point cloud start as a short box with the file's name, its size (a `HEAD` request) and **Enable**. Enable loads the viewer and the file, at the height the call gives; **Disable**, among the figure's tools, frees the 3D surface, the scene's worker and its memory and brings the box back. While a scene is enabled, a line at the top of the document says how many are and offers **Disable all** |
| The rest | A video loads when it is played; a chart, a picture, a diagram, a formula and an SVG are drawn at once. At most eight components run at a time, those nearest the screen. The library's boxes (`:::note`, `tip`, `info`, `warning`, `danger`) are callouts; a `d2` block stays code |
| **Progress** | The side menu's entry, `#/progress`: every merged page (the main checkout of the project `progress`), by project and in each the newest first, read again every 15 seconds and when the tab is shown again. A page opens at `#/progress/<project>/<page>`, drawn with its components and their captions, read only: no comment, no decision, no source and no switch for it, with **Newer** and **Older** to the pages beside it. The page has no export: that is a script (`.dev/present/scripts/export`) |

## The Read views

Under "Read" the side menu has five entries, **Library**, **Math**, **Candidates**, **Console** and
**Learn**, each a view of its own in `src/read/`, loaded on first use as a part of its own (a
chunk, as pdf.js is: "Loading Library…" meanwhile). They show one project, `library`
(`01-projects/library`): its merged docs and its worktrees through the hub, and Zotero's index, the
Console's jobs and the candidates through the papers service (`/v1/papers/…`, which the hub passes
on). Of the vault only the study graph reads, its folders `05-math`, `04-learn` and `05-wiki` (below,
"The graphs"). While the hub lists no project `library` a view says how it is made; while no papers service answers, the views that need it say so ("the papers service is
off").

**What master asks reaches the coordinator as one line.** A Read view starts no agent. A read, a
math chapter, a lesson's next level and a question on a passage each go as one line to the
coordinator of `library` (`POST /v1/projects/library/coordinator/line`), which the hub sends to
the coordinator's terminal through Orca; the coordinator starts the agent (`/cortex-read`). A
task of the Console and an import from Candidates are made in the papers service, which sends the
line itself and keeps it until the hub took it.

| What master pressed | The line |
|---|---|
| Ask for a note, Ask for a new note (Library) | `Read page · read <citekey> (Zotero key <KEY>): <title>`, `Read page · read again …` |
| Ask for this chapter (Math) | `Read page · math chapter <topic>` |
| Next level (Learn) | `Read page · lesson <topic>: the aim (<title>)`, `… the outline`, `… the points of every chapter that has none yet`, `… the text of the chapter <file>` |
| Send question (Learn, on a passage) | `Read page · an Ask on openspec/<path>, lines <a>-<b>, on "<quote>": <question>` |
| Start, a decision on a preview, Stop (Console), Start import (Candidates) | The service's: `Console job <id> · <kind>: <first words> · asked`, `· preview approved, <N> rows`, `· preview dropped`, `· stopped` |

- **The hub keeps no line.** When no coordinator is named (409) the page says "Not sent: no
  coordinator is reached. …" with the command that starts one, and keeps what master typed; the
  buttons that send a line stand off while the page knows that none is named
  (`GET …/coordinator`, `coordinator.changed`). The Console says in its head who the coordinator
  is ("Coordinator: named, at terminal …").
- **What was asked** is kept in this tab alone (`cortex-ui-read-asked`, six hours): a paper is
  "Asked for", a lesson's level "Asked for", until what was asked shows (a worktree, an item, the
  merged file), which the hub tells. Another tab does not know of it; the coordinator does.

**Library** (`#/read/library`, `library.tsx`, `data.ts`). Every paper of Zotero, from the papers
service, joined with the reads of the project (`openspec/papers/<citekey>.md` of its main
checkout, by the `item_key` of a read's head): search over title, authors, venue, press, year and
citekey; Status; Note; Flags; the Collections tree with counts; sort; the columns Name, Press, Year,
Core components, AI score, Code, Note and Status; cards where the page's column is under 940 px wide; every filter in the
address. A paper's Note is where its note stands: No note; Asked for (this tab asked); Being written while a
worktree `read-<citekey>` (or `read-<citekey>-cc|-cx|-ag`) is there; In review and Sent back from
that worktree's item; Has note when the merged read's Contents is filled, Empty note when it is not.
A press on it opens
the merged file, read only. A paper's **Status** is master's own word, No read, Reading or Read
(`status.tsx`), set in its row and on its page. It is the `status` line of the paper's note in the
vault, which Obsidian's status widget sets too: the papers service reads it there, a press writes
that one line (`POST /v1/papers/items/<key>/status`), and every page shows it at once. Master's
**Rate** and **Interest** (0 to 10) go the same way: set on the paper's page, shown under the Status in the
list. A paper with no note keeps all three in the service until its note is there. A press the
service refuses (the note says something else by now, or does not have the template's block) is
taken back and said. A
paper's entry (`#/read/library/<key>`) has its title, authors, venue and Status with **Open PDF** (Zotero's
reader), its page and its code; the card **Note** with the state, the AI score, the note, and its
review while one waits; its core components; and its collections, arXiv number, citekey and day
beside them. It says nothing of the index's problems, which the list says, nor who the coordinator
is; that none is named it says, since then nothing can be asked. **Ask for a note** needs a PDF and
a citekey.

**Math** (`#/read/math`, `math.tsx`). The folders of `openspec/math/` as a tree with how many
chapters each holds, and a table of the chapters; a name opens the merged chapter, read only. A
folder and a search stay in the address (`?dir=`, `?q=`). `?topic=` (a math topic a read
proposed) says when it has no chapter yet and offers **Ask for this chapter**; while a worktree
`math-<topic>` is there it says "Its chapter is being written." and opens that worktree.

**Learn** (`#/read/learn`, `learn.tsx`, `learn-outline.ts`, `learn-levels.ts`, `learn-data.ts`,
`learn-ask.tsx`, `learn-readings.ts`). The topics of `openspec/learn/`, learnt level by level and
parsed in the page: a topic's aim (`goal.md`), its outline (`index.md`), every chapter's points
(`<nn>-<idea>.md` with `level: points`), then each chapter's text (`level: text`). A topic's page
has one strip of its four levels with where each stands: `not asked`, `Asked for`, `Being written,
by cc` (a worktree `learn-<topic>` or `learn-<topic>-<nn>` is there), `In review`, `Sent back`,
`Approved · not sent yet`, `Approved · not merged yet`, `Merged`, from the worktrees' items and the merged files. **Next
level** asks for the level under the lowest doc that is there. A chapter's page draws the merged
chapter; Alt+E on selected words asks about that passage (a chapter in review is asked on in its
review, with a comment). Approving and commenting stay in the item's review.

**The graphs** (`?view=graph`, `graph.tsx`, `graph-study.tsx`, `graph-data.ts`, `graph-read.ts`,
`graph-layout.ts`, `graph-draw.ts`). The Library, Math and Learn each show as a list or as a graph: the
switch **List / Graph** in the head, kept in this browser for each (`cortex-ui-read-view`). There are two
graphs: the Library's, and the **study graph** of math, lessons and the wiki, which Math and Learn both
open. The middle of a graph is the place the list shows (the Library's `?c=`, `none` for the papers in no
collection; Math's `?dir=`; Learn's lesson), so the switch keeps the place. In the study graph a place of
the other entry, or of the wiki, stands in `?at=` (an area `?at=wiki/vggt`; a page
`?at=wiki:vggt/overview.md` puts its area in the middle with the page lit), so an address that is kept
brings the same picture back; List leads to the list the place belongs to, and from a place of the wiki,
which has no list, to the list of the entry shown.

- A press on a green node puts it in the middle, with the node above it faint beside it (↑) as the way
  back; a press on any other opens it (with Ctrl in a new tab); in the Library a right press on a paper
  opens its PDF in Zotero. The tree beside it goes along, and lights the node of the row under the pointer.
- The colours say the same in both. The legend counts them; a press on one lights it alone. A green node
  is as large as what lies under it at every level. A node of the wiki is a square, not a disc, in the
  graph and in the legend, and a page that is out of date an empty square: the wiki is told apart by its
  shape as well as its colour.

| Colour | Library | Study graph (Math and Learn) |
|---|---|---|
| Green | collections | math folders, lessons, and the wiki's areas (squares) |
| Grey | No read | a math topic with no chapter (opens where one is asked for), a planned chapter of a lesson, a lesson an aim says is still to come |
| Yellow | | being written: a worktree `math-<topic>`, or `learn-<topic>` whose lesson has no merged doc yet |
| Orange | Reading | written: a math chapter, a lesson's chapter |
| Pink | Read | learnt: a lesson's chapter ticked in the vault |
| Violet square | | Wiki pages |
| Red empty square | | Wiki pages out of date: their `stale_after` has passed |

- **Math and lessons.** The study graph joins the project's merged docs with the vault's `05-math` and
  `04-learn`, where master's topics (`05-math/topics.md`) and the Learnt boxes live: a file in both is one
  node and opens as the project's, one in the vault alone opens in the page's vault. A lesson is linked to
  the math chapters its docs name, to the lessons it rests on, and, where its aim says "no lesson yet", to
  the math topic of that name (`sameSubject`). It holds no paper: a chapter and a lesson say on their own
  pages which papers they come from, and the graph asks the papers service for nothing.
- **No project `library`.** While the hub lists none, the study graph reads the vault alone and draws
  what it holds (its math chapters and topics, its lessons, the wiki), with one line under the search:
  "The project library is not there: its merged math chapters and lessons are missing, and only what the
  vault holds is shown." Where the vault holds nothing either, the graph's empty words say the same.
- **The wiki** is the vault's `05-wiki`, read through the hub's `vault/tree` and `vault/doc` like the
  vault's math. It has no node of its own: its areas (its folders, `wiki/<folder>`) stand on the graph's
  root beside the math folders and the lessons, in the graph and in the list beside it, each area with its
  pages (a page in no folder on the root): every markdown file but the `index.md` a tool writes into each
  folder. A page is named by its frontmatter's `title` (its file name where it has none), and pointed at
  shows its `description`; its `tags` are found by the search. Its wiki links (`[[overview]]`, `[[vggt/overview]]`, `[[x#Part|words]]`) link it to the
  page of that file name (in its own area first) or title. It joins the rest where the texts join them: a
  wiki link of the page to a math chapter or topic, or to a lesson by its folder or title; a wiki link of
  a math chapter, a lesson's chapter or a lesson's aim to the page; or the page's title and a chapter's,
  topic's or lesson's name that say the same subject (`sameSubject`). A joined page lies also under that
  lesson or math folder, so it shows from there. A press on an area puts it in the middle; a press on a
  page opens it in the page's vault, read only. A vault with no `05-wiki`, or one with no page, draws
  nothing of the wiki.
- Nothing is written to the project or the vault.
- It is drawn by the rules of Obsidian's graph view (sizes, names, hover, forces); the gear holds its
  settings (`cortex-ui-read-graph`). Its colours are its own in both themes
  (`GROUNDS` in `graph-draw.ts`). A graph of up to 90 nodes keeps every name that has room.

**Console** (`#/read/console`, `console.tsx`, `console-form.tsx`, `work-data.ts`,
`job-decisions.ts`). The kinds of task the papers service offers, each a card with its form
(`GET /v1/papers/job-kinds`), and the tasks of `library`, newest first: Asked for, Running (with
the name that works it and its last line), Waits for you, Done, Failed, Stopped. A task that
waits shows its preview with rows to tick: **Approve** the ticked rows or **Drop all**; a task
can be stopped; a finished one shows its report with its links. A task whose line has not
reached the coordinator says "the coordinator is not told yet". A task made from the
coordinator's session (`console.py ask`) shows as any other. No task repeats.

**Candidates** (`#/read/candidates`, `candidates.tsx`, `candidate-*.ts(x)`). The papers the
searches and Gmail found, by run: search, state, tick, **Drop**, **Restore**, and **Import**
of the ticked rows into a Zotero collection master picks, which makes a task of the Console
whose preview is decided there.

**Its rows of the inbox** (`rows.ts`, `needs.ts`, `follow-jobs.ts`). Under "From Read", counted
in the side menu and the title as the inbox's own rows are: a task whose preview waits for
master, a task that failed (seven days, or until a newer task of its kind ended well), and a task
whose line has waited over fifteen seconds for a coordinator
(`GET /v1/papers/projects/library/needs`). Each opens the task in the Console.

- **Its keys** (`list.tsx`, `work-list.tsx`, `viewkeys.ts`): a Read view's keys reach the view
  before the page's own, and `?` lists them while a Read view is open (`keys-list.ts`).
- **Its trees** keep what master unfolded in this browser (`cortex-ui-read-tree-open`,
  `tree-folds.ts`).
- **Fresh.** The papers service's own stream (`/v1/papers/events`) says when the index, a job or
  the candidates changed; `worktrees.changed`, `items.changed` and `coordinator.changed` of the
  hub's stream do the rest. A tab that is not seen lets the papers
  service's stream go after five seconds and reads again when it is shown (`common.tsx`): a browser holds
  six connections to one address, and three tabs with two streams each would leave none for the rest. A merged file shown is read again as any file not in review is.

## problem N

A project's problems are its questions master has not answered, as the inbox lists them
(`problemsOf`, `src/problems.ts`); nothing else is one: no file to review, no "things done". While
a project has one, a chip says so wherever master reads that project: `problem 1`, `problem 2`
(master's wording, also for more than one). With no question open nothing is drawn.

**One soft pill, the same wherever it stands** (`ui/problems.tsx`, `styles/problems.css`): the
words and the number in one type on a tint of the theme's warning colour, the words in that colour
deepened with the ink so that they read on the tint in every theme (4.5 to 1 or more,
`test/unit/problems.test.ts`). In the side menu it has the height and type of the counts beside
it, in a head those of the head's pills. It is a link: pointed at, the tint deepens and the words
turn to the ink. Short of room it is the same pill with a question mark and the number (`? 2`).

| Place | Where the chip stands, and what it counts |
|---|---|
| The side menu, a project's row | After the project's name, before the dot of the Send and the count of what waits: every question of the project |
| The side menu, a worktree's row; a worktree's card; a worktree's page (the end of its crumb) | The questions asked from that worktree |
| A review, a file read only, a folder's pictures | In the head, at the end of the crumb: after the file's name, before the state and the head's other pills. The project's whole count, whatever file is read |
| A project's page | After the project's name in the head; its questions are listed under "Questions · n" |

- **A link to the question to answer first.** A press opens the first of them in the inbox's
  order, at the question's own view (`#/q/<id>`). The title, and what a screen reader is told, say
  it in a sentence: "2 questions of mdq wait for your answer"; on a worktree, "1 question of depth
  from tune-loss waits for your answer". From the question, the browser's Back leads to the file
  master was reading; the page's own Back leads to the list he came from.
- **It stops counting at the answer.** An answer goes at once: the press on Answer takes the
  question out of the inbox and the chip counts down, or goes with the last one; no Send is needed.
  An answer written and not sent yet (kept in this browser) still counts.
- **Live.** The chip is read from the inbox the page already holds, so it comes, counts and goes
  with the stream's `questions.changed` and `inbox.changed`, without a reload and without a request
  of its own. Another project's question changes nothing on this one.
- **Short of room.** The link's box always asks for the room of the words, and its row may shrink
  it; the pill is the words while the box has their room, else the question mark and the number,
  with the same title (a `ResizeObserver` on the box; nothing is cut). In a head the chip is a part
  of the crumb, which wraps, so there it keeps its words and pushes no button out.

## Away and Notify

Master's away switch stands in the top bar: **Away**, its switch, and a few words that open
Notify's panel (`src/ui/away.tsx`, `src/away.ts`). The switch is the hub's, not this browser's
(`GET` / `PUT /v1/away`): every tab and every browser shows the same, and follows a change without
a reload (`away.changed`, `notify.changed`). Off, the hub sends nothing. On, it tells master by its
one channel, QQ, what needs master, in messages of three kinds: `question`, `review` and
`not_picked_up` (what master sent and a holder has not read in time). The page composes no message
and sends none.

| Beside the switch | When |
|---|---|
| `off` | The switch is off |
| `telling you by QQ` | On, the channel ready, nothing wrong with the messages |
| `nothing can be sent` | On, and the channel is not ready |
| `1 message not sent` | On, and a message did not leave |
| `1 message may not have arrived`, `1 message held by QQ` | On, and a message's send broke off before QQ answered, or QQ holds it for review |
| `last message failed`, `last message may not have arrived`, `last message held by QQ` | On, nothing listed, and the last message came to that |

The last four rows are drawn as a warning (`#away[data-tone="warn"]`), the worst first.

**The panel** (`GET /v1/notify`) says, from the top:

- **The switch**: "Off since 14:02: nothing is sent. This page shows what needs you." or "On since
  14:02: the hub tells you by QQ what needs you: a question within seconds, the rest after a
  minute."; with the channel not ready, "… but QQ is not ready, so nothing is sent."
- **QQ**: "Set up. No message was sent yet since the hub started.", "Set up. The last message
  reached QQ at 14:07.", "Set up. The last message failed at 14:07." (or "may not have arrived",
  "is held by QQ for review"); not ready: "Not ready: QQBOT_APP_ID is missing. Nothing can be sent
  until that is set." A missing setting is named, never its value; the page reads no setting.
- **Not sent · N**: each message that did not leave, with its project (a link to it), what it
  carried ("a question and an item to review"), "Tried 2 times, last at 14:07. The hub tries again
  by itself, at 14:12." and "Reason:" with the hub's own words. With the switch off: "Nothing is
  tried while Away is off."
- **May not have arrived · N**: each message whose send broke off before QQ answered ("it may or
  may not have arrived"), or that QQ holds for review ("Held by QQ for review since 14:07: it may
  arrive once the review passes."). Such a message is never sent again, so that master is never
  told twice.
- "Things done is never sent: it stands in the inbox until you press I know."

There is no **Send again** and no other button in the panel: a failed message is tried again by
the hub itself, later and later. A press on the switch that the hub refuses is said in the panel.

In a window 560 px wide and under the bar has no room for the switch: it stands as the first row
of the settings (the gear), **Away** with the same words and the same switch, and the words there
open the same panel (`AwayRow`).

The gear's **Notify** is another thing: this browser's own notifications, on in this browser
alone.

## The shell

| Part | What master sees |
|---|---|
| Short paths | A project's folders read `repo ~/00-cortex/01-projects/depth`, the whole path in the title; a tree's error names the short path (`src/paths.ts`) |
| Too many tabs | A tab hidden for two minutes, with three or more other tabs shown after it, lets its stream go and reads everything again when shown (`src/tabs-guard.ts`). A tab that cannot connect while six are open says "This browser has 6 Cortex tabs open and cannot connect one more: close one of them." |
| The hub's lists | "Connecting to the hub" before the first answer; "The hub does not answer" while the stream is lost. When the projects or the inbox cannot be read while the stream stands: "The hub's lists cannot be read: trying again", read again every 3 s until they are |
| A newer page | Every two minutes, on a return to the tab and on a reconnect, the page asks for its `index.html`. A newer build while the page is at rest (no box holding words or the focus, nothing on its way): the tab reloads itself, once for that build. Not at rest: "A newer page is live. Reload". The stream's `hello` names the hub's version: when it is another than the one the tab first heard, "The hub was updated: reload." with Reload |
| New questions | "New question in depth / tune-loss · Show · Dismiss" on any page. Show opens the question. At most three, then "and 2 more". What waited at the first read and a question master is looking at make none; a notice leaves when its question is answered |
| Settings | The gear: Notify, Theme (light, dark), Layout (the table's width tried live, above "The layout's numbers"), Keys |
| The rail | In an `expanded` window (840 to 1,199 px) the page's places stand at its left edge, 72 px wide, each an icon with its name under it: Inbox with how many things wait, Vault, Progress, Library, Math, Candidates, Console, Learn, Projects. The one shown is marked; a file, a worktree and a project mark Projects, a question the Inbox. The menu's button stands on top of it (`src/ui/rail.tsx`) |
| Drawers | Under 1,200 px the side menu stands behind the menu button and slides over the page. A review's comments stand behind "Comments 3" (those not sent yet) under 840 px, and under 1,400 px where a LaTeX source and its PDF are both shown. A drawer that opens takes the focus and what lies under it is out of reach; a click on the shade or Esc closes it and gives the focus back to its button, a change of place closes it too, and so does a comment pressed in it, whose place is then shown |
| Skip to content | The first Tab shows it; Enter takes the focus to the page's content |
| A phone's window | One thing at a time, everything by taps (below, "On a phone") |
| A wide window | Above 120em the page grows by 0.3% of the width beyond it, up to 137.5% (`fitWide` in `src/layout.ts`, the root's zoom). A menu placed at a point of the screen (over selected words, at the end of a drawn region) divides that point by the zoom (`rootZoom`), so it stands where it stands at 1,440 px |

The main body of each view fills the width left by the side menu and any column beside it, with
its own padding at the edges. A project's right column keeps its own width.

**The window's size.** The window's width decides the layout, never the device's name; what master
can do is the same at every size, only what is in sight changes. `src/layout.ts` is the one place
that says the five sizes (`media`), as `.app[data-size]` and `useSize` (`src/ui/size.ts`) do for the
rules and the views that ask:

| Size | Window | The layout |
|---|---|---|
| `compact` | under 37.5em (600 px), or a phone on its side: at most 31.25em high and 60em wide | One view at a time (below, "On a phone") |
| `medium` | from 37.5em | One column; the menu and the comments slide over it. A review's head is one line: Back, the file's name with its place, cut short with the whole in the title, its state, "Comments 3". The line under it holds the steps, what is said of the decision and the changes. Reject, With a note and Approve stand in a bar at the foot, clear of a device's own bar (`env(safe-area-inset-bottom)`). A tree of the Read views is folded behind its name |
| `expanded` | from 52.5em (840 px) | The rail, and beside it at most two panes: a document and its comments, or a LaTeX source and its PDF |
| `large` | from 75em (1,200 px) | The side menu, the document, the comments; a LaTeX source and its PDF have the comments beside them from 87.5em (1,400 px) |
| `extra` | from 100em (1,600 px) | The same, the menu's least width and the comments a little wider |

A stylesheet writes the same limits (`width < 52.5em`), which leave no gap and do not overlap; what
follows a pane and not the window asks its container (`@container`) and has numbers of its own. The
growth above 120em, a phone's height and the 1,400 px of the next paragraph (`THREE_PANES`) are the only
others. `test/unit/sizes.test.ts` fails on any other width a stylesheet or a script asks the window for.

**A LaTeX source and its PDF.** From 1,400 px the source, its PDF and the comments stand beside each
other. Under it the comments wait behind their button while both are shown, and the PDF stands beside
the source only where its half of the room is enough to draw it at about 60% of its own size: from 1,056 px
for the two. That room is the pane's (`@container` in `styles/app.css`), not the window's, since the side
menu takes more or less of it. With less room the PDF stands under the source, across the whole width; where
the pane is lower than 520 px two strips would show less than nine lines each, so there the two stay side by
side. How they stand holds 24 px past each limit, so the menu's edge dragged at one does not turn them to
and fro (`data-stood`, `Panes` in `src/ui/review.tsx`). Beside the source in such a window the PDF's bar
keeps to one line. The PDF follows the source either way, but not in a `medium` window.

**A limit crossed** (a window dragged, a tablet turned) keeps what master does: the file; the block
at the top of its pane, or the line of a source, which stays there as the words wrap anew
(`src/place.ts`); a PDF's page; a comment being written, with its words, its caret and the focus,
in a drawer that opens where the comments have lost their room. The same holds where a PDF goes from
beside its source to under it, or back, in a window of one size. The menu over selected words
closes with the selection, and a drawer that is none any more is closed.

**The side menu's width** (`src/side.ts`). The menu is as wide as its longest row shows, each row
on one line with its indent, its marks and its counters: from its least width (248 px, 264 px from
a window of 1,600 px) up to its largest, 28% of the window and at most 480 px (both grow with the
wide window's zoom). The rows are measured on a copy of the menu out of sight, in the weight of the
open row, and again only when what the menu shows changes (a fold, an unfold, a new row, a count,
the theme, the fonts), never while it scrolls; nothing is animated. The legend, a tree being read
and an armed Approve all do not widen it. Only a name longer than the largest width wraps, whole,
at its joints. **By hand**: the menu's edge is a separator (`.side-edge`, a line in the focus
colour under the pointer); dragged, or moved with ← and → on it, it sets the width between the
least and the largest width, even where that takes room the column would keep, kept in this browser (`hub-ui-side`) over a reload and whatever the rows ask, until
a double-click on the edge (or Enter on it) gives the menu back to its rows. As a drawer (under 1,200 px) the menu
is at least 320 px and at most 86% of the window; the rail has one width and no edge to drag.

**What gives way.** A review's comments column is 300 px (320 px from 1,600 px). The reading
column is half the window wide; where the window has not the room for it, the comments column and
the menu, first the column narrows, down to its least measure, then the comments column,
down to 240 px, then the menu's growth, down to its least width, then the column below its least
measure. The menu leaves the room of the comments column in every view, so its width is the same
on a list and on a review.

**The reading column.** A document is read in one column (`--measure`, `styles/doc.css`, "the
reading column"), the same in every view that draws a Markdown document (a review, a file read
only, a merged document, a vault note, a progress page, a lesson of Learn): half the window's
width as master sees it (960 px at 1,920 px, 1,280 at 2,560, 1,720 at 3,440; the wide window's
zoom scales `vw` with the text, so the half is divided by it), never less than its least
measure (`--read-measure`: 72 widths of the body text's "0", about 684 px) and never wider than its pane, centred in its pane. The side menu and the comments column
move it and narrow it only where the pane is narrower. Everything in it has its width, one left
edge and one right edge: the prose, a wide table, a code block, a diagram, a picture
that stands alone in its paragraph (`.doc-figure`, set by `src/markdown.ts`, drawn in the middle),
a callout, a progress page's figure and 3D viewer. What needs more room scrolls inside itself (a
wide table, a long line of code) or is drawn smaller (a picture, a diagram); the pane never scrolls
sideways. Long lines take a generous leading (1.8) and a clear space between paragraphs (1 em). The measure is set once, on `.doc.md`, as
a registered length, so `ch` is the body text's whatever a block's own type size is. A text drawn
as it is (a source, a diff), a PDF and a picture are no prose: their panes are as they were.

**A table** is never wider than the text, nor than `--table-share` of it (1, the full width, by
default). A table that needs less room keeps to its content's width, at the text's left edge
(`--table-fit: content`, the default), so a narrow table of two columns is not stretched sparse
across the column; with `stretch` every table is drawn at that width. A table whose columns would be
narrower than `--table-col-least` (150 px) scrolls inside itself, with a dashed right edge.

**The layout's numbers** stand in one block, `src/styles/layout.css`, each with what it does and the
range it stays sound in; a change there needs a build:

| Variable | Default | What it sets | Range |
|---|---|---|---|
| `--read-share` | 0.5 | The reading column's share of the window | 0.4 to 0.7 |
| `--read-measure` | 72ch | The column's least width (about 684 px) | 60ch to 80ch |
| `--sheet-pad` | 64px | The sheet's page margin beside the text | 24px to 96px |
| `--table-share` | 1 | A table's largest width, as a share of the text's | 0.5 to 1 |
| `--table-fit` | content | A narrow table keeps to its content (`content`) or is drawn at that width (`stretch`) | content, stretch |
| `--table-col-least` | 150px | A column's least width before the table scrolls | 100px to 220px |
| `--side-least` | 248px (264px from 1,600 px) | The side menu's least width | 220px to 320px |
| `--side-most-share`, `--side-most` | 0.28, 480px | The side menu's largest width: a share of the window, at most so many px | 0.2 to 0.35; 360px to 640px |
| `--margin-full` | 300px (320px from 1,600 px) | A review's comments column | 260px to 400px |
| `--margin-least` | 240px | How narrow the comments column may get to leave the column its least width | 200px to 300px |
| `--rail-w` | 72px | The rail of an `expanded` window | 72px to 96px |

**Tried live** (the gear's Layout part, `src/ui/tune.tsx`, `src/tune.ts`): a slider for the table's
width, 50% to 100% in steps of 5 (the arrow keys move it a step), and "A narrow table keeps to its
content". They act at once on every table shown, are kept in this browser (`hub-ui-layout`, only
what differs from the built-in values) and set on the page's root over the block's values; Reset
takes them away, so the built-in values stand again. A kept value the page cannot read is ignored.

**Highlights and marks.** A highlight written in a document (`<mark style="background:
#FFD40080;">`, a paper's read writes Zotero's eight colours at half strength) is drawn in the
page's own strong colour for the nearest of the eight, a highlighter's full colour, and a mark of
no colour (`<mark>`, `==words==`) as the yellow; the text on it is near-black in both themes, 7:1
or more. Obsidian draws the same files its own way; the files are not changed.

| Colour | Light | Dark |
|---|---|---|
| yellow `#FFD400` | `#ffe63e` | `#eed133` |
| red `#FF6666` | `#ff9693` | `#f68482` |
| green `#5FB236` | `#a4e86d` | `#8cd55e` |
| blue `#2EA8E5` | `#79d0fd` | `#64bced` |
| purple `#A28AE5` | `#bfacfa` | `#ad98eb` |
| magenta `#E56EEE` | `#f398eb` | `#df86d7` |
| orange `#F19837` | `#ffb160` | `#f59d4f` |
| grey `#AAAAAA` | `#cacaca` | `#b1b1b1` |

A comment's passage is never filled as a highlight is: a line in two bands under its words, an
edge of 2 px in the sheet's own colour and then a line of 3 px in the comment's colour
(`--hl-comment-mark`: a dark amber, `#794400`, in the light theme; `#e6b55d` in the dark one),
broken (6 px on, 4 off) while the comment waits for the Send. The edge parts the line from a
highlight above it, so the line reads alike on all eight colours and on plain words: in the light
theme the line stands at 3.5:1 or more against each highlight (red, the least) and 7.9:1 on the
sheet; in the dark theme the edge stands at 6.9:1 or more against each highlight and the line at
9:1 against the edge. On plain words a see-through tint of the comment's colour shows its extent;
on a highlight the highlight shows it, in its own colour, untinted. The passage of the card shown
is framed in the focus colour.
A diagram's part that carries a comment is drawn dashed in the same colour. What changed is
tinted more strongly than before (added 30% of `--ok`, removed 22% of `--err`), the open row of
the side menu has a bar in the accent at its leading edge, and what waits (a ring, a count) has
its own colour, `--wait`, a red-orange the theme's green never takes.

**The look: Bean** (`styles/app.css`, its tokens). The page has one look, the "eye-care" green:
a soft bean-green ground (OKLCH hue 140, chroma 0.032) around a document's text, which lies on a
sheet of its own (`--sheet`: white in the light theme, a dark green-grey in the dark one), the only
white of the page; it hugs the reading column with a page's margin on each side (64 px, less in a
narrow pane) and the ground showing beside it, or fills the pane where it has not the room. The
menus and the comments share the ground with no line between them; lists and comments are cards on
it; larger, rounder type (Lato, 17.5 px), soft corners; a leaf green (hue 156) for what is active or
selected; the ink a deep green-black. The colours of meaning are not the theme's green: approved a
yellower green (hue 135), what waits a red-orange, a comment and what changed amber, an error red,
an explanation and information blue-cyan (hue 230). Every text colour measures 4.5:1 or more on each
ground it stands on, in both themes. A row's own Approve is a plain button, so a view has one filled
button; a line that comes while master reads lies over the page's foot and moves no text; a pane
that centres a document keeps the room of its scroll bar on both sides. The gear's Theme switch
sets light or dark (`hub-ui`). The page once offered designs to choose from (Sage, Forest, Bean and
the page as it was): an address that still names one (`?design=…`) or a choice still kept in a
browser (`hub-ui-design`) is not read and changes nothing.

**The stream.** The page holds one stream (`GET /v1/stream`) and reads again what an event names:

| Event | The page reads again |
|---|---|
| `hello` | The projects, the inbox, Notify's state, the items and worktrees of the projects it holds, the place shown and the trees shown, and the build of the open latex item's document; after a break, also whether a newer page is live |
| `projects.changed` | The projects, the inbox and the trees shown; a project no longer listed is dropped from what the page holds, and a place of it is left for the inbox |
| `worktrees.changed` | The project's worktrees, and the worktree's page shown |
| `items.changed` | The inbox, the projects (they count the approvals held for the Send), the project's items, its trees shown and its worktrees, and the worktree's page shown; the open item is checked for a change |
| `inbox.changed` | The inbox |
| `questions.changed`, `notices.changed` | The inbox, and the worktree's page shown |
| `builds.changed` | The build of the open latex item's document, when the event names its project and worktree; a document built by now has its PDF read again |
| `away.changed`, `notify.changed` | The away switch and Notify's state |
| `vault.changed` | The vault's tree and the open file, while the vault is shown |

## On a phone

One page serves every size: nothing asks for the browser's name, and the wide layout does not change.
A window counts as a phone's upright under 37.5em wide, or on its side up to 60em wide and 31.25em
high (`media.compact` in `src/layout.ts`); the root then carries `data-phone` (`fitPhone`, which follows
the window: Orca gives a tab the phone's size while it is looked at there and the desk's again after),
and `src/styles/phone.css` lays its rules over every other.

It is built for Orca's own browser on the phone, which shows a picture of a tab of the desk, and works
in a phone's browser as well. There a tap is a press on the nearest thing that can be pressed, with no
place and no press before it, or else a click at the point; a swipe is the wheel; there is no
selection, no drag and no pinch. So everything has a button of 44 px or more, and nothing needs
a pointer's hover, a drag or a key.

| Part | On a phone |
|---|---|
| One view at a time | The menu, the comments, what a file says, and the text each fill the window under a head with the way back. The bar holds the menu's button (with how many wait), back, the title, and Send |
| Scroll bars | None: Orca's browser would show the desk's, 15 px wide, beside the text |
| Away | In the menu, with Notify and Theme; the menu's button is marked while Away warns |
| A review | The foot holds Reject, the comments, More and Approve. More, or the file's name in the bar, opens the file's own view: what it says, what changed, a note with the approval, a comment on the whole |
| A comment | A tap on the text takes the block under it (a paragraph, an item, a table's row, a line of a text, a line of a PDF's column), and the foot becomes Comment, Explain and Approve for it. **Pick words** narrows it: a tap on the first word, a tap on the last. Words selected with a phone's own handles come to the same foot (`src/phone-tap.ts`, `src/ui/phone-review.tsx`) |
| A region | On a PDF or a picture: Region, then a tap on each of two opposite corners; twice on one spot is a point. Until the second tap nothing else is pressed but Stop |
| A PDF | Fit fits the text, not the page: its margins stand beside the window, reached by a swipe. A LaTeX source and its PDF show one at a time, by the switch in the foot |
| A picture | Compared in Both (one under the other) or In turn, which a tap turns and which never plays by itself; zoomed by buttons, moved by a swipe |
| A graph | A tap lights the node it lands on or beside (22 px) and names it at the foot, with Open, Show only this part, and its place in Zotero; a swipe moves the graph, buttons zoom it |
| A progress page's figures | Their tools stand under them, a comparison shows one item at a time (`../present/README.md`, "On a phone") |

How sharp Orca's picture is: while anything moves it has one pixel for each px of the tab, whatever the
tab's density, so a tab of the phone's own size is coarse there. With **`?phone=<width>`** in the
address (280 to 599, before the `#`) the page lays itself out by that width and fills a larger tab with
it, enlarged (`fitAsked` in `src/layout.ts`); PDFs and graphs are drawn for the pixels they are then
seen with (`density`). `cortex phone` opens such a tab in the phone's shape (the workspace's README, "The
page on your phone"). Only a phone, or a tab shown as one, follows it: a desk's window passes it over.
The page helps besides with larger words, by drawing PDFs and graphs anew when the window's density or
zoom changes (`watchViewport`), and by repainting nothing while nothing moves.

A phone's own browser, which `cortex direct` lets in (the workspace's README, "The page in your phone's or
tablet's own browser"), draws the page itself: as sharp as its screen, with its own selection and zoom.
In the last two weeks of a sign-in to Tailscale, this computer's or the device's, `cortex direct` says so with
the hub's health (`X-Cortex-Sign-In`), and a note over the inbox names the day (`src/signin.ts`).

## On a tablet

A tablet's window is larger than a phone's: upright it is `medium`, on its side `expanded` (above, "The
window's size"), as a mouse's window of that width is, and it is worked by a finger:

| Part | On a screen worked by fingers |
|---|---|
| What is pressed | 44 px or more, and what the desk shows under the pointer (a folder's Approve) always shown: `src/styles/touch.css`, whose rules ask for a screen whose first pointer is a finger. A window worked by a mouse has none of them |
| Words selected | The browser's handles send no press and no release, so the menu follows the selection itself once it rests, where the last press was a finger's (`byFinger` in `src/layout.ts`). It stands under the words, since over them the browser shows its own menu; at the window's foot it stands over both |
| A region | Drawn by a finger as by a mouse |
| A picture | Shown whole, a finger that starts on it scrolls the page; zoomed in, the finger moves the picture |
| A comment being written | Stays in sight when the device is turned: where the comments become a drawer, it opens; where they are none any more, it stands beside the text |
| A source | Its lines are wrapped, as in a phone's window (`byTouch`): the pane beside its PDF is narrower than they are |
| A PDF's bar | On one line: its name gives way, and a new tab is its sign alone |
| A figure of a progress page | Its tools stand in a row under it, 44 px each (`../present/README.md`, "On a phone") |

`test/browser/tablet.test.ts` and `test/read/browser/tablet-read.test.ts` hold this, `test/browser/sizes.test.ts`
and `test/read/browser/read-sizes.test.ts` the five sizes and what crosses their limits. The browser's own boxes and
lists follow the page's theme, not the device's (`color-scheme`, `app.css`).

## Keys

`?` (or the settings' Keys row) lists them.

| Key | Where | Does |
|---|---|---|
| `a` | a review | Approve the item as shown, final at once and held for the Send (the button Approve, or "Approve with n comments": they wait for the Send); then the next item of the project that waits for master. With none left: "… was approved: not sent yet. Nothing is left to decide in <project>." and the page stays |
| `r` | a review | The quick reject (a comment with no words), waiting for the Send; with comments unsent nothing is added; then the next item waiting |
| `s` | everywhere | Send the feedback: of the project shown, or of every project; the page stays |
| `Alt+A`, `Alt+E` | a selection, a drawn region, the box of a new comment | Approve that passage alone; ask for it to be explained |
| `j` / `k` | a review, a project's page, a worktree's page | The next / previous item of the same project in `needs_review`, worktree by worktree in each tree's order, then the outer things oldest first, around the ends. Approved, commented, code and files not in review are passed over. From the project's page: the first / the last; from a worktree's page: the worktree's first / last |
| `]` / `[` | a review, a project's page, a worktree's page | The next / previous file of the tree the file shown lies in, in review or not (one not in review opens read only); no wrap. From a worktree's page: the first / the last file of its tree; from the project's page: of the merged docs |
| `h` | a review | Show or hide what changed since the approval (the head's diff button), for every review, kept in this browser; on a changed picture, the comparison in any mode |
| `n` / `p` | a review | The next / previous change, around the ends; when the changes are hidden, they are shown first. Beside a LaTeX source, the source's changes, or the PDF's when the source has none |
| `f` | a PDF compared; a changed picture in Blink | Flip the changed page in view, or the picture, between the version approved and now |
| `i` | a PDF compared, reviewed on its own (a pdf item) | Open or close the list of the PDF's changes ("PDF comparison"), as its button **Every change** does. Beside a LaTeX source there is no list and `i` does nothing |
| `+` (`=`) / `-` | a PDF (a pdf item, a LaTeX source's PDF), a picture | Zoom in / out by the viewer's steps |
| `0` / `1` | the same | Fit the width (a picture: the pane) / 100%, the PDF's or the picture's own size |
| `l` | a LaTeX source | Both columns, the source alone, the PDF alone, in turn; kept in this browser, and said in a notice |
| `u` | everywhere | Up one level: a file to its worktree's page (a merged file to its project), a worktree or a folder's pictures to its project; a question to the inbox when master came from there, else to its project; a file of the vault to the vault; a project, Projects or the vault to the inbox; on the inbox: "The inbox is the top of the page." |
| `?` | everywhere | The list of keys; Esc or a click outside closes it |
| `Esc` | everywhere | Closes the list or the settings; the comment being written and the drawing of a region close by their own Esc |
| `Ctrl+Enter` | a comment's box, a question's box | Adds the comment, or sends the answer |
| `A`, `B`, … or `1`-`9` | a question card with the focus in it, outside its box | Choose or unchoose that option |

**The guards.** No page key acts while the focus is in a box, while a comment is being written,
while a region is being drawn on a PDF, with Ctrl, Alt or Meta held, or while the list or the
settings are open (but `?` and Esc). A press inside a question card is the card's. `a`, `r`, `s`,
`u`, `h`, `f` and `i` act once however long they are held; the moving keys repeat. While a decision or a
round on the open item is on its way, `a`, `r` and `s` are dropped. A decision by key is the
button's: bound to the hash of the bytes shown, so content changed since is refused with the
button's words in the review's bar, and the page stays. After the decision the page moves on only
when it still shows the item decided. A press an input method took ("Process", key code 229) is read
by its place on the keyboard outside a box; a capital typed under Caps Lock reads as its small
letter; the input method's own Enter and Escape stay its own in the boxes. A key that cannot act
says why (on a new file, which the merge base does not hold and which is shown whole: "changes/add-head/new.md was never
approved: there is no earlier version to compare it with."),
except a press dropped while a decision is on its way. A key never opens VS Code: code is reviewed
there ("Code is reviewed in VS Code.").

**Who a press reaches** (`passKey` in `src/keyreg.ts`). The page has one keydown listener. A press
goes first to the keys a feature adds (`addKeys`: Alt+A and Alt+E on a passage, `i` on a PDF), for a
press the guards above let act, and for a press with Alt also inside a box. Then to the page's own
keys above. The first that takes a press ends it.

## Anchors: where a comment points

Written by the page (and VS Code), kept by the hub as given, read by agents (contract, "A
comment's anchor"). A comment on the whole item has none.

| Where | Anchor |
|---|---|
| Words of a drawn markdown doc | `{lines: [first, last], quote, prefix?, suffix?, nth?}`: the file lines of the block or blocks the words stand in (each block carries `data-l`); the words with spaces evened out (at most 2,000 characters); 32 characters around them; which occurrence, when they stand more than once in those lines |
| Words of a text shown as it is, of a LaTeX source | The same, with the exact lines selected |
| A box, a point or selected words on a PDF page | `{page, rect: [x, y, w, h], quote?}`: the page from 1; the box as fractions of the page from its upper left, 4 decimals; `w = h = 0` for a point (a drag under 4 pixels both ways); the words whose middle lies in the box |
| The same on a LaTeX item's PDF | The same, and `lines`: the lines of the `.tex` where those words stand, when the page finds them (`texLines` in `src/anchor.ts`: runs of three words vote for a place; a formula or a figure gives none) |
| A box or a point on a picture | `{rect: [x, y, w, h], size: [width, height]}`: the box as fractions of the picture from its upper left, 4 decimals, `w = h = 0` for a point; the picture's own size in pixels as master saw it. The hub adds its words for agents beside the comment (`where`) |

## Three guards on what an agent wrote

Nothing of a doc, a file or an agent's words runs in the page or loads from elsewhere.

| Guard | Where | Does |
|---|---|---|
| The markdown rules | `src/markdown.ts` | The page draws the named forms of `<mark>` and `<br>` as markdown. Other markup written in a doc is text. A link leads to another item in review or another file of the same tree, or opens a web address in a new tab, or opens a PDF's page or an item in Zotero (`zotero://open-pdf/…/items/<key>?page=<n>`, `zotero://select/…`, matched whole), or is no link. A picture is drawn only from the `openspec` folder the doc lies in, through `asset` |
| The allow-list | `src/sanitize.ts`, `src/diagram-svg.ts` | Only the page's own few tags and attributes reach the page; a picture only from this doc's `asset` address; a diagram's SVG is cleaned the same way |
| The content security policy | `index.html` | No inline script, no script, picture, media file or request from outside the hub, no code made from text. For the components of a progress page it lets the page compile WebAssembly (`'wasm-unsafe-eval'`, the 3D scenes' reader), start workers of its own (`worker-src 'self' blob:`), play media from the hub (`media-src 'self'`) and show the hub's own files in a frame (`frame-src 'self'`); such a frame holds a media file the hub sends sandboxed, with no origin |

Every other text of an agent (a file shown as it is, a question, an option, a comment) is set as
text. The page draws nothing inside a frame (`src/main.tsx`), besides the hub's own frame headers.

## The guards on what is drawn

What an agent wrote may be drawn, but never so that master reads something other than what is
written (`test/unit/markdown.test.ts`, `math.test.ts`, `turns.test.ts`,
`test/browser/guards-drawn.test.ts`).

- **`==words==` is a highlight** (`src/markdown.ts`): the mark an agent leaves where master decided
  a point. A comparison stays as written: `a == b`, an unclosed mark, a mark in code, `==` inside a
  word or between punctuation (`pred==gt`, `type(x)=="int"`, `a[i]==b[i]`), `==` with no letter or
  digit between it and the spaces around it (`Replace "==" with "is"`, `==>`), one touching `<` or
  `>`, one opening right before a quoted value (`mode =="fast"`) and one closing right before a
  space and a number (`x== 3`; so `==done== 3 times` stays as written too). A mark opens only after
  the start, a space or an opening mark and closes only before the end, a space or closing
  punctuation. Chinese and Japanese, written without spaces, pair `==` by design.
- **No formula can take the tab down, hold it, or lay words over words** (`src/math-guard.ts`,
  drawn by `src/math.ts`). Before KaTeX: at most 4,000 characters; a formula that defines commands
  of its own gets 6,000 expansions over its length; a rule read from KaTeX's parse (`judge`, `uses`)
  shows as written a lap, a smash, a raised box, a bar thicker than a line, a direction mark, a row
  moved up into another (a small negative row gap is measured on KaTeX's drawing, `apart`), and
  space going back over words; KaTeX's own signs built that way (`\coloneqq`, `\llbracket`, `\TeX`
  and the rest, `OWN`) are drawn. After KaTeX: at most 200 elements deep and 12,000 large
  (`measure`). A formula's colours are not taken (`plain`). One over a bound is shown as written,
  whole, its title "Shown as written: it uses a lap, which can put words out of sight.", and one on
  a line of its own says the same under it; a direction mark in it is shown by its name
  (`⟨U+202E⟩`). Once the fonts are in, an inline formula wider than its line is shown as written
  ("it is wider than its line"), and one on a line of its own that is wider scrolls and says
  "Scroll sideways for the rest" while more of it lies to the right, looked at again when its box
  changes size. A tag follows its formula in the line. The first 300 formulas of a doc are drawn at
  once, the rest in turns of 150.
- **A direction control turns nothing** (`src/text.ts`). A direction control or mark (U+202A–202E,
  U+2066–2069, U+200E, U+200F, U+061C) would turn the text after it, so that "ton devorppa" after a
  right-to-left override reads "approved not". In a doc (made in its markup before it is laid out,
  `markTurnsHtml`), a text shown as it is (`isolateTurns`), a question's words and options, a
  comment and its passage, a question's row in the inbox, an item's path in the review's head and a
  toast (`Words` in `src/ui/parts.tsx`), each is drawn as a small mark naming it ("RLO", its full name
  in its title) and isolated. A browser notification holds text only: there it reads as its name in
  brackets ("report[RLO]fdp.exe", `turnsNamed`). The character stays in the text, so a passage
  selected across it is the text as written. The allow-list lets `data-bidi` through only on a
  `span` with a known name.

## Code review: one entry per worktree, opened in VS Code

- **Code files are never listed one by one on the page.** A file of a worktree outside its
  `openspec` folder is of kind `code` and is reviewed in VS Code. The code items of a worktree that
  wait are gathered into one entry per worktree.
- **Where the entry stands.** In the inbox and in a worktree's "Needs you", as a row with the
  official VS Code icon, the worktree's name and how many of its files wait: `add-head-cc · 4 code
  files`. In the side menu, as the row `vscode` after the worktree's tree, with that count. On a
  worktree's card and page, as **Code in VS Code**, always there.
- **A click opens VS Code on the worktree's folder**: the link is `vscode://file<path>`, with the
  `path` the hub answers for the worktree (`GET …/worktrees`). The VS Code extension, which speaks
  to the hub itself, shows the worktree's changed code there. Nothing of the code review happens on
  the page, and a key never opens VS Code ("Code is reviewed in VS Code.").
- **The worktree goes back to the agent** as soon as master's Send leaves any of its code items
  `commented`: its `vscode` row keeps its link, shows the back arrow and no number, its entry
  leaves the inbox and the lists of what waits, and no count includes its code, until none of its
  code is `commented` any more.

## Build and test

| Step | Command, in this folder |
|---|---|
| Install | `npm ci` (the first time on a new machine; `npm install` only to change a version) |
| Build | `npm run build`, after `.dev/vendor/pele.sh` and `.dev/present/part.sh` (the component part; without it the build stops and says so): writes `dist.next/`, then puts it in the place of `dist/` (by way of `dist.old/`); the last build's parts (`chunks/`, `fonts/`, named in `parts.json`) are kept beside the new ones. The picture's worker (`src/flat-worker.ts`) is built first, into `chunks/`, and its name goes into the page's script |
| Types | `npm run check` |
| Unit tests | `npm run test:unit` (no browser, no build) |
| Browser tests | `npm run test:browser`: builds into a scratch folder (`test/built.mjs`, `build.mjs --out`), then drives Google Chrome against a stand-in hub serving that build |
| All three | `npm test` |
| Look at it | `npm run demo`: the stand-in hub filled with what there is to see, on a build of its own in a scratch folder; it prints the address (`test/demo.ts` says what stands where) |

- **`dist/` is written by `npm run build` alone.** The browser tests and the demo build into a
  scratch folder of their own (removed after), so running them never swaps the page a hub serves
  to master.
- **The tests need no hub.** `test/hub.ts` is a stand-in that speaks the contract from memory over
  HTTP and the stream, on a free port, and serves the built page: projects with a main checkout and
  worktrees (files as bytes, the merge base's content beside them), holders (`take`), the review of
  every changed file, checks and the gate, questions, Send and what a holder's `read` answers,
  unread counts, notices, the away switch and Notify's state, the vault, and the files' routes
  (`file`, `doc`, `asset`, `diff`, `tree`, `builds`, and `media` whole or in parts, from `hub.fake.media`). It builds no PDF: a test sets the build of a
  document (`hub.fake.build(project, worktree, document, state, {errors})`, which tells the stream
  `builds.changed`) and writes its PDF; `hub.fake.noBuilds` makes it a hub from before the builds.
  It answers refusals in the contract's shape. It is a
  test's tool, not the hub: where the two differ the contract is right, and the stand-in is to be
  corrected.
- **What a test stands on** (`test/harness.ts`): `Hub.start()` starts a stand-in; `hub.project`,
  `hub.write(project, '<worktree>:<path>', content)` (a changed file of a worktree waits at once;
  nothing before the colon writes the main checkout) and `doc(worktree, path)` for a name under
  `openspec/`; `hub.agent(project, worktree, 'cc' | 'cx' | 'ag')` is an agent that holds the
  worktree, with `review`, `outer`, `ask`, `read` and `done` (a `review` of a gated item first has
  an agent of another type check the file, as the gate asks); `hub.check`, `hub.hash`,
  `hub.items`, `hub.worktrees`, `hub.inbox`, `hub.http`; `hub.halt()` and `hub.again()` stop the
  stand-in and bring it back on its port; `hub.fake` is the stand-in itself, for what no request
  does (the merge base's content, a deleted file, a project whose folder is gone, Notify's state,
  the vault's files, an event of the stream). The tests refuse the ports 46500 and 46600.
- **The Read views' tests** (`test/read/`) run against the real papers service: `test/read/stack.ts`
  starts the stand-in hub, a stand-in for Zotero's local API and the binary named in
  `CORTEX_PAPERS_BIN` (else `.dev/bin/cortex-papers`, built by `.dev/service/build.sh go`), on
  free ports with stores of their own; the stand-in hub passes `/v1/papers` on and keeps the lines
  sent to a coordinator (`hub.fake.lines`). `test/read/browser/read-e2e.test.ts` is one run with
  the real hub as well (`HUB_BIN`, else `.dev/bin/hub`), a script in Orca's place and `console.py`
  as the task's agent. Where a binary is missing these tests are skipped and say so.
- **What a browser test fails on**, besides its own assertions (`withPage`): an error on the page
  or in its console, an answer of 400 or more the test did not expect, a request that leaves the
  stand-in.
- **One test runs on the hub itself** (`test/browser/progress-real.test.ts`): a progress page in review, its media through the real `media` request, and the Progress view, on a hub built from `.dev/engine` that the test starts on a free port with a store and a workspace of its own in a temporary folder. It runs when `HUB_BIN` names that built hub and is skipped without it; the head of the file says how.
- **Chrome** is the installed one (`channel: 'chrome'`, or the channel named in `HUB_CHROME`);
  nothing is downloaded. Where Chrome fails with "Socket path too long", run the tests with
  `TMPDIR` unset.

- **A tab left open across a new build** loads the parts it needs later (pdf.js, the diagram types)
  from the build before, which is kept. Across two builds such a part is gone: the PDF or the
  diagram says it could not be loaded, and the shell says "The page was updated since this tab was
  opened: reload" once the page's `index.html` names another script than the tab runs (`src/parts.ts`).

## What is where

| File | Holds |
|---|---|
| `src/main.tsx` | The entry: the frame guard, the theme, the store, the shell. It exports the store, so a browser test reaches the page's one store by importing the script's own address again; nothing of the page imports it and no global names it |
| `src/names.ts` | An item's name, `<worktree>:<path from the worktree's top>`: its worktree, its path from the `openspec` folder (what `tree` and `doc` take), the short name the page shows, the key of a tree, the name of a file beside another |
| `src/route.ts` | The places after `#`: `#/inbox`, `#/projects`, `#/p/<id>`, `#/p/<id>/w/<worktree>`, `#/p/<id>/i/<name>` (with `/L<first>-<last>`: opened at those lines), `#/p/<id>/g/<worktree>:<folder>`, `#/q/<id>`, `#/vault`, `#/vault/<path>`, `#/progress`, `#/progress/<project>/<page>`, `#/read/<entry>[/<rest>][?<query>]`; an address that does not read is the inbox |
| `src/tune.ts`, `src/ui/tune.tsx` | The layout's numbers tried live: the table's width and fit kept in this browser (`hub-ui-layout`), set on the root over `styles/layout.css`; the gear's Layout part |
| `src/prefs.ts` | What this browser keeps of master's settings (`hub-ui`): the theme, Notify, the changes shown or hidden, the rows and folders of the trees master unfolded |
| `src/types.ts` | The hub's answers, the stream's events, and the anchor shapes |
| `src/api.ts` | The one door to the hub: every request (`cache: 'no-store'`) and the stream |
| `src/store.ts` | The state and what master can do: the lists read (projects, inbox, a project's items and worktrees, a worktree's page, the trees shown, the vault), re-reads gathered for 80 ms and numbered, the stream's events, the rows and folders master unfolded (`dirs`, kept) and those on the way to the place shown that he folded again (`shut`, not kept), this browser's Notify, the away switch and Notify's state, I know, Forget |
| `src/store-open.ts` | The open item (or a file not in review, read only): what is read for it by its kind (`readItem`), the PDF of a LaTeX source's document (the hub's, by `X-Hub-Compiled`; for a file not in review the page's own walk up to the document by the same rule, `documentPdf`), its freshness check, the build of a latex item's document (`readBuild`), open, close, reload |
| `src/store-decide.ts` | The unsent comments and rejects, where each passage stands now, Approve (with a note), Reject, master's Send of a project (sent again without an item that left review, whose comments are held back; Drop of what is held back), and the words of a refusal |
| `src/send.ts` | What waits to be sent (an item's entry, per project), what is held back because its item left review, the rounds of a Send, the words of the bar and of a Send done, a sent draft known among the hub's comments |
| `src/worktrees.ts` | A project's worktrees as the page shows them: the races (worktrees that share an OpenSpec change), a holder, what is unread and what waits in words, the files of a change in review |
| `src/tree.ts` | One `openspec` folder as a tree: built from `tree` and the worktree's items, its order, the marks (a deletion that waits), a file's type, what waits in a folder, the folders that are pages, the files Approve all takes, the key a fold is kept under, which folders stand unfolded on the way to the place shown (`wayTo`) |
| `src/inbox.ts` | The rows of the inbox and of a project, and the inbox's sections; code per worktree and the link that opens VS Code; an agent type's name; a "things done" in words; what came to wait since the last read, for this browser's Notify |
| `src/problems.ts` | A project's problems: its questions not answered, in the inbox's order, for the project or one worktree; the chip's words |
| `src/paper.ts`, `src/ui/paper.tsx`, `src/columns.ts` | A paper: its rows on the project's page and the worktree's, its build's words, the merged paper nobody holds, the paper a source not in review belongs to and the paper's unsent comments whole; a LaTeX source's columns, kept in this browser |
| `src/facts.ts` | What an item says: who marked it, changed since a decision, a deletion, evidence, a check or none on a gated document, approved without a check |
| `src/build.ts` | What the review says of a LaTeX document's build: the line for one that waits or is being built, the failure with its error lines, nothing for a built one |
| `src/compare.ts`, `src/commented.ts` | What a file is compared with (approved, the text at the Send of comments, the merge base, new); that text, kept in IndexedDB |
| `src/composing.ts`, `src/keys-comment.ts`, `src/grow.ts` | The comment each tab writes; Alt+E and Alt+A; boxes that grow |
| `src/answer.ts`, `src/drafts.ts` | A question's answer; what master wrote and has not sent, kept in this browser |
| `src/away.ts` | The away switch and Notify's state in words: the hub's answer read defensively, the words beside the switch, the panel's sentences, a message that did not leave or may not have arrived as a row |
| `src/keys.ts`, `src/keyreg.ts`, `src/keys-decide.ts`, `src/keys-pdf.ts` | A press as its key (Caps Lock, an input method), the guards (`gate`), the list of keys, the order `j k [ ]` walk, the words a key says when it cannot act; who a press reaches; `a`, `r`, `s` (`a` takes no picture master could not see); `i` |
| `src/signin.ts` | The sign-ins to Tailscale that end soon, on a page that came over `cortex direct` |
| `src/side.ts` | The side menu's width: by its rows, by hand, and what gives way to the reading column |
| `src/phone-tap.ts`, `src/ui/phone.tsx`, `src/ui/phone-review.tsx`, `src/styles/phone.css` | A phone's window (above, "On a phone"): what a tap takes, the head of a view that fills the window, the foot of a review and the file's own view, and every rule of its look |
| `src/styles/touch.css` | A tablet (above, "On a tablet"): the sizes of what is pressed on a screen worked by fingers |
| `src/ui/size.ts`, `src/ui/rail.tsx`, `src/place.ts` | The window's size as a view follows it; the rail of an `expanded` window; the block or the line at the top of a pane, kept while the pane's width changes |
| `src/layout.ts`, `src/paths.ts`, `src/tabs-guard.ts`, `src/parts.ts` | The window's five sizes, a phone's window among them, and the growth of a wide one; short paths; the guard against too many tabs; a part loaded on first use that is gone after a new build |
| `src/markdown.ts`, `src/sanitize.ts`, `src/text.ts` | A doc's text as safe markup; the allow-list; words cut short, sizes, and the direction controls |
| `src/math.ts`, `src/math-guard.ts`, `src/diagram.ts`, `src/diagram-map.ts`, `src/diagram-svg.ts`, `src/pele.ts` | Formulas by KaTeX within their bounds; mermaid diagrams by pele (loaded on first use), their SVG's allow-list, and where the parts of a drawing stand in its source (a comment on a part, its mark, what changed). pele is the git submodule `.dev/vendor/pele`, built by `.dev/vendor/pele.sh`; `package.json` names it as `file:../vendor/pele` |
| `src/present.ts`, `src/progress.ts` | A progress page's component calls drawn by the component library's part (loaded on first use; `.dev/present/part.sh` builds it and the page's build copies it into `chunks/`), the files they name, the source switch among a figure's tools, Disable all; the merged progress pages by project and date |
| `src/difftext.ts`, `src/diff.ts`, `src/changes.ts` | The hub's diff as rows and the page's own diff of two texts; a drawn doc compared with its approved text, the changes marked in place; the steps through them |
| `src/pictures.ts`, `src/zoom.ts`, `src/flat-worker.ts` | Which files are pictures, a folder's pictures, whether a picture's bytes are whole and why not in words, one flat colour; the stage's zoom, pan and fit |
| `src/pdfdiff.ts`, `src/texplace.ts`, `src/pdfplaces.ts` | A PDF compared with the version approved; where lines of a LaTeX source stand in its PDF and a section's span; a PDF comment's region found again by its words |
| `src/anchor.ts`, `src/passage.ts` | Anchors: region math, a picture's region, their words, the LaTeX line finder; a selection as a passage and the marks in a drawn text |
| `src/ui/` | The views: `app` (the shell, the side menu, the settings), `rail` and `size` (above), `away`, `keys` (the page's one keydown listener and the list of keys), `tree` (a project's branch of the side menu: its worktrees, its merged docs, a tree with its marks, the code review's row, Approve all, the legend), `inbox`, `notice` (a "things done" with I know), `projects` (the list with Forget, one project's page with its worktrees and races), `worktree` (a worktree's page), `vault`, `progress` (the merged progress pages and one of them, read only), `priority`, `question`, `review`, `review-head`, `review-decide`, `selmenu`, `comments`, `send`, `writing` (Your words on …), `notices` (New question in …), `mathtext`, `stage`, `lightbox`, `grid`, `problems`, `parts`, `icons` |
| `src/ui/viewers/` | `index` (which viewer draws a file), `doc` (markdown drawn), `source` (a text with line numbers), `pdf`, `pdfcompare`, `outer`, `picture`, `other` (a file the page does not draw) |
| `src/styles/` | `layout.css` (the layout's numbers to tune, in one block), `app.css` (the look, its colours, the frame, the review; it imports the rest), `tree.css`, `worktrees.css` (a project's page, the worktrees' cards and races, a worktree's page, the vault), `inbox.css`, `away.css`, `shell.css`, `send.css`, `comments.css`, `guards.css`, `doc.css`, `pdf.css`, `facts.css`, `pictures.css`, `problems.css` |
| `src/read/` | The Read views (above, "The Read views"): `entries` (the five entries, the frame, the side menu's part, the inbox's section, the keys' list), `api` (the requests to the papers service and the coordinator's line), `coordinator` and `asked` (who the coordinator is in words; what this tab asked for), `library`, `math`, `learn*`, `graph*` (the graph of the Library and the study graph of Math and Learn, with the wiki: their data, their layout, their drawing), `console*`, `candidate*`, `work-*` (the Console's and Candidates' lists), `rows`, `needs`, `follow*` (the inbox's rows), `views.css` (their look, put into the page when a view loads) |
| `test/read/` | Their tests: `unit/` (the pure parts), `browser/` (each view, the inbox's rows and one run through the real hub), `stack.ts` (the papers service, the stand-in Zotero and the stand-in hub together), `lesson.ts` (a lesson's files) |
| `test/hub.ts`, `test/harness.ts` | The stand-in hub; what a browser test stands on (above, "Build and test") |
| `test/phone.ts` | A phone's window in the tests: Orca's tap, words tapped, and what is too small for a finger. The tests that use it are `test/browser/phone*.test.ts`, `test/browser/tablet.test.ts` and `test/read/browser/phone-graph.test.ts` |
| `test/built.mjs` | Runs a command on a build of its own: builds into a scratch folder, names it in `HUB_UI_DIST`, removes it after |
| `test/demo.ts`, `test/sample.ts`, `test/fixtures/` | The demo; sample documents, PDFs and pictures the tests write |
| `test/unit/`, `test/browser/` | The unit tests (pure parts and the store against a stand-in `fetch`) and the browser tests, one file per feature; `test/browser/kept.test.ts` is one walk through the whole page |
