// A review in a phone's window (ui/phone.tsx): the file fills it, under a bar with the file's name, over a foot with
// master's decision. The foot, from the left: Reject, the comments with their number, what the file says and offers
// (`PhoneFile`, which also opens from the file's name), Approve; over them a strip that steps through the changes. A
// file that waits for no decision has its place among the files of its tree there instead.
//
// A comment is made by taps (`useTaps`): a tap on the text takes the paragraph, the heading, the list's item or the
// row it lands on, in a plain text the line, and the foot becomes Comment, Explain and Approve for it. "Pick words" narrows
// it: a tap on the first word, a tap on the last. The comment is then written in the comments' own view (ui/comments.tsx),
// and Add leads back to the text where it was left. Words selected with a phone's own handles, a region drawn and a
// part of a diagram come to the same foot.
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { anchorWords, linesWords } from '../anchor.ts';
import { docPathOf, partsOf, worktreeOf } from '../names.ts';
import { between, blockAt, drawPicked, ownPress, wordAt, type Block } from '../phone-tap.ts';
import type { Open, State, Store } from '../store.ts';
import type { Anchor, Item, Kind } from '../types.ts';
import { Icon } from './icons.tsx';
import { act } from './keys.tsx';
import { href, kindName } from './parts.tsx';
import { PhoneHead } from './phone.tsx';
import { DecideButtons, NoteBox } from './review-decide.tsx';
import { Crumb, FactsLine, FileNav, ItemFacts, NoDiffBox } from './review-head.tsx';
import type { Picked } from './selmenu.tsx';

/** While words are picked: which of them the next tap takes; '' while none are. */
export type Picking = '' | 'first' | 'last';

export interface Taps { picking: Picking; pickWords(): void; clear(): void }

/** Taps on the text of the review in `view` pick what a comment is made on. `anchor` answers the anchor of a range as a
 *  selection's; `writing`: a comment is being written, so nothing is picked. */
