// A worktree's own page (`#/p/<id>/w/<worktree>`): one line of work. Its head says who holds it (the
// agent's type and since when, or that nobody does), its branch and commit, its OpenSpec changes,
// what waits, what master sent that its holder has not read and since when, and whether it is
// settled. First, when it holds a paper, "Paper" (ui/paper.tsx), as on the project's page. "Needs you": its questions answered in place, its "things done" with I know, its items to
// review with Approve and Reject; then what was not picked up, its items commented and approved, its
// evidence commented on, and its own docs: its `openspec` folder as a tree, the files in review with
// their marks, evidence listed to read, and its code review in VS Code. It is the hub's
// `GET …/worktrees/{name}`, read again on every event of its project.
import { projectRows, vscodeLink } from '../inbox.ts';
import { shortPath } from '../paths.ts';
import { problemsOf } from '../problems.ts';
import type { State, Store } from '../store.ts';
import { ago, plural } from '../text.ts';
import { worktreeWaits } from '../tree.ts';
import { countWords, holderWords, shortHead, unreadWords } from '../worktrees.ts';
import { Icon } from './icons.tsx';
import { RowView } from './inbox.tsx';
import { NoticeCard } from './notice.tsx';
import { PaperSection } from './paper.tsx';
import { Empty, href, Name, VsCodeIcon, Words } from './parts.tsx';
import { ProblemChip } from './problems.tsx';
import { QuestionCard } from './question.tsx';
import { SpecTree } from './tree.tsx';

