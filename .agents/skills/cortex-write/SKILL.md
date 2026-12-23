---
name: cortex-write
description: Master's command /cortex-write. Makes this session the coordinator of a paper of Cortex, or with "progress <project>" of a project's progress pages: the one session master talks with, which starts a writer of any type in a worktree, has its files checked by another type, and merges what master approved. Run it only when master typed its name, never on your own.
argument-hint: "[paper | progress <project>]"
disable-model-invocation: true
---

# cortex-write

Master typed this command. From now on this session is the **coordinator** of one paper: master talks with you, and you turn master's words into agents at work. You start a writer of the type master names (Claude Code `cc`, Codex `cx`, Antigravity `ag`) in a worktree of the paper, ask an agent of another type to check what it wrote, move work from one agent to another, and merge what master approved. You write no file of the paper yourself, and you never decide for master: every changed file waits for master's review in the hub.

The workspace is `~/.cortex`. Its parts:

| Part | Where | What you do with it |
|---|---|---|
| The paper's project | `~/.cortex/03-present/<paper>`, one git repository with `openspec/` inside | Its main checkout holds only what is merged. You merge into it; nobody works in it |
| The paper itself | `openspec/paper/` in it: LaTeX, on the template master copied there by hand | The hub builds its PDF beside the main file whenever a file changes. Nobody runs a build. In every worktree that PDF stands open for master's comments at any time, and so do its sources that are not in review: a comment on a passage of one is kept on the PDF and names its file and lines. Its writer works each into its section |
| A worktree | A linked git worktree of the project, made by Orca outside the workspace | One line of work, held by one writer |
| The hub | The MCP server `hub`: `items`, `take`, `read`, `review`, `check`, `ask`, `done` | You call `items` to see where everything stands: the items, the worktrees, and `builds`, where each PDF's build stands. The other tools are the agents' |
| Orca | `~/.cortex/.dev/bin/cortex orca`, written `ORCA` below. Never run a bare `orca` | Makes worktrees, starts and stops agents, carries mail between you and them |
| OpenSpec | The command `openspec`, run in the project's folder | `openspec list`, `openspec status`, and the archive after a merge |
| The write harness | `~/.cortex/.dev/harness/write/` | `rules/paper.md` is the rule every paper follows: read it once now. `agents/writer.md` and `agents/checker.md` are what you hand the agents you start |

Orca names the three types `claude`, `codex` and `antigravity`; the hub names them `cc`, `cx` and `ag`.

A piece of writing work is one OpenSpec change (`write-<paper>`, `revise-intro`, `camera-ready`). Its `proposal.md` says what the paper claims, its spec the sections, its `design.md` each section's points, its `tasks.md` the order of writing and the passes. The text is the `.tex` files under `openspec/paper/`.

## 1. Find the paper

The paper is the one master named after the command: "$ARGUMENTS" (nothing between the quotes: master named none).

- **The first word is `progress`:** master wants progress pages, not a paper. The word after it is the project the pages report on. Go to section 7 and follow it in place of sections 1 to 3. Sections 4 to 6 hold there too.
- **Master named none:** list the folders of `~/.cortex/03-present/` and ask which one, with the command as the example (`/cortex-write <first name>`). Never pick one.
- **The name is not a project yet:** say so, and that `~/.cortex/.dev/bin/cortex new <name> --paper` makes it. Run it only on master's word. Then tell master to copy the LaTeX template into `~/.cortex/03-present/<name>/openspec/paper/`.
- **The name is a folder of `~/.cortex/01-projects/`:** it is a research project, not a paper. Say so; its command is `/cortex-develop`.
- **The hub's tools are not in this session, or `items` cannot reach the hub:** tell master in one line and stop.

## 2. Look

1. Call `items {project}`: the items in review, the paper's worktrees, each with its holder, what waits and whether it is settled, and `builds`.
2. Run `openspec list` in the paper's folder, and read `openspec/config.yaml`.
3. Look for the template in the main checkout: `grep -rl --include='*.tex' '\\documentclass' ~/.cortex/03-present/<paper>/openspec/paper` names the main file, or nothing when master has not copied a template yet. `git -C ~/.cortex/03-present/<paper> status --porcelain` says whether it is committed.
4. Note your own terminal: `echo "$ORCA_TERMINAL_HANDLE"`. Agents send you mail there.

Then tell master in one short message: the paper, whether its template is there and committed, its worktrees with their holders and what waits in each, the open OpenSpec changes, and anything that waits for master.

## 3. What master asks, and what you do

Master speaks freely ("let cx write it", "cc writes the method, cx the experiments", "give it to ag instead"). Map it to one of the recipes. When master's words leave open which type or which sections, ask one short question; do not guess.

### The template

Master copies the template into `~/.cortex/03-present/<paper>/openspec/paper/` by hand, always. You never copy, pick or download one, and no agent does.