export function useTaps({ on, view, sel, setSel, writing, anchor }: {
  on: boolean; view: RefObject<HTMLElement | null>; sel: Picked | null; setSel(p: Picked | null): void; writing: boolean; anchor(r: Range, root: HTMLElement): Anchor | null;
}): Taps {
  const [picking, setPicking] = useState<Picking>('');
  const first = useRef<Range | null>(null);
  const now = useRef({ sel, writing, picking, anchor });
  now.current = { sel, writing, picking, anchor };
  const stop = () => { first.current = null; setPicking(''); };
  useEffect(() => { if (!sel || !on) stop(); }, [sel === null, on]);

  useEffect(() => {
    if (!on) return;
    let part = -1;                                       // a tap on a part of a diagram says so by itself (`doc-pick`)
    const diagram = () => { part = performance.now(); };
    let drawing = false;                                 // a tap that draws a region's corner picks nothing of the text
    const down = (e: PointerEvent) => { drawing = !!(e.target as Element | null)?.closest?.('.pdf-pages[data-mark], .stage[data-mark]'); };
    const inText = (e: Event) => { const root = (e.target as Element | null)?.closest?.<HTMLElement>('.annotatable'); return root && view.current?.contains(root) ? root : null; };
    const take = (tap: Block, root: HTMLElement) => {
      const a = now.current.anchor(tap.range, root), b = tap.range.getBoundingClientRect();
      if (a) setSel({ anchor: a, x: b.left, y: b.top, tap });
      return !!a;
    };
    const word = (e: MouseEvent) => {                     // before anything of the text takes the tap
      const root = inText(e);
      if (!now.current.picking || !root) return;
      e.preventDefault();
      e.stopPropagation();
      const w = wordAt(root, e.clientX, e.clientY);
      if (!w) return;
      if (now.current.picking === 'first') { first.current = w; drawPicked(w); setPicking('last'); return; }
      const range = first.current && root.contains(first.current.startContainer) ? between(first.current, w) : w;
      stop();
      take({ el: null, range, words: '' }, root);
    };
    const block = (e: MouseEvent) => {
      const root = inText(e), el = e.target as Element, s = now.current;
      if (drawing) { drawing = false; return; }
      if (!root || e.defaultPrevented || s.writing || ownPress(el) || performance.now() - part < 80) return;
      const picked = getSelection();
      if (picked && !picked.isCollapsed) return;           // words selected with the phone's own handles
      const b = blockAt(el, root, e.clientX, e.clientY);
      if (!b || (b.el ? b.el === s.sel?.tap?.el : !!s.sel?.tap && !b.range.compareBoundaryPoints(Range.START_TO_START, s.sel.tap.range)) || !take(b, root)) setSel(null);
    };
    document.addEventListener('doc-pick', diagram);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('click', word, true);
    document.addEventListener('click', block);
    return () => { document.removeEventListener('doc-pick', diagram); document.removeEventListener('pointerdown', down, true); document.removeEventListener('click', word, true); document.removeEventListener('click', block); };
  }, [on]);

  useLayoutEffect(() => {                                // what is picked is drawn: a frame around a block, a tint on words
    const tap = sel?.tap;
    if (!tap) { drawPicked(null); return; }
    if (tap.el && !picking) tap.el.dataset.tap = '';
    drawPicked(tap.el || picking ? null : tap.range);
    // the foot may have grown over it
    const frame = requestAnimationFrame(() => (tap.el ?? tap.range.startContainer.parentElement)?.scrollIntoView({ block: 'nearest' }));
    return () => { cancelAnimationFrame(frame); if (tap.el) delete tap.el.dataset.tap; drawPicked(null); };
  }, [sel, picking === '']);

  return { picking, pickWords: () => { first.current = null; setPicking('first'); }, clear: () => { stop(); setSel(null); } };
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

/** The words of what is picked, for the foot: "This paragraph · line 5", or the words themselves. */
function pickedWords(sel: Picked, kind: Kind): string {
  const where = anchorWords(sel.anchor, kind);
  if (sel.part) return `The part of the diagram · ${where.toLowerCase()}`;
  if (sel.region) return where;
  if (sel.tap?.words) return 'page' in sel.anchor ? `${sel.tap.words} · page ${sel.anchor.page}` : 'lines' in sel.anchor && sel.anchor.lines ? `${sel.tap.words} · ${linesWords(sel.anchor.lines).toLowerCase()}` : sel.tap.words;
  return 'quote' in sel.anchor && sel.anchor.quote ? `“${cut(sel.anchor.quote, 60)}”` : where;
}

/** The foot while something of the text is picked: what it is, and what to do with it. */
export function PickedFoot({ sel, kind, taps, onComment, onExplain, onApprove }: { sel: Picked; kind: Kind; taps: Taps; onComment(): void; onExplain(): void; onApprove(): void }) {
  const words = taps.picking === 'first' ? 'Tap the first word' : taps.picking === 'last' ? 'Tap the last word' : pickedWords(sel, kind);
  return <div class="ph-foot" data-foot="picked" role="toolbar" aria-label="What is picked in the text">
    <div class="ph-strip" role="status"><span class="ph-says">{words}</span>
      {sel.tap && !taps.picking && <button type="button" class="btn-link" data-act="pick-words" onClick={taps.pickWords}>Pick words</button>}
      <button type="button" class="icon-btn" data-act="pick-none" aria-label="Pick nothing" onClick={taps.clear}><Icon n="x" /></button></div>
    {!taps.picking && <div class="ph-acts">
      <button type="button" class="btn btn-primary" data-act="sel-comment" onClick={onComment}>Comment</button>
      <button type="button" class="btn btn-secondary" data-act="sel-explain" onClick={onExplain}>Explain</button>
      <button type="button" class="btn btn-secondary" data-act="sel-approve" onClick={onApprove}>Approve</button>
    </div>}
  </div>;
}

/** The file's name in the bar, with its worktree and folder under it, or what is said of the decision on it: a press
 *  opens what the file says and offers. */
export function PhoneTitle({ it, said, store }: { it: Item; said: string; store: Store }) {
  const path = docPathOf(it.item) ?? partsOf(it.item).path, at = path.lastIndexOf('/') + 1, wt = worktreeOf(it.item);
  return <button type="button" class="ph-name" data-act="file" aria-haspopup="dialog" title="What this file says and offers" onClick={() => store.setDrawer('file')}>
    <b>{path.slice(at)}</b><span data-said={said ? '' : undefined}>{said || [wt || 'merged', at > 1 ? path.slice(0, at - 1) : ''].filter(Boolean).join(' · ')}</span></button>;
}

/** The review's foot. `strip`: what stands over the buttons (the changes, a LaTeX source's switch); `writing`: a comment is
 *  being written, and its box is out of sight. `count`: the comments not sent, when they are more than the item's own (a
 *  paper's, src/paper.ts). */
export function PhoneFoot({ it, ro, o, s, store, busy, writing, strip, count }: { it: Item; ro: boolean; o: Open | null; s: State; store: Store; busy: boolean; writing: boolean; strip?: ComponentChildren; count?: number }) {
  const n = count ?? s.drafts.length, decides = !ro && it.state !== 'evidence' && it.state !== 'standing';
  return <div class="ph-foot" data-foot={ro ? 'read' : decides ? 'decide' : 'comments'}>
    {writing ? <div class="ph-strip" data-strip="writing" role="status"><span class="ph-says">A comment is being written</span>
      <button type="button" class="btn-link" data-act="go-on" onClick={() => store.setDrawer('margin')}>Go on</button></div> : strip}
    <div class="ph-acts" role="group" aria-label={decides ? 'Your decision' : 'This file'}>
      {ro && <FileNav it={it} s={s} store={store} />}
      {decides && <span class="decide"><DecideButtons it={it} o={o} s={s} store={store} busy={busy} onNote={() => undefined} /></span>}
      {!ro && <button type="button" class={decides ? 'icon-btn ph-comments' : 'btn btn-secondary ph-comments'} aria-label={`Comments ${n}`} aria-controls="margin" aria-expanded={false}
        onClick={() => store.setDrawer('margin')}><Icon n="comment" />{decides ? n > 0 && <span class="ph-count">{n}</span> : `Comments${n ? ` ${n}` : ''}`}</button>}
      <button type="button" class="icon-btn ph-more" data-act="more" aria-label="More about this file" aria-haspopup="dialog" onClick={() => store.setDrawer('file')}><Icon n="more" /></button>
    </div>
  </div>;
}

/** What the file says and offers, as large as the window: where it is, its state and facts, Approve with a note, a comment
 *  on the whole, the next item that waits, the files beside it. `more`: what the kind of file adds. `whole`: the words of
 *  the comment on the whole, where it is not the file's own (a paper's source: the whole paper). */
export function PhoneFile({ it, ro, o, s, store, said, onWhole, diff, more, whole }: { it: Item; ro: boolean; o: Open | null; s: State; store: Store; said: string; onWhole?(): void; diff?: ComponentChildren; more?: ComponentChildren; whole?: string | undefined }) {
  const [noting, setNoting] = useState(false);
  const wt = worktreeOf(it.item), decides = !ro && it.state !== 'evidence' && it.state !== 'standing' && it.state !== 'approved';
  const can = !!o && !!o.hash && (o.status === 'ready' || !!o.tooLarge);
  return <div class="ph-file" role="dialog" aria-label="This file">
    <PhoneHead title="This file" sub={kindName(it.kind)} label="Back to the text" onBack={() => store.setDrawer('')} />
    <Crumb it={it} s={s} />
    <div class="ph-facts"><ItemFacts it={it} ro={ro} />{said && <span class="pill said">{said}</span>}{ro ? it.kind !== 'outer' && <NoDiffBox /> : diff}</div>
    {!ro && <FactsLine it={it} s={s} store={store} said={said} />}
    {it.state === 'standing' && <p class="cap"><b>Open for your comments at any time; it waits for no approval.</b> The writer works each comment into its section, and the PDF is built again.</p>}
    {noting && <NoteBox store={store} onDone={() => setNoting(false)} />}
    <div class="ph-list">
      {decides && !noting && <button type="button" class="ph-item" data-act="approve-note" disabled={!can} onClick={() => setNoting(true)}><Icon n="check" />Approve with a note</button>}
      {onWhole && <button type="button" class="ph-item" data-act="whole" onClick={onWhole}><Icon n="comment" />{whole ?? `Comment on the whole ${it.kind === 'pdf' ? 'PDF' : it.kind === 'image' ? 'picture' : it.kind === 'outer' ? 'thing' : 'doc'}`}</button>}
      {more}
      <button type="button" class="ph-item" data-act="next-waiting" onClick={() => { store.setDrawer(''); act('j', false, store); }}><Icon n="arrow" />Next item that waits for you</button>
      {wt ? <a class="ph-item" href={href({ view: 'worktree', project: it.project, worktree: wt })}><Icon n="branch" />The worktree {wt}</a>
        : <a class="ph-item" href={href({ view: 'project', project: it.project })}><Icon n="folder" />The project {it.project}</a>}
    </div>
  </div>;
}
