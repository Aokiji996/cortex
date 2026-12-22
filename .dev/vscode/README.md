# Cortex Review

Master's code review in VS Code, against the hub. A window is the review of the one worktree its
folder lies in: a linked git worktree of a project, wherever its folder is (Orca makes them outside
the workspace, for example `~/orca/workspaces/<project>/<name>`). It shows every changed
code file of that worktree the hub lists, marked by an agent or not, each with one of six marks;
the worktree's holder, what its holder has not read, and whether it is settled; the diff against
what master approved, or, for a file never approved, against the start of its branch; deletions to
decide; checks on each file; folders that count what waits; comments, Explain and Approve on lines
and quick rejects kept until master's Send, approvals the hub holds until it, one Send per worktree
(`s`), approve a whole folder, keys that keep up with master, and a Markdown file's preview beside
it. A project's main checkout is never reviewed: a window on it says so.

Extension id `cortex.hub-review`; the link
`vscode://cortex.hub-review/review?project=<id>&worktree=<name>` opens a worktree's review. The
hub's contract is `../contract/README.md`.

## State

| Part | Folder | State |
|---|---|---|
| The hub's requests, its stream, where the hub is | `src/hub` | Built and tested |
| The review without VS Code: which worktree a folder lies in, list, the worktree's line, the six marks and the folders' marks, decisions, master's Send, anchors, order, the key guards, where master went after a key, pages, a folder's approval, closing after `s` | `src/review` | Built and tested |
| The VS Code side: tree, pages, comment threads, marks, language features, commands, keys, the status bar's keys, the Markdown preview, the link | `src/ui`, `src/extension.ts` | Built; tested against a stand-in of VS Code (`test/ui.test.ts`, `test/changed.test.ts`) |
| The stand-in hub, written from the contract | `test/fake-hub.ts`, `test/fake-hub.test.ts` | Built and tested. Every test runs against it: none has run against the hub itself yet |
| The smoke test in a real VS Code window | `test/host/run.ts`, `test/host/suite.ts` | Ported to the hub's model; not run since: it opens a window on master's display, so it is run by hand when master says so |
| The real key test: the package installed into an empty profile, its keys pressed for real on a display of the run's own | `test/host/cold.ts`, `test/host/letters.ts` | Ported to the hub's model and the stand-in hub; not run since. On this machine it opens one window on master's screen (Xephyr), so it is run by hand when master says so |
| What the real key test does before it may press a key | `test/keys-run.test.ts` | Tested: with no display of its own nothing starts |
| The package | `hub-review-0.1.0.vsix` | Not built and not installed yet |

## Install and open

