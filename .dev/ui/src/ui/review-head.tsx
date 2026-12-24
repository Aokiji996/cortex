// The head of a review: where the item is (`Crumb`, with `problem N` at its end, before the state,
// while questions of the project wait for master's answer), the steps to the other files of its tree
// (`FileNav`), what the item is (`ItemFacts`: its state, kind, agent and time, or "Not in review"),
// and what changed since the approval (`DiffBox`, with the keys h, n, p and f).
import type { ComponentChildren } from 'preact';
import { flipOpen, NO_BASE, NOTHING, OUT_OF_DATE, stepOpen } from '../changes.ts';
import { keepPlace, placeBlocks } from '../diff.ts';
import { factsOf, byWords, unmarked } from '../facts.ts';
import { noDiffWhy as diffWhy, treeFiles } from '../keys.ts';
import { docPathOf, partsOf, shortName, treeKey, worktreeOf } from '../names.ts';
import type { Open, State, Store } from '../store.ts';
import { ago, isMd, joints, plural } from '../text.ts';
import type { Item } from '../types.ts';
import { Icon, type IconName } from './icons.tsx';
import { href, KindIcon, kindName, Name, StatePill, Words } from './parts.tsx';
import { ProjectProblems } from './problems.tsx';

/** Where the item is: its kind, its project (a link), its worktree (a link to the worktree's page; "merged" for a file
 *  of the merged docs), and its path; then `problem N` while questions of the project wait for master's answer
 *  (ui/problems.tsx). */
export function Crumb({ it, s }: { it: Item; s: Pick<State, 'inbox'> }) {
  const wt = worktreeOf(it.item);
  return <div class="crumb"><KindIcon kind={it.kind} /><a class="crumb-link" href={href({ view: 'project', project: it.project })}><Name text={it.project} /></a><span>/</span>
    {wt ? <a class="crumb-link crumb-wt" href={href({ view: 'worktree', project: it.project, worktree: wt })} title={`The worktree ${wt}`}><Name text={wt} /></a>
      : <span class="crumb-wt" data-merged="" title="A file of the merged docs: the main checkout's openspec folder, read only">merged</span>}<span>/</span>
    <ItemPath item={it.item} /><ProjectProblems project={it.project} s={s} /></div>;
}

/** The same on one line, in a medium window's head: the place cut short before the name is, the whole in the title. */
export function CrumbLine({ it, s }: { it: Item; s: Pick<State, 'inbox'> }) {
  const wt = worktreeOf(it.item), path = docPathOf(it.item) ?? partsOf(it.item).path, cut = path.lastIndexOf('/') + 1;
  return <div class="crumb crumb-line" title={`${it.project} / ${wt || 'merged'} / ${path}`}><KindIcon kind={it.kind} />
    <span class="crumb-at"><a class="crumb-link" href={href({ view: 'project', project: it.project })}>{it.project}</a> / {wt
      ? <a class="crumb-link crumb-wt" href={href({ view: 'worktree', project: it.project, worktree: wt })}>{wt}</a>
      : <span class="crumb-wt" data-merged="">merged</span>} / {cut > 0 && <span class="crumb-dir">{path.slice(0, cut)}</span>}</span>
    <b class="crumb-item"><span class="crumb-name"><Words text={path.slice(cut)} /></span></b><ProjectProblems project={it.project} s={s} /></div>;
}

/** A file read only (a vault's note, a progress page) in the one line of a medium window's head: its place, then its name. */
export function NameLine({ icon, at, name }: { icon: IconName; at: string; name: string }) {
  return <div class="crumb crumb-line" title={at + name}><span class="crumb-sign"><Icon n={icon} /></span>
    {at && <span class="crumb-at">{at}</span>}<b class="crumb-item"><span class="crumb-name"><Words text={name} /></span></b></div>;
}

/** The steps to the previous and next file of the tree the item lies in (its worktree's), as `[` and `]`, and where the
 *  file stands in it: "‹ 3 / 12 ›". The ends are disabled. Nothing for a file the tree does not list (an outer thing). */
