// The projects: the list with each one's folders and what waits there, higher priority first as the
// hub lists them (a project whose folder is gone says so and can be forgotten: the hub then drops
// what it kept of it; the page makes no project, the workspace's own command does); and one
// project's own view: `problem N` after its name in the head while questions of it wait for master's
// answer (ui/problems.tsx); first, when it holds a paper, "Paper": the PDF of each worktree's LaTeX
// document, open for master's comments at any time (src/paper.ts); its worktrees (the races first: worktrees that share an OpenSpec change,
// side by side under that change's name, each with the change's files and their marks, so master
// can compare them; then the others), its questions, its items by state and its merged docs in the
// main column; its folders and master's priority of it in a column on the right, 300 px and sticky;
// under 1,100 px one column, that box on top.
import { shortPath } from '../paths.ts';
import { useState } from 'preact/hooks';
import { allRows, inboxRows, projectRows, vscodeLink, waitingByProject } from '../inbox.ts';
import { problemsOf } from '../problems.ts';
import { PaperSection } from './paper.tsx';
import type { State, Store } from '../store.ts';
import { plural } from '../text.ts';
import { markOf } from '../tree.ts';
import type { Item, Project, Worktree } from '../types.ts';
import { changeFiles, countWords, holderWords, racesOf, shortHead, unreadWords, type Race } from '../worktrees.ts';
import { Icon } from './icons.tsx';
import { RowView } from './inbox.tsx';
import { Confirm, Empty, href, Name, VsCodeIcon } from './parts.tsx';
import { Priority } from './priority.tsx';
import { ProblemChip, ProjectProblems } from './problems.tsx';
import { SpecTree } from './tree.tsx';

export function ProjectsView({ s, store }: { s: State; store: Store }) {
  const waiting = waitingByProject(allRows(s.inbox, s.notices));
  return <section class="view" aria-label="Projects">
    <div class="titlerow"><div class="crumb"><Icon n="folder" /><b>Projects</b></div></div>
    <div class="scroll"><div class="list">
      <h2 class="eyebrow list-head">{s.projects.length ? plural(s.projects.length, 'project') : 'No project yet'}</h2>
      {s.projectsListed && !s.projects.length && <p class="empty-note">The hub finds the projects of the workspace by itself: a folder of 01-projects or 03-present that is a git repository with an openspec folder.</p>}
      {s.projects.length > 0 && <div class="rows">
        {s.projects.map((p) => <ProjectRow key={p.id} p={p} n={waiting[p.id] ?? 0} s={s} store={store} />)}
      </div>}
    </div></div>
  </section>;
}

/** One project of the list. A project whose folder is gone (`there: false`) says so and offers Forget, which asks
 *  first. */
function ProjectRow({ p, n, s, store }: { p: Project; n: number; s: State; store: Store }) {
  const [asking, setAsking] = useState(false), key = `forget:${p.id}`, busy = !!s.busy[key], refused = s.refused[key];
  const gone = p.there === false;
  return <div class="row-p" data-project={p.id} data-gone={gone ? '' : undefined}>
    <div class="row">
      <span class="kind-icon"><Icon n="folder" /></span>
      <div class="row-main">
        <a class="row-open nm" href={href({ view: 'project', project: p.id })}><Name text={p.id} /></a>
        <span class="sub mono path" title={p.repo}>repo {shortPath(p.repo)}</span>
        <span class="sub">{gone ? 'Its folder is gone: nothing of it is watched' : `priority ${p.priority ?? 0}`}{n ? ` · ${n} waiting` : ''}{p.held ? ` · ${plural(p.held, 'approval')} not sent` : ''}</span>
      </div>
      {gone && <div class="row-acts">
        <button type="button" class="btn btn-ghost btn-sm" data-act="forget" disabled={busy || asking} onClick={() => setAsking(true)}><Icon n="trash" />Forget</button>
      </div>}
    </div>
    {asking && <Confirm danger busy={busy}
      text={`Forget ${p.id}? What the hub kept of it is removed: its items in review, their comments, its questions, checks and notices. Its folder and its git history are not touched.`}
      yes={`Forget ${p.id}`} no="Keep"
      onYes={() => void store.forgetProject(p.id).then((ok) => { if (ok) setAsking(false); })} onNo={() => setAsking(false)} />}
    {refused && <div class="refused" role="alert">{refused}</div>}
  </div>;
}