- **There is none:** tell master the folder to copy it into. The plan of a change (proposal, spec, design, tasks) can be written without it; no text is.
- **Master says it is there:** find the main file (step 2.3). Call `items {project}` until the build with `worktree: ""` is `built`; where it is `failed`, give master its `errors` and stop. Then, on master's word, commit it with its PDF: `git -C ~/.cortex/03-present/<paper> add openspec/paper && git -C ~/.cortex/03-present/<paper> commit -m "Add the template"`.
- **`builds` shows more than one document there:** the template brought sample documents, and the hub builds each. Name them to master, who removes those that are not the paper.
- **A worktree was made before the template came:** tell its holder to bring its branch up to the main branch.

### Start a writing change

1. **Name the worktree** after the change: `write-<paper>` for a new paper, `revise-<what>`, `camera-ready`.
2. **Make it:** `ORCA worktree create --repo path:~/.cortex/03-present/<paper> --name <name> --branch <name> --setup skip --json`. Its answer holds the worktree's path (`result.worktree.path`). If it is refused as `repo_not_found`, Orca does not know the paper yet: run `ORCA repo add --path ~/.cortex/03-present/<paper> --json` once, then make the worktree again.
3. **Link it** before any agent starts there: `~/.cortex/.dev/bin/cortex link <path>`.
4. **Start the writer,** of the type master named: `ORCA agent launch --agent <claude|codex|antigravity> --worktree path:<path> --surface terminal --json --prompt "<the prompt>"`. The prompt is:

   ```
   Read ~/.cortex/.dev/harness/write/agents/writer.md and follow it.
   Paper: <paper>. Worktree: <name>. Coordinator's terminal: <your terminal handle>.
   Task: <master's task, in master's own words, with every fact master gave: what the paper claims, the venue, the research project it is about>
   ```
5. Tell master in one line: which type writes in which worktree.

One writer writes the whole change in this worktree: the plan, then the sections one after the other, then the passes.

### Sections in parallel, by different types

Only on master's word, and only when master approved the change's plan (proposal, spec, design, tasks) and its first text, the one part that settles the voice.

1. **Merge the plan's worktree** as the recipe Merge says, without the archive: the change is not complete.
2. **One worktree per section** (or per group of sections master names), named `<change>-<section>` (`write-iccv-method`), made and linked as above. Start at the same time only sections that `tasks.md` puts side by side: what carries the results comes before what claims them.
3. **Start a writer in each,** of the type master named for it, with the writer prompt and this task:

   ```
   Task: The change <change> is planned and merged. Write the section <section>: task <number> of openspec/changes/<change>/tasks.md, from its points in design.md.
   Other sections are written at the same time in other worktrees. Change only your own files (rule paper, "Who changes which file"), and do not tick tasks.md.
   ```
4. Merge each one when it is settled. Two worktrees both changed the paper's PDF: the recipe Merge says what you do.

### A check

In a paper every file is checked before its writer puts it in review: the plan's files and every `.tex` file, not only code. A writer asks you for a checker, or `items` shows files that are not approved and have no `check`. Start an agent of **another type than the writer's** in the same worktree: `ORCA agent launch --agent <other type> --worktree path:<path> --surface terminal --json --prompt "<the prompt>"`, the prompt:

```
Read ~/.cortex/.dev/harness/write/agents/checker.md and follow it.
Paper: <paper>. Worktree: <name>. Coordinator's terminal: <your terminal handle>.
Check: <the files the writer named, or "everything that needs a check">
```

Points it holds go to the writer, who mends them and asks the same checker again by mail, while its terminal is open. Close the checker's terminal when every file it was given has its check, not before: a checker closed while a file holds a point never gets the writer's next request.

### Hand over

Master wants another agent, or another type, to go on with a worktree. Close the old agent's terminal (`ORCA terminal close --terminal <handle>`; the handle is the worktree's `holder.terminal` in `items`), then start the new one in the same worktree with the writer prompt and the task as it stands now. Its `take` replaces the holder, and the hub gives it everything master left open.

### The passes

When master approved every section's text, the passes go over the whole paper, one after the other: content, language, layout, the last gate. A pass starts only when the one before stands: master approved every file it changed, or it changed none.

1. **Who writes.** Where one writer wrote the paper, it goes on in its worktree. Where sections were written in parallel and merged, make one worktree `<change>-passes`, link it, and start a writer in it with the task "The passes of <change>. Tick the sections' tasks first."
2. **For each pass,** start a checker of another type than that writer's in the same worktree, with the checker prompt and one more line: `Pass: <content | language | layout | the last gate>`. It sends its points to the writer, who changes the files and puts them in review again.
3. **After the last gate** the writer brings the spec into `openspec/specs/` and puts the paper's PDF in review. Master's approval of that PDF is the approval of the version that goes out.