export function FileNav({ it, s, store }: { it: Item; s: State; store: Store }) {
  const wt = worktreeOf(it.item);
  const files = treeFiles(s.trees[treeKey(it.project, wt)]?.files ?? [], s.items[it.project] ?? [], wt), i = files.indexOf(it.item);
  if (i < 0 || !files.length) return null;
  const prev = files[i - 1], next = files[i + 1];
  const go = (to: string | undefined) => { if (to) store.go({ view: 'item', project: it.project, item: to }); };
  return <span class="filenav" aria-label={`File ${i + 1} of ${files.length} of the docs tree`}>
    <button type="button" class="icon-btn" data-act="prev-file" disabled={!prev} aria-label="Previous file" title={prev ? `Previous file: ${shortName(prev)}  ([)` : 'The first file of the docs tree'} onClick={() => go(prev)}><Icon n="chev" cls="left" /></button>
    <span class="cap filenav-at">{i + 1} / {files.length}</span>
    <button type="button" class="icon-btn" data-act="next-file" disabled={!next} aria-label="Next file" title={next ? `Next file: ${shortName(next)}  (])` : 'The last file of the docs tree'} onClick={() => go(next)}><Icon n="chev" /></button>
  </span>;
}

/** What the item is: its state; for a doc not in review, "Not in review", its kind and when it changed. The rest of what
 *  an item in review says stands on the line under the head (`FactsLine`). */
export function ItemFacts({ it, ro }: { it: Item; ro: boolean }) {
  if (ro) return <><span class="pill state" data-state="none">Not in review</span><ReadOnlyMeta it={it} /></>;
  return <StatePill state={it.state} />;
}

/** The kind of a doc not in review and when it changed. */
export const ReadOnlyMeta = ({ it }: { it: Item }) => <span class="cap muted rv-meta">{kindName(it.kind)} · read only · changed {ago(it.at)}</span>;

/** The line under a review's head: its place in the docs tree ("‹ 3 / 12 ›"), its kind, who put it in review ("Marked by Codex", or "No agent marked it: the file
 *  changed") and when; then its facts (src/facts.ts): changed since master's decision, evidence, the check standing on it,
 *  approved without a check. `said`: the head already says the decision ("Approved without a check · not sent yet"), so
 *  that fact is not said twice. `line`: a medium window's, whose head is one line: `lead` stands before the facts (what is
 *  said of the decision, and the changes), and `more`, that the file changed and its kind are seen as far as the line has room. `covered`: a drawer lies over it, so no key reaches it. */
export function FactsLine({ it, s, store, said, line = false, lead, more, covered, children }: { it: Item; s: State; store: Store; said: string; line?: boolean; lead?: ComponentChildren; more?: ComponentChildren; covered?: boolean; children?: ComponentChildren }) {
  const by = byWords(it);
  const facts = factsOf(it).filter((f) => f.mark !== 'gone' && !(f.mark === 'unchecked' && said));
  const pill = (f: (typeof facts)[number]) => <span key={f.mark} class="pill fact" data-fact={f.mark} title={f.long ?? f.words}>{f.mark === 'nocheck' && <Icon n="alert" />}{f.words}</span>;
  const meta = <span class="cap muted rv-meta" data-marked={unmarked(it) ? 'no' : undefined}>{kindName(it.kind)}{by ? ` · ${by}` : ''} · {ago(it.at)}</span>;
  return <div class="rv-facts" data-line={line ? '' : undefined} inert={covered}>
    <FileNav it={it} s={s} store={store} />{lead}
    {line ? <>{facts.filter((f) => f.mark !== 'changed').map(pill)}<span class="rv-more">{more}{facts.filter((f) => f.mark === 'changed').map(pill)}{meta}</span></> : <>{meta}{facts.map(pill)}</>}
    {children && <><span class="spacer" />{children}</>}
  </div>;
}

/** A doc not in review has no diff: its button stands disabled. */
export function NoDiffBox() {
  return <div class="diffbox" data-state="ro">
    <button type="button" class="btn btn-secondary btn-sm dft" disabled title="Not in review: there is no approved version to compare with"><Icon n="eyeoff" /><span>No diff</span></button>
  </div>;
}

/** The item's path in the head, inside its `openspec` folder (an outer thing: its name), shown whole: short of room it
 *  wraps with the crumb, at its joints (src/text.ts) or anywhere (app.css, `.crumb`). */
export function ItemPath({ item }: { item: string }) {
  const path = docPathOf(item) ?? partsOf(item).path, cut = path.lastIndexOf('/') + 1;
  return <b class="crumb-item" title={path}>{cut > 0 && <span class="crumb-dir" title={path}><Name text={path.slice(0, cut)} /></span>}<span class="crumb-name" title={path}>{joints(path.slice(cut)).map((p, i) => <>{i > 0 && <wbr />}<Words text={p} /></>)}</span></b>;
}