export function ProjectView({ project, s, store }: { project: string; s: State; store: Store }) {
  const p = s.projects.find((x) => x.id === project), items = s.items[project], list = href({ view: 'projects' });
  if (s.projectsListed && !p) return <section class="view"><Empty icon="folder" title="No such project" text={`The hub knows no project ${project}.`}>
    <a class="btn btn-secondary btn-sm" href={list}>All projects</a></Empty></section>;
  const questions = inboxRows(s.inbox.filter((e) => e.type === 'question' && e.question.project === project));
  const groups = items ? projectRows(items) : null;
  const sections = [['needs_review', 'Needs review'], ['commented', 'Commented (waits for the agent)'], ['approved', 'Approved']] as const;
  return <section class="view" aria-label={`Project ${project}`}>
    <div class="titlerow"><div class="crumb"><a class="crumb-link" href={list}>Projects</a><span>/</span><b><Name text={project} /></b><ProjectProblems project={project} s={s} /></div></div>
    <div class="scroll"><div class="list pv-cols">
      {p && <aside class="pv-side" aria-label="About the project">
        <div class="pv-paths cap muted mono">
          <div class="path" title={p.repo}><span class="pv-k">repo</span> {shortPath(p.repo)}</div>
          <div class="path" title={p.docs}><span class="pv-k">docs</span> {shortPath(p.docs)}</div>
        </div>
        {p.there === false && <p class="cap warn-text pv-gone" role="status">Its folder is gone: nothing of it is watched. Forget it from Projects.</p>}
        <Priority project={project} s={s} store={store} />
      </aside>}
      <div class="pv-main">
      {p && s.items[project] && <PaperSection project={project} items={s.items[project]!} s={s} store={store} />}
      {p && <WorktreesSection project={project} s={s} />}
      {questions.length > 0 && <section class="group" data-group="questions">
        <h2 class="eyebrow list-head">Questions · {questions.length}</h2>
        <div class="rows">{questions.map((r) => <RowView key={r.key} r={r} s={s} store={store} wide={false} />)}</div>
      </section>}
      {groups && sections.map(([state, title]) => <section class="group" data-group={state} key={state}>
        <h2 class="eyebrow list-head">{title} · {groups[state].length}</h2>
        {groups[state].length
          ? <div class="rows">{groups[state].map((r) => <RowView key={r.key} r={r} s={s} store={store} wide={false} />)}</div>
          : <p class="empty-note">Nothing here.</p>}
      </section>)}
      {p && <section class="group pv-tree" aria-label="Merged docs">
        <h2 class="eyebrow list-head">Merged docs</h2>
        <p class="cap muted">What is merged: the main checkout's openspec folder, read only. A worktree's own docs are on its page.</p>
        <div class="pv-tree-box"><SpecTree project={project} worktree="" s={s} store={store} /></div>
      </section>}
      </div>
    </div></div>
  </section>;
}

/** A project's worktrees on its page: the races first, each under the OpenSpec change its worktrees share, the
 *  worktrees side by side; then the worktrees that race with none. Nothing until the hub answered them. */