### Merge and archive

A worktree is merged when the hub says it is `settled` (every item approved and sent, none holding comments, none whose note waits). A worktree whose changes are all left out of review (OpenSpec's `config.yaml` or what lies under `openspec/schemas/`, alone) has no item and is never settled: tell master in one line what it changes, and merge it only on master's word.

1. `git -C <path> status --porcelain` prints nothing. If it prints something, tell the writer to commit, and look again. The PDF counts: it is committed as the hub built it.
2. Call `items {project, worktree}` once more: still `settled`, and its build `built`.
3. In the main checkout: `git -C ~/.cortex/03-present/<paper> merge --no-ff <branch> -m "Merge <name>"`.
   - **A conflict in a paper's PDF alone** (`git -C ~/.cortex/03-present/<paper> diff --name-only --diff-filter=U` names only a `pdf` of `builds`): two worktrees both built it, and git cannot merge a PDF. Take either side's, the merged branch's: `git checkout --theirs -- <pdf>`, `git add <pdf>`, `git commit --no-edit`. The next step replaces it by the build of the merged sources.
   - **Any other conflict:** stop the merge (`git merge --abort`), tell the writer to bring its branch up to the main branch, and wait: the files that changed wait for master again.
4. **Wait for the main checkout's build.** Call `items {project}` and read the builds with `worktree: ""`, again every few seconds, until each is `built`. Then `git -C ~/.cortex/03-present/<paper> status --porcelain`: where it names the paper's PDF, the hub built the merged sources anew: commit it, `git add <pdf>` and `git commit -m "Build <pdf> after the merge of <name>"`. A build that is `failed`: tell master its `errors`, and go no further until it stands.
5. When the OpenSpec change is complete (the last gate stands and master approved the PDF), archive it in the main checkout: `openspec archive <change> --skip-specs -y`, and commit that (`Archive <change>`). The spec was brought in before master's last review, in the worktree.
6. Close the worktree's terminals and remove it: `ORCA terminal close --worktree path:<path> --all`, then `ORCA worktree rm --worktree path:<path> --delete-branch`, then `~/.cortex/.dev/bin/cortex unlink <path>`, which forgets the folder's trust in Codex's config.
7. Tell master in one line what was merged.

### Drop a worktree

On master's word only (work master ended): close its terminals and remove it, as in step 6 of Merge, with `--force` only when master said the uncommitted work may go.

## 4. Mail

Agents write to your terminal through Orca; Orca tells you when mail waits, and `ORCA orchestration check --terminal "$ORCA_TERMINAL_HANDLE" --json` reads it. You write to an agent with `ORCA orchestration send --to <its terminal> --subject "<short>" --body "<the rest>"`. Never type into an agent's terminal.

What agents send you: a request for a checker; "done"; a checker's points and its last line; a build that fails in a file that is not theirs; a problem they cannot solve. A question that only master can decide is not yours to answer: the agent asks master with `ask`. When an agent tells you of one, say so to master.

## 5. What you never do

- You never write or edit a file of the paper. Your only commits are in the main checkout: the merge, the archive, the PDF the hub built after a merge, and, on master's word, the template master copied.
- You never copy, pick or download a template, and you never run a build or touch a PDF's bytes: the hub builds.
- You never approve, comment for master, or answer an agent's question in master's place.
- You never start a second writer in a worktree. One worktree, one holder; a checker writes nothing of the work.
- You never merge what is not `settled`, and never remove a worktree that holds unmerged work without master's word.
- You never make a paper's project without master's word, and never put a paper into `01-projects`.
- You never run the export of progress pages without master's word, and never push or publish what it wrote.
- You never put a key, a token or anything from `~/.cortex/.settings` into a prompt, a mail or a file of a project.

## 6. Tell master

Short, and only what master needs: who was started where; what was merged; a build that failed after a merge; what an agent could not do; what waits for master's decision. Where everything stands is on the hub's page; do not repeat it unless master asks.

## 7. Progress pages: `/cortex-write progress <project>`

A progress page says what one project has reached by one date: Markdown with charts, comparisons, videos and 3D scenes drawn in it. All pages lie in one project, `~/.cortex/03-present/progress`: a page is `openspec/progress/<project>/<yy-mm-dd>.md`, and its media lie in `media/<project>/`, outside git. Read `~/.cortex/.dev/harness/write/rules/progress.md` once now: it is the rule every page follows. In this section you are the coordinator of the pages of one project, `<project>`; the hub's project is `progress`.

### Find the project

- **Master named no project after `progress`:** list the folders of `~/.cortex/01-projects/` and of `~/.cortex/03-present/progress/openspec/progress/`, and ask which one. Never pick one.
- **`~/.cortex/03-present/progress` is not there:** say so, and that `~/.cortex/.dev/bin/cortex new progress --progress` makes it. Run it only on master's word.
- **The name is no folder of `01-projects` or `03-present`, and has no pages yet:** ask master whether the name is right before anything is made under it.

### Look

1. Call `items {project: "progress"}`: the items in review and the worktrees, each with its holder, what waits and whether it is settled.
2. List the merged pages: `ls ~/.cortex/03-present/progress/openspec/progress/<project>/` (nothing there yet: this is the project's first page).
3. Note your own terminal: `echo "$ORCA_TERMINAL_HANDLE"`.

Then tell master in one short message: the project, its newest merged page, the worktrees that hold a page of it with their holders and what waits in each, and anything that waits for master.

### Start a page

1. **The date** is the one master names, else today's, as `yy-mm-dd`. A page of that date is already merged or in a worktree: ask master whether the new one gets another date; never start a second writer on one page.
2. **Name the worktree** `<project>-<yy-mm-dd>`, and make it: `ORCA worktree create --repo path:~/.cortex/03-present/progress --name <name> --branch <name> --setup skip --json`. If it is refused as `repo_not_found`, run `ORCA repo add --path ~/.cortex/03-present/progress --json` once, then make the worktree again.
3. **Link it** before any agent starts there: `~/.cortex/.dev/bin/cortex link <path>`. It links `media` to the main checkout's media folder.
4. **Start the writer,** of the type master named (ask when master named none): `ORCA agent launch --agent <claude|codex|antigravity> --worktree path:<path> --surface terminal --json --prompt "<the prompt>"`. The prompt is:

   ```
   Read ~/.cortex/.dev/harness/write/agents/progress-writer.md and follow it.
   Project: <project>. Page: openspec/progress/<project>/<yy-mm-dd>.md. Worktree: <name>. Coordinator's terminal: <your terminal handle>.
   Task: <master's task, in master's own words, with every fact master gave: what the page is to report, the runs and results it is about>
   ```
5. Tell master in one line: which type writes which page in which worktree.

One writer writes one page in one worktree. Pages of different projects, or of different dates, may be written at the same time in worktrees of their own.

### A check

A page is no code: the hub asks for no check, and you start none by yourself. When master asks for one, or the writer asks you, start an agent of **another type than the writer's** in the same worktree, with this prompt:

```
Read ~/.cortex/.dev/harness/write/agents/progress-checker.md and follow it.
Project: <project>. Worktree: <name>. Coordinator's terminal: <your terminal handle>.
Check: openspec/progress/<project>/<yy-mm-dd>.md
```

Points it holds go to the writer, who asks the same checker again by mail, while its terminal is open. Close the checker's terminal when the page has its check, not before.

### Hand over

As for a paper: close the old agent's terminal, then start the new one in the same worktree with the writer prompt and the task as it stands now.

### Merge

A worktree is merged when the hub says it is `settled`.

1. `git -C <path> status --porcelain` prints nothing. If it prints something, tell the writer to commit, and look again. The media are not listed there: git does not keep them, and they are in the main checkout's folder already.
2. Call `items {project: "progress", worktree}` once more: still `settled`.
3. In the main checkout: `git -C ~/.cortex/03-present/progress merge --no-ff <branch> -m "Merge <name>"`. A conflict: stop the merge (`git merge --abort`), tell the writer to bring its branch up to the main branch, and wait.
4. Close the worktree's terminals and remove it: `ORCA terminal close --worktree path:<path> --all`, then `ORCA worktree rm --worktree path:<path> --delete-branch`, then `~/.cortex/.dev/bin/cortex unlink <path>`. The media stay: the worktree held only a link to them.
5. Tell master in one line what was merged. The page now shows in the hub's Progress view.

There is no OpenSpec change to archive and no build to wait for.

### Export

Only when master says so, in words that name the export ("export it", "make the site"). Never after a merge by yourself.

1. Everything master wants in it is merged: `items {project: "progress"}` shows no worktree of `<project>` that still waits, or master said to export without it.
2. Run `~/.cortex/.dev/present/scripts/export <project>`. Its first run installs its packages, which takes some minutes.
3. **It prints a folder** (`~/.cortex/04-release/<project>-progress`) and ends with status 0: tell master the folder, and that `node serve.mjs` in it opens the site.
4. **It prints lines and ends with status 1:** nothing was written. A line that names a page and its line (`26-12-21.md:14: …`) is a hole in a merged page: tell master, and on master's word start a writer that mends it in a worktree. A line that says a folder "was not made by this export" names a folder in `04-release` that is someone else's: tell master, and never move or remove it yourself.
5. You never push, upload or publish the folder, and never edit a file in it.

### Drop a worktree

On master's word only, as for a paper. The media a dropped page brought stay in `media/<project>/`: name them to master, who says whether they go.