/** The head's diff button, the count of changes and the steps through them, by what the viewer drew. Beside a LaTeX
 *  source `pdf` is its PDF's count (null while its pages are compared; below 0 when it is not compared): a PDF rebuilt
 *  while the source stayed as approved still has a diff for h, and n, p then step through the PDF's changes. */
export function DiffBox({ it, o, s, store, changes, pdf, at, none }: { it: Item; o: Open | null; s: State; store: Store; changes: number | null; pdf: number | null; at: number; none: string }) {
  const drawn = it.kind === 'markdown' && isMd(it.item);
  if (!o || o.status !== 'ready') return null;
  if (changes === null && (o.base || (o.baseFrom && o.baseFrom !== 'new'))) return <div class="diffbox" data-state="reading" data-pages={it.kind === 'pdf' ? '' : undefined}><span class="cap muted dfn">Reading the changes…</span></div>;
  const since = sinceWords(o);
  if ((changes === null || changes === NO_BASE) && o.baseFrom === 'new') return <div class="diffbox" data-state="first" data-new="">
    <button type="button" class="btn btn-secondary btn-sm dft" disabled title={`${shortName(it.item)} is new: what is merged holds no file at its place, so it is shown whole.`}><Icon n="eyeoff" /><span>New file</span></button>
  </div>;
  if (changes === null || changes === NO_BASE) return <div class="diffbox" data-state="first">
    <button type="button" class="btn btn-secondary btn-sm dft" disabled title={`You have not approved ${shortName(it.item)} before: there is nothing to compare it with.`}><Icon n="eyeoff" /><span>First review</span></button>
  </div>;
  if (changes === NOTHING) return <div class="diffbox" data-state="none" data-why={none}>
    <button type="button" class="btn btn-secondary btn-sm dft" disabled title={none}><Icon n="eyeoff" /><span>Nothing to compare</span></button>
  </div>;
  if (changes === OUT_OF_DATE) return <div class="diffbox" data-state="stale">
    <span class="cap dfn">The changes do not fit the text shown</span>
    <button type="button" class="btn-link" onClick={() => store.reloadOpen()}>Reload</button>
  </div>;
  if (it.kind === 'image' && changes > 0) return <div class="diffbox" data-state="changed" data-picture="">
    <button type="button" class="btn btn-secondary btn-sm dft" data-act="diff" aria-pressed={s.diff} title={s.diff ? 'Hide the comparison with the version before  (h)' : 'Show the comparison with the version before  (h)'}
      onClick={() => flipDiff(store)}><Icon n={s.diff ? 'eye' : 'eyeoff'} /><span>{s.diff ? 'Comparison shown' : 'Comparison hidden'}</span><kbd>h</kbd></button>
    <span class="cap dfn">{o.baseFrom === 'baseline' ? 'Changed since the merge base' : `Changed ${since}`}</span>
  </div>;
  const inPdf = pdf !== null && pdf > 0 ? pdf : 0;
  if (changes === 0 && !inPdf && pdf === null) return <div class="diffbox" data-state="reading" data-pages=""><span class="cap muted dfn">Comparing the PDF…</span></div>;
  if (changes === 0 && !inPdf) return <div class="diffbox" data-state="same">
    {drawn
      ? <button type="button" class="btn btn-secondary btn-sm dft" disabled title="Its text differs from the version you approved only where the doc does not show it (spacing, line breaks)"><span>No change as drawn</span></button>
      : <button type="button" class="btn btn-secondary btn-sm dft" disabled title={o.baseFrom && o.baseFrom !== 'approved' ? `The file is as it was ${since.replace(/^since /, 'at ')}` : it.kind === 'latex' ? 'The source and its PDF are as you approved them' : 'The file is as you approved it'}><span>No change {since}</span></button>}
  </div>;
  const count = (k: number, of: number, what: string) => (k > 0 ? <><b>{k}</b> of {plural(of, 'change')}{what}</> : <><b>{of}</b> {of === 1 ? 'change' : 'changes'}{what}</>);
  const said = !inPdf ? (at > 0 ? count(at, changes, '') : count(0, changes, ` ${since}`))
    : changes === 0 ? <>No change in the source · {count(at, inPdf, ' in the PDF')}</>
    : <>{count(at, changes, ' in the source')} · {plural(inPdf, 'change')} in the PDF</>;
  return <div class="diffbox" data-state="changed">
    <button type="button" class="btn btn-secondary btn-sm dft" data-act="diff" aria-pressed={s.diff} title={s.diff ? `Hide what changed ${since}  (h)` : `Show what changed ${since}  (h)`}
      onClick={() => flipDiff(store)}><Icon n={s.diff ? 'eye' : 'eyeoff'} /><span>{s.diff ? 'Changes shown' : 'Changes hidden'}</span><kbd>h</kbd></button>
    <span class="cap dfn" title={inPdf ? `${plural(changes, 'change')} in the source · ${plural(inPdf, 'change')} in the PDF` : undefined}>{said}</span>
    <button type="button" class="icon-btn dfa" aria-label="Previous change" title="Previous change  (p)" onClick={() => stepDiff(store, -1)}><Icon n="chev" cls="up" /></button>
    <button type="button" class="icon-btn dfa" aria-label="Next change" title="Next change  (n)" onClick={() => stepDiff(store, 1)}><Icon n="chev" cls="down" /></button>
  </div>;
}