export function WorktreeView({ project, worktree, s, store }: { project: string; worktree: string; s: State; store: Store }) {
  const p = s.projects.find((x) => x.id === project);
  const page = s.worktreePage && s.worktreePage.project === project && s.worktreePage.worktree.name === worktree ? s.worktreePage : null;
  const head = <div class="titlerow"><div class="crumb"><Icon n="branch" /><a class="crumb-link" href={href({ view: 'project', project })}><Name text={project} /></a><span>/</span><b><Name text={worktree} /></b><ProblemChip project={project} list={problemsOf(s.inbox, project, worktree)} worktree={worktree} /></div></div>;
  if (s.projectsListed && !p) return <section class="view"><Empty icon="folder" title="No such project" text={`The hub knows no project ${project}.`}>
    <a class="btn btn-secondary btn-sm" href={href({ view: 'projects' })}>All projects</a></Empty></section>;
  if (!page) {
    const missing = s.worktreeAbsent === `${project}/${worktree}`;
    return <section class="view wt-view" aria-label={`Worktree ${worktree}`} data-worktree={worktree}>{head}
      {missing ? <Empty icon="branch" title="No such worktree" text={`${project} has no worktree ${worktree}: it is gone, or was never there. A worktree that is gone takes its items, its questions and its notices with it.`}>
        <a class="btn btn-secondary btn-sm" href={href({ view: 'project', project })}>{project}</a></Empty>
        : <div class="scroll"><div class="list"><p class="empty-note">Reading the worktree…</p></div></div>}
    </section>;
  }
  const w = page.worktree, code = worktreeWaits(page.items, [worktree]), rows = projectRows(page.items, code);
  const asked = page.questions.filter((q) => !q.answer), answered = page.questions.filter((q) => q.answer);
  const done = page.notices.filter((n) => n.kind === 'done'), late = page.notices.filter((n) => n.kind === 'not_picked_up');
  const needs = asked.length + done.length + rows.needs_review.length, unread = unreadWords(w);
  const sections = [['commented', 'Commented (waits for the agent)'], ['approved', 'Approved'], ['evidence', 'Evidence']] as const;
  return <section class="view wt-view" aria-label={`Worktree ${worktree}`} data-worktree={worktree} data-holder={w.holder?.client ?? ''} data-settled={w.settled ? '' : undefined}>
    {head}
    <div class="scroll"><div class="list">
      <div class="wt-head">
        <h1 class="wt-title mono">{w.name}</h1>
        <div class="wt-facts">
          {w.holder ? <span class="pill wt-holder-pill" data-holder={w.holder.client} title={`The agent that holds it: its type, and since when${w.holder.terminal ? `. Terminal ${w.holder.terminal}` : ''}`}>Held by {holderWords(w)}</span>
            : <span class="pill wt-holder-pill" data-holder="none" title="No agent holds this worktree: what you send waits for the one that takes it"><Icon n="alert" />Nobody holds it</span>}
          {w.settled && <span class="pill wt-settled" title="It has items, every one approved and sent, none holding comments and none whose note waits">settled</span>}
          <span class="cap muted wt-counts">{countWords(w)}{w.held ? ` · ${plural(w.held, 'approval')} not sent` : ''}</span>
        </div>
        {unread && <p class="line line-stale wt-unread-line" role="status" data-unread={w.unread}><Icon n="alert" />{unread}</p>}
        <div class="wt-places cap muted mono">
          <div title={`${w.branch} at ${w.head}`}><span class="pv-k">branch</span> {w.branch || 'none'}{w.head ? ` · ${shortHead(w.head)}` : ''}</div>
          <div class="path" title={w.path}><span class="pv-k">folder</span> {shortPath(w.path)}</div>
          <div><span class="pv-k">changes</span> {(w.openspec ?? []).length ? w.openspec.join(', ') : 'none in review'}</div>
        </div>
        <a class="btn btn-secondary btn-sm wt-vscode" href={vscodeLink(w.path)} title={`Open VS Code on ${shortPath(w.path)}: the review of its code`}><VsCodeIcon />Code in VS Code</a>
      </div>
      <PaperSection project={project} worktree={worktree} items={page.items} s={s} store={store} />
      <section class="group wt-needs" data-group="needs" aria-label="Needs you">
        <h2 class="eyebrow list-head">Needs you · {needs}</h2>
        {needs === 0 ? <p class="empty-note">Nothing of {worktree} waits for you.</p> : <>
          {asked.map((q) => <div class="wt-question" key={q.id} data-id={q.id}><QuestionCard q={q} s={s} store={store} /></div>)}
          {done.length > 0 && <div class="rows">{done.map((n) => <NoticeCard key={n.id} n={n} at={n.at} s={s} store={store} />)}</div>}
          {rows.needs_review.length > 0 && <div class="rows">{rows.needs_review.map((r) => <RowView key={r.key} r={r} s={s} store={store} wide={false} own />)}</div>}
        </>}
      </section>
      {(late.length > 0 || answered.length > 0) && <section class="group wt-sent" data-group="sent" aria-label="Sent, not read yet">
        <h2 class="eyebrow list-head">Sent, not read yet · {late.length + answered.length}</h2>
        <div class="rows">
          {late.map((n) => <div class="row wt-late" key={n.id} data-type="notice" data-kind="not_picked_up" data-id={n.id}>
            <span class="kind-icon"><Icon n="alert" /></span>
            <span class="row-main"><span class="nm">What you sent was not picked up</span>
              <span class="sub"><Words text={n.text} />{n.at ? ` · ${ago(n.at)}` : ''}</span></span><span />
          </div>)}
          {answered.map((q) => <div class="row wt-answered" key={q.id} data-type="answer" data-id={q.id}>
            <span class="kind-icon" data-kind="question"><Icon n="choose" /></span>
            <span class="row-main"><span class="nm"><Words text={q.question} /></span>
              <span class="sub">You answered {[q.answer?.labels?.join(', '), q.answer?.text].filter(Boolean).join(' · ')}{q.answered_at ? ` · ${ago(q.answered_at)}` : ''} · its holder has not read it yet</span></span><span />
          </div>)}
        </div>
      </section>}
      {sections.map(([state, title]) => (state === 'evidence' && !rows.evidence.length ? null : <section class="group" data-group={state} key={state}>
        <h2 class="eyebrow list-head">{title} · {rows[state].length}</h2>
        {rows[state].length
          ? <div class="rows">{rows[state].map((r) => <RowView key={r.key} r={r} s={s} store={store} wide={false} own />)}</div>
          : <p class="empty-note">Nothing here.</p>}
      </section>))}
      <section class="group wt-tree" data-group="docs" aria-label="Its docs">
        <h2 class="eyebrow list-head">Its docs</h2>
        <p class="cap muted">The worktree's own openspec folder as it is now. A file in review opens its review; any other file, and evidence, opens read only.</p>
        <div class="pv-tree-box"><SpecTree project={project} worktree={worktree} s={s} store={store} /></div>
      </section>
    </div></div>
  </section>;
}