| Step | Command or action |
|---|---|
| Build the package | `pnpm install && pnpm run package` in this folder |
| Install it (master's word first) | `code --install-extension ~/.cortex/.dev/vscode/hub-review-0.1.0.vsix` |
| Open a worktree's review | Open the worktree's folder (or a folder inside it) in VS Code, or `code --open-url 'vscode://cortex.hub-review/review?project=<id>&worktree=<name>'`, or the command **Cortex Review: Open a Worktree's Review…** |
| See it | The Cortex Review icon in the activity bar: the view **Code Review** |

Another review plugin can stay installed beside it: ids, schemes, settings and key contexts differ.
This one sets `diffEditor.wordWrap` to `on` and `diffEditor.renderSideBySide` to `false`, so a diff
is one column. Both are defaults: they hold for every diff of this VS Code, and master's own
settings win over them.

## What master sees and does

- **A window shows the worktree its folder lies in.** The plugin asks the hub for its projects
  (`GET /v1/projects`) and each one's worktrees (`GET /v1/projects/{id}/worktrees`), and matches the
  window's folder against each worktree's `path`, links resolved on both sides. The folder may be
  the worktree's top or any folder inside it; of two worktrees one inside the other, the inner one
  is taken. A window on a project's main checkout says `This window's folder is the main checkout
  of depth: the main checkout is not reviewed; open a worktree.`; any other folder `This window's
  folder is no worktree of any project.` Both offer **Open a Worktree's Review**. When the worktree
  is removed, or made, while the window is open, the view follows the hub's `worktrees.changed`.
- **The view is the worktree's code review.** Its title is `<worktree>: code review`, for example
  `add-head: code review`, and every sentence that names the review says the same: `Sent to the
  code review of add-head: …`. The badge counts the files that wait. The picker (**Open a
  Worktree's Review…**) lists every worktree of every project as `add-head: code review`, with its
  project, how many files wait, who holds it (`held by cx`, `no agent holds it`) and its folder.
  (The window's own title is VS Code's, from the setting `window.title`. The plugin does not set
  it: a setting written into the worktree would be a changed file of the review.)
- **The worktree's line** stands above the files, from the worktree's entry in the hub's list:
  `Held by cx (Codex) since 12/20/2026, 9:14:03 PM · 3 things you sent are not read yet (since …) ·
  not settled.` It says who holds the worktree (the agent's type, `cc` Claude Code, `cx` Codex,
  `ag` Antigravity, and since when; `No agent holds it`), how many things master sent that its
  holder has not read (`nothing you sent is unread`; with no holder, `2 things you sent wait for
  the agent that takes it`), and whether it is settled (`settled: all approved and sent`). It
  follows the stream: `worktrees.changed` for the holder and what is unread, and it is read again
  shortly after the worktree's items changed and after a Send, since `settled` follows the items.
- **The worktree goes back with the agent** as soon as master's Send leaves any of its code files
  `commented`. The view says `sent back · with the agent` beside any feedback not sent, and has no
  badge. The picker says `sent back, with the agent`. The folder rows and Explorer folder badges
  show no waiting counts. All files keep their marks and master can still open them, walk the
  waiting files with `j` and `k`, comment, approve and Send. The counts come back as soon as no
  file is `commented` and include every file that waits, even files added or changed in the
  meantime.
- **Every changed file waits.** The view lists every changed code file of the worktree the hub
  lists (`GET /v1/projects/{id}/items?kind=code&worktree=<name>`), whether an agent marked it or
  not. Keys, Send and a folder's approval treat each as any waiting file. Documents under
  `openspec/` are reviewed on the page, never here.
- **Six marks**, the row's icon in the view and a badge in VS Code's Explorer:

  | Mark | Icon | Badge | When |
  |---|---|---|---|
  | Waits | yellow filled circle | `●` | In review, no check stands on it |
  | Checked | yellow filled check | `◎` | In review; a clean check by an agent of another type than the holder's stands on it as it is now |
  | Changed since your decision | yellow dot in a ring | `◉` | Master approved it, or commented on it, and it changed since: it waits again |
  | Deleted | yellow bin | `✕` | The file was deleted: master approves the deletion or comments on what it held |
  | Approved | green check | `✓` | Approved (not sent, without a check, with a note: the row says which) |
  | Back with the agent | red arrow left | `←` | Commented or rejected, sent or not |

  The order, when two would hold: approved, back with the agent, deleted, changed, checked, waits.
  **What the Marks Mean** (the view title's `?`, and the view's welcome text) lists the six and the
  three of a folder.
- **Behind the name** stands what the icon does not say: `new` (it stands nowhere in what it is
  compared with), `no agent marked it`, `changed since cc marked it`, `changed since your approval`
  (or `your comments`), `checked by cx` or `not checked` on a file that waits, `deleted`, `deleted,
  approved`, `rejected · not sent`, `rejected`, `approved · not sent` (with `note: …` when the
  approval has one), `approved without a check`, `approved · note waits for the agent`, `approved ·
  changed as your note asked`, `2 not sent`, `cannot be read now`. The row's tooltip says it whole,
  with the type that put it in review (or that no agent's mark stands) and when. Neither counts a
  comment that was sent: a row says only how many wait to be sent.
- **Folders** say, in the view and as a badge on the folder in the Explorer, how many files under
  them wait (waits, checked, changed, deleted; the badge up to 99) while the worktree is with
  master. When none waits, `←` in red (the view: `sent back`, the folder drawn as the arrow) if a
  file under it is back with the agent, `✓` in green (`all approved`) when every file under it is
  approved, nothing otherwise. Every folder above a row has it, however deep.
- **A click** opens the diff (or the file now, when master chose that with `h`, below), in one
  column: the file as the hub serves it now, with what changed since what it is compared with
  (`GET file?base=1`) marked in it, the added lines green and the removed ones red where they
  stood. A file master approved is compared with that approval, its tab `loss.py (approved ↔ now)`;
  a file master never approved with the file at the start of its branch (the merge base of the
  worktree's HEAD and the main checkout's HEAD), its tab `loss.py (start of the branch ↔ now)`.
  Only a file that is new there opens alone and whole. VS Code's **Toggle Inline View** (the diff's
  `…` menu) shows two columns again, as master's own setting. What is shown is pages of a read-only
  file system: nothing can be typed into them. Go to definition, hover, references, the outline,
  folding and the problems of the file on disk are shown on the page. If what was approved cannot
  be read, master is told and the hub's own diff is shown.
- **An approved file that changes comes back**: its mark is changed since your decision, it counts
  as waiting, `j` goes to it, and its diff is against what master approved. An approval whose note
  stands does not come back.
- **A deleted file is a decision.** A click opens one page, what it held (`file?base=1`), whole and
  read-only; the status bar says `old_eval.py (deleted: what it held): comment on its lines, or
  press a to approve the deletion.` Master comments on its lines as on any page, and the comments
  go at the Send bound to the hash `gone`; `a` approves the deletion with the hash `gone`. `h` says
  `old_eval.py is deleted: there is only what it held.` An approved deletion stays a row: `deleted,
  approved`.
- **Checks.** A file that waits says `checked by cx` while a clean check by an agent of another
  type than the holder's stands on it as it is now, else `not checked`. Master is never stopped: a
  file approved with no check standing says `approved without a check` (the hub records it
  `unchecked`), and a folder's confirmation says how many have none. A deletion's approval is never
  without a check.
- **A Send that leaves the worktree settled**: when the hub then says the worktree is `settled`
  (it has items, every one approved and sent, none holding comments, none whose note waits), a
  second notice says `add-head: all approved and sent: the coordinator merges it.` The plugin does
  no git.
- **h switches the diff and the file now.** On a file in front, `h` (or `Alt+H`, or the title
  bar's button) shows the file as it is now, alone, whole and read-only, in place of its diff;
  again, the diff comes back. `h` flips what the file in front shows, and the button offers the
  other view of it. The diff is shown by default; the choice holds for every file opened after it,
  in every window on any worktree, and is kept in VS Code's global storage (`globalState`), also
  when VS Code is opened again. A file that is new has no diff: `h` says so in the status bar
  (`src/d.ts is new: there is only the file as it is now.`) and changes nothing, and the button is
  not shown on it; nor on a deletion.
- **The Explorer** marks the same files with the same badges and colours, and each folder above
  them with its own mark; nothing is carried up by VS Code, so a folded folder still says what lies
  under it.
- **A comment stays on its passage while it waits to be sent.** Its anchor keeps the words right
  before and after the passage, as the page's comments do. After an agent's edit the thread stands
  on the passage where it is now: found by its text, two equal passages told apart by the words
  around them. When the passage itself changed, the thread says `the passage has changed since` and
  stands between the words that stood around it, or at its old lines.
- **Nothing master gives reaches an agent before master's Send.** An approval is recorded at once
  and held by the hub; comments, Explain and Approve on lines and quick rejects are kept in the
  window. One Send of the worktree carries all of them in one request and wakes the worktree's
  holder once.
- **A comment** is written on lines of the file now (the `+` in the gutter, or a selection), and
  **Add Comment** (or `Ctrl+Enter` in the box) keeps it **not sent**: it stands beside its lines
  in its thread, marked `not sent`, and nothing reaches an agent yet. Comments on one passage are
  one thread (`2 not sent`); a reply in a thread is another comment on the same
  passage. A comment on the whole file comes from the row's menu, also not sent. A comment not
  sent yet has **Edit** and **Remove** on it; its edit box has **Save** first (also `Ctrl+Enter`)
  and **Cancel** second.
- **A comment that was sent is no longer shown** (master's words: "the comments will be cleaned
  when it was sent to the agent", "no need to keep it until the docs approve"). From the moment the
  Send is taken its thread is gone from beside its lines, and a thread holds only comments not sent
  yet: one written later on the same passage stands alone in its thread. No row and no tooltip
  counts it (`2 comments` is said nowhere), and the view counts only what waits to be sent. What is
  not the comment itself stays: the file is back with the agent (the red arrow, `sent back` on its
  folder, `rejected` on the row of a file master rejected, `changed since your comments` once it
  comes back), and the notice says what went. The hub still keeps it for the worktree's holder until
  it is dealt with, and still answers it on the item; the plugin does not draw it, whoever sent it
  (this window, another one, the page).
- **Explain and Approve on lines.** A new comment box has two more buttons beside Add Comment:
  **Explain This** (master asks the agent to explain the passage) and **Approve These Lines**
  (master approves that passage alone, such as one proposal of a file). Words are optional: with
  none the hub keeps "Explain this passage" or "Approve". **Alt+E** or **Alt+A** with lines
  selected on a page of the review opens such a box on those lines, as Explain or as Approve; its
  button, or Add Comment with words, keeps it. The file stays as it was: it still waits. While it
  waits to be sent it is labelled `Explain · not sent` or `Approve these lines · not sent`; sent, it
  is gone from beside its lines as any comment is. Neither is taken on the whole file.
- **What waits to be sent is counted:** the view's description says `3 comments, 1 reject, 2
  approvals not sent` beside `5 to review` or `sent back · with the agent`, and a row says `2 not
  sent`. Comments and rejects are kept per worktree in the window's own storage, so a reload of
  the window, or VS Code closed and opened again on the worktree, loses none; the approvals are
  the hub's (`held`).
- **Send Feedback** (the send button in the view's title, or the command **Cortex Review: Send
  Feedback**) is master's Send of this worktree: every comment and reject not sent of its files,
  and every approval of the worktree the hub holds, go in one request (`POST send {rounds,
  worktree}`). The hub writes them together and wakes the worktree's holder once. Approvals of
  other worktrees stay held: the page's Send carries those. An approval master gave on the page for
  a document of this worktree goes with it too, since the hub's Send of a worktree carries all of
  that worktree's approvals; the view counts the code's alone, and the notice says how many the
  hub released. Master may send after reviewing only some files. The notice says what went, and
  whom it reaches: `Sent to the code review of add-head: 4 comments on 3 files (1 reject, 1 explain)
  and 4 approvals. Its holder, cx, is told once.`, or, for a worktree nobody holds, `… No agent
  holds it: what you sent waits for the one that takes it.` Nothing waits: `Nothing waits to be
  sent in the code review of add-head.`, and nothing is asked of the hub. A file that left review
  keeps its comments not sent: master is asked to copy their words or remove them.
- **When the hub refuses the Send, nothing was sent:** it is all or nothing. Master is told the
  file it is about, for example "Send feedback: src/loss.py changed since it was shown: look at
  it again, then send again. Nothing was sent: your 4 comments on 3 files and 4 approvals stay not
  sent.", and that file is brought to the front, read as it is now. Every comment stays not sent
  and every approval held; Send Feedback again sends them once master has looked.
- **The page's Send** of the project carries this worktree's held approvals too: the rows follow
  the hub's stream, and `not sent` leaves them. Comments and rejects kept here are this
  window's, and only its Send carries them.
- **A comment goes bound to the bytes it was written on.** Each comment keeps the hash of the file
  as master was shown it when writing it. When the file changed since (its open page read it
  again, or the window was reloaded), Send Feedback refuses it the same way ("changed since it was
  shown"), before anything reaches the hub, and brings the file in front. Its comments are then
  bound to the file as it is now, so the next Send Feedback takes them: they never go silently
  attached to text master did not see.
- **Nothing is sent while a comment is being edited:** Send Feedback says "Save or Cancel the
  comment you are editing, then send", so words typed and not saved are never lost. While the
  feedback is on its way, an unsent comment cannot be edited or removed; a new one may be written,
  and stays not sent.
- **Approve** is on each row (several rows may be selected) and in the title bar of the file in
  front. It is one request, **final at once**: the file is `approved` and leaves what waits, and
  the hub holds the approval until master's Send (`approved · not sent`). An approval cannot be
  taken back; master writes a comment on the file to ask for more. Comments not sent on the file
  stay comments and go with the Send: the agent works them in and the file comes back to master
  ("src/a.ts is approved, not sent yet. Its 2 comments go with the Send: it comes back to you once
  they are worked in."). They are never a note.
- **Approve with a Note…** (the row's menu, the title bar's `…`) is the one way to give a note:
  master's words (1 to 2,000 characters, for example `merge the two loops`) ask for a small change
  that needs no new review. The note goes with the approval at the Send; the row then says
  `approved · note waits for the agent`, `approved · changed as your note asked` once the file
  changed, and `approved` once the agent settled it.
- **Reject** (`r`, the row, the title bar) asks nothing and sends nothing: the reject is kept in
  the window, not sent, like a comment. The file leaves what waits; its row says `rejected · not
  sent`, and a thread on its first line `Rejected · not sent`, with **Remove**: removed, the file
  waits again and nothing was sent. The Send carries it after the file's comments, as the hub's
  quick reject (a comment with no words, kept as `rejected`); sent, its thread is gone and the row
  says `rejected`. A file already rejected is not rejected again.
- **Refused before any request:** `a` on a file rejected and not sent ("src/a.py is rejected, not
  sent: remove the reject (its thread's Remove) to approve it."), and `r` on an approved file
  ("src/a.py is approved, and an approval is final: write a comment on it to ask for more.").
- **After a decision on the file in front**, the next file that waits opens (setting
  `hubReview.nextAfterDecision`): by a key, at once, before the hub answers (below); by the
  title bar's button, once the decision is taken.
- **Approve All in This Folder** (a folder row's check-all, on a folder that holds waiting files)
  and **Approve All Waiting Files** (the view's title, while any file waits) approve every waiting
  file under it, however deep, after one confirmation: `Approve 12 files in src/model/?`, up to ten
  paths and "and 2 more", how many are deletions and how many have no check, how many hold
  comments not sent (they go with the next Send), and what is not included (a file rejected and not
  sent, one that cannot be read now, one a key is deciding on). On the button the files are
  approved in one request, all or nothing, each bound to the hash its row had when the
  confirmation was shown: `12 files approved in src/model/. They go to the worktree's holder with
  your next Send.` A refusal names the file and approves none: `Nothing was approved: src/model/loss.py
  changed since the confirmation was shown. Look at it, then approve again.` More than 200 files go
  in requests of 200 in the tree's order; a refusal stops the rest and says how many went.
- **s sends and closes.** `s` (or `Alt+S`, or the command **Send Feedback and Close**) is master's
  Send of the worktree at once, with no list first; the notice follows. Then the window closes
  when nothing of the worktree is left: no file waits and nothing is left to send.
  It stays, and says why, when files still wait (`The window stays open: 3 files still wait for
  your review.`), an editor has unsaved changes, a program runs in a terminal, a debug session or a
  task runs, or the window was not opened for the review (by the link or the picker), and
  when the Send was refused. While the worktree is with the agent, `s` says `The window stays open:
  there is still code waiting for your review.` when files still wait. `s` sends nothing, and the
  status bar says why, while a comment is being edited or a comment box holds words not added
  (`Save or Cancel the comment you are
  editing, then press s.`), when another review key follows it within 0.4 s (`s was followed by
  other keys: nothing sent. Press s alone to send.`), when it is a held key, and while the decision
  before is with the hub. Send Feedback, the button, sends and never closes.
- **A decision is bound to what master was shown:** the hash of the bytes the open page last
  read, or the list's hash when the file is not open. When the file changed since, the hub
  refuses (409 `changed`): nothing is decided, master is told "<file> changed since it was shown:
  look at it again", and the page is read again. A page follows the file on disk by itself: the
  hub tells the stream within a few seconds.
- **A Markdown file** (`.md`, `.markdown`) opens with VS Code's own rendered preview beside its
  page, in a second column; the keyboard stays in the page, so `a` approves the Markdown file. The
  preview is of the file on disk and follows the agent's edits. The next Markdown file reuses its
  place; a file that is no Markdown closes it and the column it made. A preview master opened is
  never closed. The setting `hubReview.markdownPreview` turns it off.
- **The link** of a worktree this window shows focuses the view. Another worktree opens in a new
  window (or the window open on it comes to the front); an empty window is reused. That window
  shows the view once its review is read.

## Keys

| Key | Does |
|---|---|
| `a` or `Alt+A` | Approve the file in front: final at once, held until the Send |
| `Alt+A` with lines selected | Open a comment box on those lines as Approve (that passage alone) |
| `Alt+E` with lines selected | Open a comment box on those lines as Explain |
| `r` or `Alt+R` | Reject the file in front: not sent until the Send, no question |
| `j` or `Alt+J` | Next file that waits |
| `k` or `Alt+K` | Previous file that waits |
| `h` or `Alt+H` | Switch the file in front between its diff (against what you approved, or the start of its branch) and the file as it is now |
| `s` or `Alt+S` | Send the worktree's feedback, and close the window when nothing of it is left |
| `Ctrl+Enter` in a comment box | Add the comment as not sent; in the box of a comment being edited, Save its new words, still not sent (VS Code's own key for the box's first button) |

**Send Feedback** (the button, never closing) is also the send button in the view's title, or the
command **Cortex Review: Send Feedback** (`Ctrl+Shift+P`).

- **Where they act.** Only in a page of this window's review that has the keyboard: each key is
  bound under `hubReview.reviewKeys && editorTextFocus && resourceScheme == 'hub-review' &&
  !commentEditorFocused && !inQuickOpen && !terminalFocus && focusedView == ''`. In a comment box,
  the command list, the terminal, a view or a read-only file of master's own, a letter is a letter.
  In a Chinese input mode, use the Alt keys.
- **Two quick presses each decide; a held key decides once.** A press sooner than 0.15 s after the
  one before does nothing (it cannot be told from a held key), and the status bar says `a followed
  the key before too quickly: press a again.` A press within a second of the one before counts
  0.15 s after it, once no repeat followed it. A press while the decision before is still with the
  hub does nothing: `The decision before is still being taken.` `a`, `r` and `s` share one
  guard; `j`, `k` and `h` each have their own, and `Alt+A` and `Alt+E` on lines one more. (The
  guard of the older Hub Review 0.13.8, `src/review/keypress.ts`.)
- **The next file comes at the key.** After `a` or `r` the next file that waits is brought before
  the hub answers. When the hub then refuses, master is told in words naming the file, for
  example `src/loss.py: changed since it was shown: nothing was approved. Press k to go back to it.`
- **The keyboard stays where master went.** The next file takes the keyboard only within 0.05 s of
  the key, and only while master is still where the key was pressed. When master went to another
  tab or window, or wrote in a comment box or a text since the key or within a second before it, the
  decision is still taken and the next file comes without the keyboard; the status bar says
  `src/b.py is in front without the keyboard: click here to review it`, and a click puts the
  keyboard in it.
- **The status bar names the keys** while a page of the review is in front:
  `a approve · r reject · j next · k previous · h file now · s send` (`h the diff` while the file
  now is shown; no `h` on a file that has no diff). Its tooltip says where they work and what the Alt keys
  do; a click opens Keyboard Shortcuts on `@ext:cortex.hub-review`.

## Settings

| Setting | Default | Holds |
|---|---|---|
| `hubReview.url` | empty | The hub's address; empty: found as below |
| `hubReview.varDir` | empty | The hub's store folder, where it writes `engine.json`; empty: the `.dev/var` beside this folder |
| `hubReview.nextAfterDecision` | `true` | Open the next file that waits after a decision on the file in front |
| `hubReview.markdownPreview` | `true` | Show the rendered preview of a Markdown file of the review beside its page |
| `hubReview.openIn` | `newWindow` | Where a link opens a worktree's folder: `newWindow` or `thisWindow` |

All five are machine settings: a folder's own settings cannot change them.

## Where the hub is

| Order | Source |
|---|---|
| 1 | The setting `hubReview.url`; one that is no address on this machine is an error, shown in the view |
| 2 | `HUB_URL` of VS Code's environment |
| 3 | `url` of `engine.json` in the store folder: the setting `hubReview.varDir`, else the `.dev/var` beside this folder, baked in at build time |
| 4 | `http://127.0.0.1:46600` |

Only an address on this machine is taken (127.0.0.1, localhost, [::1]). A link's `hub=` is
not read: the plugin finds its hub itself. While the hub cannot be reached the view says so
and the plugin tries again by itself, at once when the window gains focus.

## How it works

- **The place.** `src/review/place.ts` matches the window's first folder that lies in a worktree
  against the hub's lists: both the folder and each worktree's `path` are resolved through links
  (`realpath`), and the folder is in a worktree when it is its top or lies under it. The innermost
  worktree wins. A folder in a project's `repo` that is in none of its worktrees is the main
  checkout, unless it lies in a checkout of its own the hub does not list (a folder with a `.git`
  between it and the repository): that one is no worktree of any project. The worktree's top is
  named as the hub spells it, the files on disk under it as the window has them open. Nothing is
  stored. A project that is gone (`there: false`) is not asked for its worktrees.
- **The worktree's entry.** `name`, `path`, `holder` (`{client, terminal, gen, since}` or null),
  `unread`, `unread_since` and `settled` are read from `GET /v1/projects/{id}/worktrees`: at every
  connect, on the stream's `worktrees.changed` of the project, 0.3 s after the last `items.changed`
  of the worktree (2 s at the latest in a burst), and after a Send.
- **The list.** `GET /v1/projects/{id}/items?kind=code&worktree=<name>`. An item is named
  `<worktree>:<path>`, the path from the worktree's top. The stream's `items.changed` carries the
  item with its hash, its facts and its comments and is applied as it comes, for this worktree's
  code items alone; it also comes when a file in review changed on disk. At every connect the list
  is read again.
- **The pages.** `hub-review:/<path>?project=<id>&worktree=<name>&side=base|now|diff`. Only reading
  a `now` page records its hash as shown; closing it forgets that. A `base` page is what the file
  is compared with, read by `file?base=1` (`X-Hub-Base`: `approved` or `baseline`; 404: new); what
  that is comes from the item's `base` and `baseline`. A deleted file's `base` page is what it
  held, and its comments not sent stand there; its `now` page says it was deleted. A decision on a
  deletion is bound to the hash `gone`. A page of more than 8 MB or of bytes that are no text is
  one line that says so. The plugin runs no git.
- **A comment's anchor** is the contract's passage: `{"lines": [first, last], "quote": "…",
  "prefix": "…", "suffix": "…"}`, lines counted from 1, the quote the text of those lines (at most
  20), and the 32 characters right before and after it as the page reads a file (every run of
  blanks and line ends one space, none at the file's start; none for a passage without text). `nth`
  is never written; a page's anchor that has it, and quotes words inside lines, is read. A comment
  on the whole file and a quick reject have none.
- **The hub's requests for master's decisions.** Approve is `POST /v1/projects/{id}/approve
  {item, hash, note?}`; a folder's approval `{items: [{item, hash}, …]}`, 200 at most each. The
  Send is `POST /v1/projects/{id}/send {rounds: [{item, hash, comments: [{kind?, anchor?, text},
  …]}, …], worktree}`: each file's round holds its comments in the order written (`explain` and
  `approve` with their kind and anchor) and its reject last as `{text: ""}`; an item's hash is what
  its open page shows, else what master was shown when writing its last comment. A refusal names
  the item (`add-head:src/loss.py: changed since it was shown`), and the plugin says the file.
  `POST /v1/projects/{id}/comments` is never asked: the hub takes it as a Send of the whole
  project, which would carry the approvals of other worktrees (a test reads the plugin's sources
  for it, and the stand-in hub counts that none came).
- **The item's facts** are read from the list and the stream's `items.changed`: `worktree`, `by`
  (the type of the agent that put it in review, empty for a file no agent marked), `marked`,
  `last`, `gone` and the hash `gone`, `base` and `baseline`, `held`, `note` and `note_done`,
  `check` (`{by, at}`, `by` a type) and `unchecked`.
- **Comments and rejects not sent** are kept in the window's `workspaceState` under
  `hubReview.unsent`, by project and worktree, each with its file, kind (`comment`, `explain`,
  `approve`, `reject`), anchor, words, and the hash of the file as master was shown it.
- **Comments that were sent** are the hub's: an item's `comments`, in the list and on the stream,
  until the worktree's holder dealt with them. The threads and the rows are drawn from what is kept
  not sent alone, and a taken Send drops what went from it, so nothing sent is drawn and nothing is
  asked of the hub to clean it. An item's `comments` are read as a fact of the file only: a quick
  reject that stands last (`rejected` on the row, and no second reject of the file).
- **Closing after `s`.** The window records in its `workspaceState` (`hubReview.openedForReview`)
  that the link or the picker opened it for the review; a program running in a terminal is known
  from VS Code's shell integration, or from the shell's children in `/proc`.

## Commands

```
cd ~/.cortex/.dev/vscode
pnpm install
pnpm run check                 # types
pnpm run build                 # dist/extension.js
pnpm test                      # the unit tests, against the fake hub on a free port
pnpm run package               # hub-review-0.1.0.vsix
pnpm run test:host             # builds the extension and the host tests, then a real VS Code window on a scratch worktree: by hand only
pnpm run test:keys             # the real key test: builds the package, then presses its keys in a real VS Code on a display of its own: by hand only
pnpm fake-hub <repository> [port]   # a fake hub by hand (port 46611), project "demo" of that repository; type
                               # "take w1 cc", "mark w1:src/a.ts", "unmark …", "change …", "check cx w1:src/a.ts",
                               # "settle …", "read w1" or "worktrees"
```

**The hub in the tests** is `test/fake-hub.ts`, a stand-in written from the contract that keeps
everything in memory and listens on a free port of 127.0.0.1. Each test names its address in the
setting `hubReview.url`, so no test reaches the hub on port 46600 or reads the store in `.dev/var`.
It reads a project's worktrees from git (`git worktree list`) and compares a file never approved
with the file at the merge base, as the hub does; it is told a project (`addProject`) and a changed
file (`change`), which the hub finds by itself. The agents' side is played by its methods: `take`
(a holder), `mark`, `unmark` and `settle` (the holder's `review`), `check` (an agent of another
type), `read`. No test runs against the hub itself.

**The scratch project** (`test/repo.ts`) is laid out as the hub finds one: the project's
repository, its main checkout, at `<scratch>/ws/01-projects/demo`, and two worktrees outside it, at
`<scratch>/orca/workspaces/demo/w1` and `…/w2`. `w1` changes `src/a.ts` and adds `src/d.ts`.

**The VS Code side in the unit tests** runs against `test/vscode-stub.ts`, a stand-in of the
`vscode` module that keeps what the extension registers and reads pages as VS Code does (stat,
then readFile). It is no VS Code: layout, focus and the real comment widgets are the host test's
and the real key test's.

**The host test** (`test/host/run.ts`, `test/host/suite.ts`) makes a scratch repository, writes a
free port as `hubReview.url` into an empty profile, starts the fake hub on it inside VS Code and
opens the window on the worktree `w1`. It uses `/usr/share/code/code` or `VSCODE_BIN`. There is no
`xvfb-run` here: the window shows on master's display.

### The real key test

`pnpm run test:keys` (`test/host/cold.ts`) builds the package with `pnpm run package`, installs it
into an empty profile of the VS Code on this machine (`/usr/share/code/code`, or `VSCODE_BIN`), with
workspace trust on, and presses its keys for real on an X display of its own. Each case has a
profile, a scratch repository with the worktree `w1`, which the agent `cc` holds, and a fake hub of
its own on a free port, told every changed file of `w1`. The window reaches it through a loopback
proxy (`test/host/proxy.ts`) that keeps every request and can hold one back. A decision is counted
by the hub: what its list holds, how often it was asked, how often it woke the worktree's holder,
and how many things that holder has not read.

- **The display.** A key goes to the window under the pointer, so keys are pressed only on a display
  that is empty when the run starts. The run starts one: `Xvfb` when it is installed (off the
  screen), else `Xephyr`, which shows the display as one window on master's screen; a key pressed in
  it reaches no other window. This machine has Xephyr and no Xvfb: **the run opens a window on
  master's screen and takes about five minutes, so it is by hand, when master says so.** Leave the
  pointer and the keyboard out of that window while it runs. `sudo apt install xvfb` keeps it off
  the screen.
- **Its own check.** Without a display of its own the run stops before VS Code starts and says why:
  `Not run: no display of its own: install xvfb, or run where Xephyr can open a window (…)`. It
  stops the same way when the display it started does not come up or holds a window already. It
  never presses a key on master's display. `pnpm test` covers this (`test/keys-run.test.ts`).
- **Off master's desktop.** The VS Code under test has no input method and no session bus
  (master's fcitx never sees a key of the run), a home folder, a profile and an extensions folder of
  its own under the system's temporary folder, and the hub's address both as its setting and as
  `HUB_URL`. Nothing of master's VS Code, `~/.config` or the store in `.dev/var` is read or
  written. A run that ends, or is broken off with `Ctrl+C`, ends its VS Code and its display, and
  removes its folders.
- **The probe.** What cannot be seen from outside is asked of a second, test-only extension
  installed beside the package (`test/host/probe`, never shipped): which file is in front, what the
  view lists, what master was told, what a place holds that letters were typed into, where a long
  line wraps. It also puts the keyboard where a case needs it (a file's page as a click on its row
  does, a comment box, the view, a terminal) and says where the keyboard is at a key of its own
  (`Ctrl+Shift+F9`). It takes no decision: every approval, reject and Send of a run comes from a key.
- **The keys** are pressed by `test/host/keys.py` (ctypes on `libX11` and `libXtst`, on the
  Python of the workspace's uv or `HUB_REVIEW_PYTHON`): chords (`alt+a`), a key held
  (`a~2`, repeated by the display as a keyboard repeats it), presses a set time apart (`a*2@60`),
  gaps (`ms:250`).

| Case | Passes when |
|---|---|
| A cold start by the link, the folder not trusted and carrying settings that name another hub | The view lists the worktree's files; the other hub is never asked |
| `j`, `k`, `h`, `a`, `r`, and the same with `Alt` | `h` switches the diff and the file now; `j` and `k` move; `a` approves (the hub: `approved`, `held`); `r` rejects, not sent (the hub: still `needs_review`) |
| The letters, and before them the keys with `Alt`, typed in the command list, the review view, a comment box, the terminal, Find (five cases) | Nothing is decided or moved, and the letters are read back where they were typed. The terminal's case is in a trusted folder: VS Code gives an untrusted one no terminal |
| `a` held for 2 s over 16 waiting files | One approval; a press of its own after it approves the next |
| `a` twice, 60 ms apart | One approval |
| `a` twice, 200 ms apart, the review moving on | Two approvals, the third file in front |
| `a` three times, 400 ms apart, `nextAfterDecision` off | Three approvals asked of the hub, none taken for a held key |
| `a` held for 7 s while the hub answers after 2.5 s | One approval |
| `a`, then the command list 250 ms later and words typed into it, the hub answering after 0.7 s | One approval; the next file came at the key; the words are in the command list |
| A comment typed on a line and added with `Ctrl+Enter`, `r` on another file, `s` with files still waiting | One Send, carrying the comment and the reject; the worktree's holder is woken once, with 2 comments and 1 approval not read; the window stays and says why |
| `s` on the last waiting file, in a window the link opened | One Send; the window closes |
| `s` held for 1 s | One Send |
| A Markdown file opened | Its preview beside it, the keyboard in its page; `a` approves it |
| A long line in the review's diff | Wrapped by the package's default, and not once master's own setting says off |

| Variable | Does |
|---|---|
| `HUB_REVIEW_KEYS=<part of a case's name>` | Runs that case alone |
| `HUB_REVIEW_VSIX=<package>` | Installs a package already built, in place of `pnpm run package` |
| `HUB_REVIEW_SHOTS=<folder>` | Writes a picture of the display there when a case fails (`scrot`, else `xwd`) |
| `XVFB_BIN`, `XEPHYR_BIN` | Another Xvfb or Xephyr, or `none` to leave one out |
| `HUB_REVIEW_PYTHON` | The Python that presses the keys |
| `VSCODE_BIN` | The VS Code, as for the host test |

## Layout

| Path | Holds |
|---|---|
| `src/extension.ts` | The VS Code side put together: commands, keys, decisions in front, the link, what master is told |
| `src/hub/types.ts` | The hub's shapes: project, worktree and its holder, item and its facts, comment and its kind, anchor, round, Send's answer |
| `src/hub/client.ts` | The requests: projects, worktrees, items of a worktree, file (a deletion read as `gone`), base (with what it is), diff, approve (with a note), approve many, send; the hub's refusals as `HubError` |
| `src/hub/facts.ts` | What an item's facts say of its file: a note that waits, a deletion, master's last decision, what the file is compared with; whether a worktree's code is back with its agent |
| `src/hub/stream.ts` | The event stream: parser, reconnect with backoff, the 40 s silence watchdog |
| `src/hub/locate.ts` | Where the hub is |
| `src/review/place.ts` | Which project and worktree a window's folder lies in, or that it is a main checkout or neither; item names and the files on disk |
| `src/review/worktree.ts` | The worktree's line (holder, unread, settled), who a Send reaches, and the sentence of a folder that is no worktree |
| `src/review/model.ts` | The window's review: place, the worktree's entry, list, stream, shown hashes, comments and rejects not sent, approvals (with a note, of a folder), master's Send, what waits, order |
| `src/review/unsent.ts` | Master's comments, Explains, Approves on lines and rejects not sent yet, kept per worktree across a reload |
| `src/review/sent.ts` | The words of what waits to be sent and of what a Send carried |
| `src/review/names.ts` | The review named by its worktree: `add-head: code review`, `the code review of add-head` |
| `src/review/approve-folder.ts` | A folder's approval: which files, in which order, what is left out, the confirmation's words, the requests of 200 |
| `src/review/close.ts` | Whether the window closes after `s`, and why it stays |
| `src/review/page.ts` | The names of the pages |
| `src/review/anchor.ts` | Making an anchor from lines with the words around it, and finding its passage again |
| `src/review/files.ts` | The tree of files, the order of review, and what lies under each folder by mark |
| `src/review/signs.ts` | The six marks of a file and the three of a folder, the words of a row, and the legend |
| `src/review/text.ts` | What a page shows of bytes: text, too large, binary |
| `src/review/keypress.ts` | The key guard: two quick presses each act, a held key once; a refusal said once while a key is held; `s` sends only alone (0.4 s) |
| `src/review/elsewhere.ts` | Where master went after a key, and what counts as typing |
| `src/review/keys.ts` | The keys, the rule they are bound under, and what the status bar says of them |
| `src/review/front.ts` | The file in front, and whether a key brought it without the keyboard |
| `src/review/mode.ts` | How a code file is shown: the diff or the file now (h), and the default; the diff's title |
| `src/review/settle.ts` | Acting once a burst of events is over: the worktree's entry is read again after its items changed |
| `src/ui/link.ts` | The link that opens a worktree's review |
| `src/ui/uris.ts` | The pages as VS Code URIs |
| `src/ui/content.ts` | The read-only file system of the pages |
| `src/ui/tree.ts` | The view |
| `src/ui/threads.ts` | Master's comments not sent as comment threads (a deleted file's on what it held), each with Edit and Remove, a reject not sent with Remove; none of a comment that was sent; Explain and Approve on lines, and the boxes Alt+E and Alt+A open |
| `src/ui/marks.ts` | The marks of files and folders in VS Code's Explorer |
| `src/ui/status.ts` | The status bar's keys, or the offer to put the keyboard in a file brought without it |
| `src/ui/markdown-preview.ts` | VS Code's preview of a Markdown file beside its page |
| `src/ui/proxy.ts` | The language features of the file on disk, on its page |
| `test/fake-hub.ts`, `test/fake-hub-cli.ts` | The stand-in hub, written from the contract, and the command that runs it by hand |
| `test/fake-hub.test.ts` | The stand-in itself: worktrees and holders, Send, every changed file, checks |
| `test/repo.ts`, `test/items.ts` | A scratch project with the worktrees `w1` and `w2` outside its repository; an item for the tests that need none of a hub |
| `test/vscode-stub.ts` | A stand-in of the `vscode` module for the unit tests |
| `test/place.test.ts`, `test/worktree.test.ts` | Finding the worktree by the folder's path (a link, a folder inside, the main checkout, a foreign folder); the worktree's line |
| `test/client.test.ts`, `test/stream.test.ts`, `test/locate.test.ts` | The requests, the stream, where the hub is |
| `test/model.test.ts` | The window's review against the stand-in hub |
| `test/ui.test.ts` | The VS Code side against the stand-in hub |
| `test/changed.test.ts` | Every changed file, the six marks, folders, checks, the legend, the worktree's line, the settled notice, and the folders that show no review |
| `test/approve-folder.test.ts`, `test/close.test.ts`, `test/sent.test.ts` | A folder's approval, closing after `s`, the words of the Send |
| `test/signs.test.ts`, `test/files.test.ts`, `test/anchor.test.ts`, `test/link.test.ts`, `test/settle.test.ts` | The marks and the rows' words, the tree and the order, anchors, the link, acting after a burst |
| `test/keys.test.ts`, `test/keypress.test.ts`, `test/elsewhere.test.ts`, `test/markdown-preview.test.ts` | The keys and their rule, the key guard, where master went after a key, the Markdown preview |
| `test/host/run.ts`, `test/host/suite.ts` | The smoke test in a real VS Code window |
| `test/host/cold.ts` | The real key test: the run, one case's profile, repository, hub and window, and the cases |
| `test/host/letters.ts` | Its cases of the letters typed where master writes |
| `test/host/display.ts` | The display of the run's own (Xvfb, else Xephyr), what keeps VS Code off master's desktop, the windows of a display |
| `test/host/keys.py` | Presses keys on the display |
| `test/host/proxy.ts` | The loopback proxy before the hub: what the window asked, and a request held back |
| `test/host/probe/` | The test-only extension that looks from inside the window |
| `test/keys-run.test.ts` | The real key test's own check, its display and its proxy |

## Left out

Listing files from git, the whole tree of a worktree, PDFs and pictures (master's word: binary files
are no part of the code review), and everything under `openspec/`, which the page reviews: no
document, and no evidence, is an item of kind `code`. The hub holds what is in review; this plugin
shows it and takes master's decisions. It takes no worktree, makes no check and does no git: those
are the agents' and the coordinator's. Not built, on master's word: questions, the needs-you count
and answering in VS Code.
