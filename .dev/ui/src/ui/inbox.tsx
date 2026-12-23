// The inbox: what needs master across the projects, in sections, each in the hub's order (master's
// priority of the project, higher first, then oldest first): Questions (each unfolds into the
// question, answered in place, and goes at once), To review (an item: open it, or approve or reject
// it from here; a worktree's code files: one row, a link that opens VS Code on the worktree), Things
// done (a notice with its one button, I know).
//
// Approve from a row is final at once and held by the hub until master's Send: the row leaves.
// Reject from a row is an unsent comment with no words, kept in this browser until the Send: the row
// stays, saying "Rejected · waits for Send", with Remove.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { howMany } from '../answer.ts';
import { clientName, decidable, sectionsOf, vscodeLink, type CodeRow, type ItemRow, type QuestionRow, type Row } from '../inbox.ts';
import { shortName } from '../names.ts';
import { entryOf } from '../send.ts';
import { signInWords } from '../signin.ts';
import { byShort, factsOf } from '../facts.ts';
import { ReadInbox, readRowCount } from '../read/entries.tsx';
import type { State, Store } from '../store.ts';
import { ago, firstWords, plural } from '../text.ts';
import { Icon } from './icons.tsx';
import { NoticeCard } from './notice.tsx';
import { Empty, href, KindIcon, kindName, Name, VsCodeIcon, Words } from './parts.tsx';
import { QuestionCard } from './question.tsx';

/** One section of the inbox: its title with how many rows it holds, a note of what its rows are, and the rows. */
function Sec({ id, title, n, note, children }: { id: string; title: string; n: number; note?: string; children: ComponentChildren }) {
  return <section class="group inbox-sec" data-sec={id} aria-label={title}>
    <div class="sec-head"><h2 class="eyebrow list-head">{title} · {n}</h2>{note && <span class="cap muted sec-note">{note}</span>}</div>
    <div class="rows">{children}</div>
  </section>;
}

export function InboxView({ s, store }: { s: State; store: Store }) {
  const sec = sectionsOf(s.inbox, s.notices);
  const total = sec.questions.length + sec.review.length + sec.done.length + readRowCount(s);
  const projects = new Set([...sec.questions.map((r) => r.question.project), ...sec.review.map((r) => (r.type === 'item' ? r.item.project : r.project)), ...sec.done.map((r) => r.notice.project)]);
  return <section class="view" aria-label="Inbox">
    <div class="titlerow"><div class="crumb"><Icon n="inbox" /><b>Inbox</b>{total > 0 && projects.size > 1 && <span>over {plural(projects.size, 'project')}</span>}</div><span class="spacer" />
      <span class="cap muted inbox-count">{s.listed ? `${plural(total, 'thing')} need${total === 1 ? 's' : ''} you` : ''}</span></div>
    <div class="scroll">
      {s.health?.signIn && <p class="sign-in" role="status"><Icon n="alert" />{signInWords(s.health.signIn)}</p>}
      {!s.listed ? null : total === 0
        ? <Empty icon="inbox" title="Nothing waits for you" text="When an agent puts something in review, asks a question or says its things are done, it shows here." />
        : <div class="list">
          {sec.questions.length > 0 && <Sec id="questions" title="Questions" n={sec.questions.length} note="each answer goes at once">
            {sec.questions.map((r) => <RowView key={r.key} r={r} s={s} store={store} wide />)}
          </Sec>}
          {sec.review.length > 0 && <Sec id="review" title="To review" n={sec.review.length}>
            {sec.review.map((r) => <RowView key={r.key} r={r} s={s} store={store} wide />)}
          </Sec>}
          {sec.done.length > 0 && <Sec id="done" title="Things done" n={sec.done.length}>
            {sec.done.map((r) => <NoticeCard key={r.key} n={r.notice} at={r.at} s={s} store={store} />)}
          </Sec>}
          <ReadInbox s={s} />
        </div>}
    </div>
  </section>;
}

/** One row of the inbox, of a project's list or of a worktree's. `wide`: the project is named on the row. `own`: the
 *  list is one worktree's, so the row names no worktree. */
export function RowView({ r, s, store, wide, own = false }: { r: Row; s: State; store: Store; wide: boolean; own?: boolean }) {
  if (r.type === 'item') return <ItemRowView r={r} s={s} store={store} wide={wide} own={own} />;
  if (r.type === 'code') return <CodeRowView r={r} s={s} wide={wide} />;
  if (r.type === 'notice') return <NoticeCard n={r.notice} at={r.at} s={s} store={store} />;
  return <QuestionRowView r={r} s={s} store={store} wide={wide} own={own} />;
}