/** What the changes shown are counted from, in words: "since your approval", "since the merge base" (a file never
 *  approved), "since your comments" (a file never approved, compared with what master was shown at the Send of comments). */
export function sinceWords(o: Pick<Open, 'baseFrom'>): string {
  return o.baseFrom === 'baseline' ? 'since the merge base' : o.baseFrom === 'commented' ? 'since your comments' : 'since your approval';
}

/** Why h does nothing on the review shown, in words; '' when its diff button stands. */
export function noDiffWhy(): string {
  const review = document.querySelector<HTMLElement>('.view.review'), box = review?.querySelector<HTMLElement>('.diffbox');
  if (!review) return '';
  return diffWhy((review.dataset.kind ?? 'markdown') as Item['kind'], review.dataset.item ? shortName(review.dataset.item) : 'This item', box?.dataset.state, box?.dataset.why ?? '');
}

/** h: shows or hides the changes, keeping the reader's place in the main text and in a PDF: the page at the top of its
 *  pane stays where it stood while the notes of removed pages go or come. */
export function flipDiff(store: Store): void {
  const next = !store.state.diff, review = document.querySelector<HTMLElement>('.view.review');
  const scroller = review?.querySelector<HTMLElement>('.rv-src .pane-scroll') ?? review?.querySelector<HTMLElement>('.rv-doc .pane-scroll');
  const pdf = review?.querySelector<HTMLElement>('.rv-pdf .pane-scroll');
  const flip = () => {                                   // at once; the render that follows sets the same
    if (review) review.dataset.diff = next ? 'on' : 'off';
    for (const w of review?.querySelectorAll<HTMLElement>('.pdf-wrap') ?? []) w.dataset.diff = next ? 'on' : 'off';
  };
  const keepPdf = () => (pdf ? keepPlace(pdf, [...pdf.querySelectorAll<HTMLElement>('.pdf-sheet')], flip) : flip());
  if (review && scroller) {
    const doc = scroller.querySelector<HTMLElement>('.doc-body');
    const els = doc ? placeBlocks(doc) : [...scroller.querySelectorAll<HTMLElement>('.src-nums span:not([data-del])')];
    keepPlace(scroller, els, keepPdf);
  } else keepPdf();
  store.setDiff(next);
}

/** Whether the open review's PDF (a pdf item, or the PDF beside a LaTeX source that has no change) is still being
 *  compared, with no change found yet. */
const comparing = (): boolean => !!document.querySelector('.view.review .diffbox[data-state="reading"][data-pages]');

/** The keys of a review's diff: h shows or hides it, n and p step through it, f flips a changed PDF page. Says in a
 *  notice why a key cannot act. */
export function diffKey(store: Store, key: 'h' | 'n' | 'p' | 'f'): void {
  if (key === 'f') {
    const said = flipOpen();
    if (said === null) store.notify('ok', 'f flips a changed page of a PDF between the version you approved and now: no PDF is shown here.');
    else if (said) store.notify('ok', said);
    return;
  }
  const still = comparing(), why = still ? '' : noDiffWhy();
  if (why) { store.notify('ok', why); return; }
  if (key === 'h') { flipDiff(store); if (still) store.notify('ok', 'The pages are still being compared.'); return; }
  if (still) { store.notify('ok', 'The pages are still being compared.'); return; }
  stepDiff(store, key === 'n' ? 1 : -1);
}

/** n, p: to the next or previous change; shows the changes first when they are hidden. Answers the change's number from
 *  1; 0 when there is none. */
export function stepDiff(store: Store, dir: 1 | -1): number {
  if (!store.state.diff) flipDiff(store);
  return stepOpen(dir);
}