function WorktreesSection({ project, s }: { project: string; s: State }) {
  const list = s.worktrees[project];
  if (!list) return null;
  const { races, single } = racesOf(list), items = s.items[project] ?? [];
  return <section class="group worktrees" data-group="worktrees" aria-label="Worktrees">
    <h2 class="eyebrow list-head">Worktrees · {list.length}</h2>
    {!list.length && <p class="empty-note">No worktree yet. A line of work shows here once it has a worktree of {project}'s repository.</p>}
    {races.map((race) => <RaceGroup key={race.changes.join(' ')} project={project} race={race} items={items} s={s} />)}
    {single.length > 0 && <div class="wt-cards wt-single">{single.map((w) => <WorktreeCard key={w.name} project={project} w={w} items={items} changes={w.openspec ?? []} s={s} />)}</div>}
  </section>;
}

/** A race: the change its worktrees share as the heading, and the worktrees side by side, each with the same lines in
 *  the same order and the files of the change with their marks, so one reads across them. */
function RaceGroup({ project, race, items, s }: { project: string; race: Race; items: readonly Item[]; s: State }) {
  const name = race.changes.join(', ');
  return <section class="race" data-race={race.changes.join(' ')} aria-label={`Race for ${name}`}>
    <h3 class="race-head"><span class="pill race-pill">race</span><span class="race-name mono">{name}</span>
      <span class="cap muted">{race.worktrees.length} worktrees hold this change: compare them and say which one stays</span></h3>
    <div class="wt-cards race-cards" style={`--race:${race.worktrees.length}`}>
      {race.worktrees.map((w) => <WorktreeCard key={w.name} project={project} w={w} items={items} changes={race.changes} s={s} />)}
    </div>
  </section>;
}

/** One worktree as a card: its name (a link to its page), its holder, its OpenSpec changes, what waits, what its holder
 *  has not read, whether it is settled, the files of `changes` in review with their marks, and its code review in VS
 *  Code. */
function WorktreeCard({ project, w, items, changes, s }: { project: string; w: Worktree; items: readonly Item[]; changes: readonly string[]; s: State }) {
  const unread = unreadWords(w), asked = problemsOf(s.inbox, project, w.name);
  return <article class="wt-card" data-worktree={w.name} data-holder={w.holder?.client ?? ''} data-unread={w.unread || undefined} data-settled={w.settled ? '' : undefined}>
    <header class="wt-card-head">
      <span class="kind-icon"><Icon n="branch" /></span>
      <a class="row-open nm mono" href={href({ view: 'worktree', project, worktree: w.name })}><Name text={w.name} /></a>
      {asked.length > 0 && <ProblemChip project={project} list={asked} worktree={w.name} />}
      {w.settled && <span class="pill wt-settled" title="It has items, every one approved and sent, none holding comments and none whose note waits">settled</span>}
    </header>
    <p class="wt-line wt-holder-line" data-holder={w.holder ? w.holder.client : 'none'}>{w.holder ? <><span class="wt-holder cap" data-client={w.holder.client}>{w.holder.client}</span> {holderWords(w)}</>
      : <><Icon n="alert" /> Nobody holds it</>}</p>
    <p class="wt-line wt-counts">{countWords(w)}{w.held ? ` · ${plural(w.held, 'approval')} not sent` : ''}</p>
    {unread && <p class="wt-line wt-unread-line" role="status"><span class="wt-unread" />{unread}</p>}
    <p class="wt-line cap muted mono wt-git" title={`${w.branch} at ${w.head}`}>{w.branch || 'no branch'}{w.head ? ` · ${shortHead(w.head)}` : ''}</p>
    {changes.map((change) => {
      const files = changeFiles(items, w.name, change);
      return <div class="wt-change" key={change} data-change={change}>
        <span class="cap muted mono"><Name text={`changes/${change}/`} /></span>
        {files.length ? <ul class="wt-files">{files.map(({ item, path }) => {
          const k = markOf(item);
          return <li key={item.item}><a href={href({ view: 'item', project, item: item.item })} data-mark={item.state === 'evidence' ? 'evidence' : k.mark} title={`${path}: ${item.state === 'evidence' ? 'evidence' : k.words}`}>
            <span class={`dot dot-${item.state === 'evidence' ? 'evidence' : k.mark}`} /><span><Name text={path} /></span></a></li>;
        })}</ul> : <span class="cap muted"> nothing of it in review</span>}
      </div>;
    })}
    <a class="wt-vscode btn btn-ghost btn-sm" href={vscodeLink(w.path)} title={`Open VS Code on ${shortPath(w.path)}: the review of its code`}><VsCodeIcon />Code in VS Code</a>
  </article>;
}