function ItemRowView({ r, s, store, wide, own }: { r: ItemRow; s: State; store: Store; wide: boolean; own: boolean }) {
  const it = r.item, busy = !!s.busy[r.key], refused = s.refused[r.key], can = decidable(it);
  const to = { view: 'item', project: it.project, item: it.item } as const;
  const why = can ? '' : 'The file cannot be read now: open it to see why';
  const by = byShort(it);
  // the one fact a row says: changed since master's decision, or a deletion
  const said = factsOf(it).find((f) => f.mark === 'changed' || f.mark === 'gone');
  void s.draftsAt;
  const unsent = entryOf(it.project, it.item).list, reject = unsent.find((d) => d.reject), words = unsent.filter((d) => !d.reject).length;
  return <div class="row" data-type="item" data-project={it.project} data-item={it.item} data-state={it.state} data-unsent={unsent.length ? (reject ? 'reject' : 'comments') : undefined}
    onClick={(e) => { if (!(e.target as Element).closest('button, a, textarea, input')) store.go(to); }}>
    <KindIcon kind={it.kind} />
    <div class="row-main">
      <a class="row-open nm" href={href(to)} title={it.item}><Name text={shortName(it.item)} /></a>
      <span class="sub">{wide ? <><b class="pj">{it.project}</b> · </> : null}{own ? null : <><span class="wt">{it.worktree}</span> · </>}{kindName(it.kind)}{by ? ` · ${by}` : ''}{said ? ` · ${said.words}` : ''} · {ago(it.at)}</span>
      {reject && <span class="row-said cap" data-said="reject">Rejected · waits for Send
        <button type="button" class="btn-link" data-act="remove" onClick={() => store.dropDraft(reject.id, { project: it.project, item: it.item })}>Remove</button></span>}
      {words > 0 && <span class="row-said cap" data-said="comments">{plural(words, 'comment')} wait{words === 1 ? 's' : ''} for Send</span>}
      {refused && <span class="refused" role="alert">{refused}</span>}
    </div>
    {it.state === 'needs_review' && <div class="row-acts">
      {!unsent.length && <button type="button" class="btn btn-secondary btn-sm" disabled={!can || busy} title={why || 'Send it back to the agent as rejected, with no words: it waits for the Send'}
        onClick={() => store.reject(it.project, it.item, it.hash)}><Icon n="x" />Reject</button>}
      <button type="button" class="btn btn-primary btn-sm" disabled={!can || busy} title={why || 'Approve it as it is now: final at once, told at the Send'}
        onClick={() => void store.approve(it.project, it.item, it.hash)}><Icon n="check" />Approve</button>
    </div>}
  </div>;
}

/** A worktree's code files: a link that opens VS Code on the worktree's folder, by the path the hub answers for it;
 *  until the page has read that path, a link to the worktree's page, which has the same entry. */
function CodeRowView({ r, s, wide }: { r: CodeRow; s: State; wide: boolean }) {
  const w = s.worktrees[r.project]?.find((x) => x.name === r.worktree);
  return <a class="row" data-type="code" data-project={r.project} data-worktree={r.worktree} href={w ? vscodeLink(w.path) : href({ view: 'worktree', project: r.project, worktree: r.worktree })}
    title="Open these files' review in VS Code">
    <span class="kind-icon"><VsCodeIcon /></span>
    <div class="row-main">
      <span class="nm">{r.label}</span>
      <span class="sub">{wide ? <><b class="pj">{r.project}</b> · </> : null}Reviewed in VS Code · {ago(r.at)}</span>
    </div>
    <span class="row-go"><Icon n="arrow" /></span>
  </a>;
}

function QuestionRowView({ r, s, store, wide, own }: { r: QuestionRow; s: State; store: Store; wide: boolean; own: boolean }) {
  const q = r.question, [open, setOpen] = useState(false);
  return <div class="row-q" data-type="question" data-id={q.id} data-open={open ? '' : undefined}>
    <button type="button" class="row" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span class="kind-icon" data-kind="question"><Icon n="choose" /></span>
      <span class="row-main">
        <span class="nm"><Words text={firstWords(q.question, 120)} /></span>
        <span class="sub">{wide ? <><b class="pj">{q.project}</b> · </> : null}{own || !q.worktree ? null : <><span class="wt">{q.worktree}</span> · </>}{clientName(q.by)} asks · {howMany(q)} · {ago(q.at)}</span>
      </span>
      <span class="row-go"><Icon n="chev" cls={open ? 'turned' : ''} /></span>
    </button>
    {open && <div class="row-unfold"><QuestionCard q={q} s={s} store={store} /></div>}
  </div>;
}
