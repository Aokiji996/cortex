// One item under review: its head (back, the item, its kind, state and agent, what is said of the
// decision: "Approved · not sent yet", "Rejected · waits for Send"), master's decision (Reject,
// Approve with a note, Approve; the Send is the top bar's), a line when the file changed since it was
// shown, the body by kind, and the margin of comments (a drawer behind "Comments" where it has no room).
// In a medium window (src/layout.ts) the head is one line and the decision a bar at the foot.
// A selection of words, or a region drawn on a PDF, offers Comment, Explain and Approve (Alt+E,
// Alt+A); the comment being written is kept for this tab (src/composing.ts). Everything master
// decides is bound to the hash of the bytes shown. A file of an `openspec` folder that is not in
// review (of the merged docs, or of a worktree) opens in the same viewer, read only: no decision, no
// margin, no comment, no diff. Evidence of a worktree is read and commented on, never decided on, and
// has no diff. A paper's PDF (state `standing`) is open for master's comments at any time and waits
// for no decision: no Approve, no Reject; its head says so, and the comments master sent on it stay
// drawn on their words, and in the margin with where the hub found them in the sources, until the
// writer deals with them.
//
// A source of a paper of a worktree (a .tex or .bib file of a document's folder) that is not in review is open for
// master's comments too, kept with the paper (src/paper.ts): a passage of the source is kept under the source's own name
// and goes, at the Send, to the paper's PDF; a region of the PDF beside it is the PDF's own. Its head says "Open for
// comments", and its margin, as the PDF's own page, lists every comment of the paper, each with its place.
//
// A LaTeX source shows both columns, the source and its PDF, or one of them alone across the width:
// the switch in the line under the head, or l, kept in this browser (src/columns.ts). An address with lines
// (`…/L4-5`, src/route.ts) opens the source at them.
//
// What changed since master's last approval is drawn in place in the text (diff.ts, source.tsx), and
// on the pages of a PDF (pdf.tsx). The head's diff button and the key h show or hide it, for every
// review, kept in this browser (`State.diff`); its ↑ ↓ and the keys n, p step through the changes,
// and f flips a changed PDF page between the version approved and now. Beside a LaTeX source the
// PDF follows the place master reads in the source, and the head counts the PDF's changes beside
// the source's: a PDF built anew from the same source still has a diff for h, and n, p then step
// through the PDF.
//
// | Kind | Body |
// |---|---|
// | markdown (.md, .markdown) | the doc drawn, one column, its changes in place |
// | markdown, another ending | the text as it is, one column, its changes in place |
// | latex | the source with its line numbers and its changes in place, left; right, the PDF of the document it belongs to with its changes: a section beside the whole paper's PDF (`paper/main.pdf`), opened at the section's place. Over the PDF, what the hub says of the document's build while it is not built: that it is being built anew, or that it failed, with the log's error lines (src/build.ts) |
// | pdf | the pages, with what changed marked on them |
// | image | the picture on its stage, one column, compared with the version approved (Swipe, Blink or Side by side), its comments' regions on it |
// | text, any other text | the text as it is, with line numbers, its changes in place |
// | a file the page does not draw | its name and size, and a new tab |
// | outer | how to open it |
// | code | never here from a list: "Code is reviewed in VS Code" |
// A text too large to draw (over 5 MB) is named with its size and a new tab, and is still decided:
// its hash is read. A deleted file shows what it held, and Approve approves the deletion.
// The head is review-head.tsx (where the item is, what it is, its diff), the decision buttons
// review-decide.tsx, the menu of a selection selmenu.tsx, and which viewer draws a file
// viewers/index.ts.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { anchorWords, isPictureRegion, isRegion, readAnchor, texLines } from '../anchor.ts';
import { paperDrafts, paperOfSource } from '../paper.ts';
import { entryOf } from '../send.ts';
import { COLUMNS, keepColumns, keptColumns, onColumns, type Columns } from '../columns.ts';
import { buildSays, type BuildSays } from '../build.ts';
import { byFinger, holds, onSize, under } from '../layout.ts';
import { NO_BASE, onStep } from '../changes.ts';
import { parseDiff } from '../difftext.ts';
import { itemKey, vscodeLink } from '../inbox.ts';
import { beside, docPathOf, fileName, partsOf, shortName, treeKey, worktreeOf } from '../names.ts';
import type { DocContext } from '../markdown.ts';
import { progressProject } from '../markdown.ts';
import type { DocPick } from '../diagram.ts';
import { anchorOf } from '../passage.ts';
import type { Open, State, Store } from '../store.ts';
import { plural } from '../text.ts';
import { kindOfFile, ownPdf } from '../store-open.ts';
import { isDocItem } from '../tree.ts';
import type { DraftKind } from '../send.ts';
import type { Anchor, Item, Passage, PictureRegion, Region } from '../types.ts';
import { Margin, quoteOf, type Compose } from './comments.tsx';
import { Icon } from './icons.tsx';
import { Empty, href, VsCodeIcon } from './parts.tsx';
import { keepWriting, takeWriting } from '../composing.ts';
import { useCommentKeys } from '../keys-comment.ts';
import { decidedWords, DecideButtons, NoteBox } from './review-decide.tsx';
import { Crumb, CrumbLine, DiffBox, FactsLine, flipDiff, ItemFacts, NoDiffBox, ReadOnlyMeta } from './review-head.tsx';
import { useSize, useThreePanes } from './size.ts';
import { PhoneFile, PhoneFoot, PhoneTitle, PickedFoot, useTaps } from './phone-review.tsx';
import { regionDrawn, selectedAt, SelMenu, type Picked } from './selmenu.tsx';
import { DocView, type TextMark } from './viewers/doc.tsx';
import { viewerOf } from './viewers/index.ts';
import { OtherView } from './viewers/other.tsx';
import { OuterView } from './viewers/outer.tsx';
import { PdfView, selectionRegion, type RegionMark } from './viewers/pdf.tsx';
import { PictureView, type PictureMark } from './viewers/picture.tsx';
import { SourceView, type SourcePlace } from './viewers/source.tsx';

export { diffKey, flipDiff, noDiffWhy, stepDiff } from './review-head.tsx';

/** How often the open file's hash is asked while the tab is shown, besides the stream's word and a return to the tab. */
const CHECK_MS = 10_000;

/** The largest scale a PDF shown alone across the width is fitted to: 125% of its own size, which reads. */
const ALONE = 1.25 * 96 / 72;

export function ReviewView({ project, item, s, store, lines }: { project: string; item: string; s: State; store: Store; lines?: [number, number] }) {
  const list = s.items[project], it = list?.find((x) => x.item === item);
  // the tree the file lies in: its worktree's, or the merged docs'
  const wt = worktreeOf(item), key = treeKey(project, wt), path = docPathOf(item) ?? '';
  const tree = s.trees[key], listed = path ? tree?.files.find((f) => f.path === path) : undefined;
  const roKind = !it && list && listed ? kindOfFile(listed) : null, ro = !!roKind;
  const kind = it?.kind ?? roKind ?? undefined;
  // a read-only LaTeX source follows the PDF beside it too: its own, or the PDF of its document in a folder above
  const pdfAt = ro && roKind === 'latex' && tree ? tree.files.filter((f) => /\.pdf$/i.test(f.path) && path.startsWith(f.path.slice(0, f.path.lastIndexOf('/') + 1))).map((f) => f.modified_at).join() : '';
  const mine = useRef({}).current;                       // this review: it closes only what it opened
  useEffect(() => { if (kind) void store.openItem(project, item, false, mine); }, [project, item, kind, ro]);
  useEffect(() => () => store.closeItem(mine), [project, item]);
  useEffect(() => { void store.checkOpen(); }, [it?.base, it?.hash, listed?.modified_at, listed?.size, pdfAt]);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void store.checkOpen(); };
    const t = window.setInterval(tick, CHECK_MS);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(t); window.removeEventListener('focus', tick); };
  }, []);

  const back = <button type="button" class="btn btn-ghost btn-sm" onClick={() => store.goBack()}><Icon n="back" />Back</button>;
  if (!list && s.projectsListed && !s.projects.some((p) => p.id === project)) return <section class="view"><div class="titlerow">{back}</div>
    <Empty icon="folder" title="No such project" text={`The hub knows no project ${project}.`}><a class="btn btn-secondary btn-sm" href={href({ view: 'projects' })}>All projects</a></Empty></section>;
  if (!list) return <section class="view"><div class="titlerow">{back}</div></section>;
  const o = s.open && s.open.project === project && s.open.item === item ? s.open : null;
  if (!it && roKind === 'other' && listed) return <section class="view review" data-project={project} data-item={item} data-kind="other" data-ro="">
    <div class="titlerow">{back}<div class="crumb"><b>{shortName(item)}</b></div></div>
    <div class="rv-body"><div class="rv-main"><OtherView name={shortName(item)} size={listed.size} /></div></div></section>;
  if (!it && roKind && roKind !== 'other' && listed) {
    // evidence of a worktree takes master's comments, read and decided on never: the hub makes an evidence item of the
    // first comment sent on it. Nothing of the merged docs is an item: evidence there is read only
    const evidence = !!listed.evidence && !!wt;
    // a source of a paper of a worktree takes master's comments at any time, kept with the paper: the PDF beside it, once
    // read, names the document it belongs to by the hub's rule
    const pdf = o?.ro && o.compiled && 'path' in o.compiled ? o.compiled.path : undefined;
    const paper = evidence ? null : paperOfSource(list, item, pdf);
    const stand: Item = { project, worktree: wt, item, kind: roKind, state: evidence ? 'evidence' : paper ? 'standing' : 'needs_review', by: '', base: '', at: listed.modified_at, comments: [] };
    if (evidence) return <Review key={`${project}\u001f${item}\u001fev`} it={stand} ro={false} o={o?.ro ? o : null} s={s} store={store} back={back} lines={lines} />;
    if (paper) return <Review key={`${project}\u001f${item}\u001fpaper`} it={stand} ro={false} paper={paper} o={o?.ro ? o : null} s={s} store={store} back={back} lines={lines} />;
    return <Review key={`${project}\u001f${item}\u001fro`} it={stand} ro o={o?.ro ? o : null} s={s} store={store} back={back} lines={lines} />;
  }
  if (!it && path && !tree && !s.treeFailed[key]) return <section class="view"><div class="titlerow">{back}<div class="crumb"><b>{shortName(item)}</b></div></div>
    <p class="cap muted rv-loading" role="status">Reading…</p></section>;
  if (!it) return <section class="view"><div class="titlerow">{back}</div>
    <Empty icon="doc" title="Not there" text={`${shortName(item)} of ${project} is neither in review nor a file of ${wt ? `${wt}'s openspec folder` : 'the merged docs'}.`} /></section>;
  if (it.kind === 'code') {
    const w = s.worktrees[project]?.find((x) => x.name === it.worktree);
    return <section class="view"><div class="titlerow">{back}</div>
      <Empty icon="code" title="Code is reviewed in VS Code" text={`${shortName(it.item)} is one of the code files of ${it.worktree}.`}>
        {w && <a class="btn btn-secondary btn-sm" href={vscodeLink(w.path)}><VsCodeIcon />Open in VS Code</a>}
      </Empty></section>;
  }
  // one review per item: what master was writing or had selected on one item never follows to the next
  return <Review key={`${project}\u001f${item}`} it={it} ro={false} o={o && !o.ro ? o : null} s={s} store={store} back={back} lines={lines} />;
}

/** The switch of a LaTeX source's columns: both, the source alone, the PDF alone (l goes round them). */
function ColumnsSwitch({ cols }: { cols: Columns }) {
  return <span class="zt rv-cols" role="group" aria-label="Columns">
    {COLUMNS.map(([c, words, title]) => <button type="button" key={c} class="btn btn-ghost btn-sm" data-cols={c} aria-pressed={cols === c} title={`${title}  (l)`}
      onClick={() => keepColumns(c)}>{words}</button>)}
  </span>;
}

/** The switch of a LaTeX source in a phone's window: the source or the PDF, one of them at a time. */
function PaneSwitch({ pane, onPane }: { pane: 'source' | 'pdf'; onPane(p: 'source' | 'pdf'): void }) {
  return <span class="ph-panes" role="group" aria-label="Shown">
    {COLUMNS.filter(([c]) => c !== 'both').map(([c, words]) => <button type="button" key={c} class="btn btn-ghost btn-sm" data-pane={c} aria-pressed={pane === c} onClick={() => onPane(c as 'source' | 'pdf')}>{words}</button>)}
  </span>;
}

/** `paper`: the paper's PDF item when the file is a source of it that is not in review: the file takes master's
 *  comments, kept with the paper. */
function Review({ it, ro, o, s, store, back, lines, paper = null }: { it: Item; ro: boolean; o: Open | null; s: State; store: Store; back: ComponentChildren; lines?: [number, number] | undefined; paper?: Item | null }) {
  const [compose, setComposeNow] = useState<Compose | null>(null);
  const [kept, setKept] = useState<Columns>(keptColumns);
  // both columns for a moment, to show a comment that lies in the column hidden; master's next pick ends it
  const [force, setForce] = useState<Columns | null>(null);
  useEffect(() => onColumns((c) => { setKept(c); setForce(null); }), []);
  // opened at some lines of the source: the source is shown, beside the PDF when master keeps the PDF alone
  // in a phone's window one of the two is shown, by a switch of its own that leaves the columns kept as they are
  const size = useSize(), phone = size === 'compact', [pane, setPane] = useState<'source' | 'pdf'>(!lines && kept === 'pdf' ? 'pdf' : 'source');
  const cols: Columns = phone ? pane : force ?? (lines && kept === 'pdf' ? 'both' : kept);
  // where the comments have no room beside the file they slide over it, behind "Comments 3": in one column, and where a
  // LaTeX source and its PDF are both shown in a window without the room of three panes
  const tight = !useThreePanes(), over = under(size, 'expanded') || (tight && it.kind === 'latex' && cols === 'both');
  // one column: the head is one line and the decision stands at the foot, where thumbs reach it
  const line = size === 'medium';
  // the paper whose comments the margin lists whole: the one this source belongs to, or the paper's PDF shown itself
  const host = paper ?? (it.state === 'standing' && it.kind === 'pdf' && it.paper ? it : null);
  const here = paper ? partsOf(it.item).path : '';
  void s.draftsAt;
  const paperList = host ? paperDrafts(it.project, host, s.items[it.project] ?? []) : null;
  /** Before a comment's place is shown: the pane it lies in comes into sight. True when the layout changes first. */
  const toShow = (a: Anchor): boolean => {
    if (phone) { setPane(isRegion(a) ? 'pdf' : 'source'); return true; }
    if (it.kind !== 'latex' || cols === 'both' || (isRegion(a) ? cols === 'pdf' : cols === 'source')) return false;
    setForce('both');
    return true;
  };
  const [sel, setSel] = useState<Picked | null>(null);
  const [noting, setNoting] = useState(false);
  const view = useRef<HTMLElement>(null);
  const [taken, setTaken] = useState(false);
  const setCompose = (c: Compose | null) => {
    setComposeNow(c); store.setComposing(!!c); setSel(null);
    if (c && over) store.setDrawer('margin');      // where the comments are out of sight, the box is brought into it
    if (!ro) keepWriting(it.project, it.item, c ? { anchor: c.anchor, quote: c.quote, text: c.text ?? '', ...(c.kind ? { kind: c.kind } : {}), ...(c.edit ? { edit: c.edit } : {}) } : null);
  };
  // the comments lose their room while one is written, as a tablet is turned upright: they slide over, and stay in sight;
  // they have it again: they are no drawer any more
  const was = useRef(over);
  useLayoutEffect(() => {
    if (was.current === over) return;
    was.current = over;
    unpick();
    if (over && compose) store.setDrawer('margin');
    else if (!over && store.state.drawer === 'margin') store.setDrawer('');
  }, [over]);
  // the menu over selected words stands at a point of the window: another size moves the words from under it, and so do
  // the two panes of a LaTeX source that turn, and the comments that take their room or leave it
  const unpick = () => setSel((x) => { if (x) getSelection()?.removeAllRanges(); return null; });
  useEffect(() => onSize(unpick), []);
  /** The words typed in the composer, kept for this tab at once (47). */
  const onWords = (text: string) => { if (!ro && compose) keepWriting(it.project, it.item, { anchor: compose.anchor, quote: compose.quote, text, ...(compose.kind ? { kind: compose.kind } : {}), ...(compose.edit ? { edit: compose.edit } : {}) }); };
  useEffect(() => {                                      // what this tab was writing here, or what a closed tab left here
    if (ro) return;
    let live = true;
    void takeWriting(it.project, it.item).then(({ w, taken: gone }) => {
      if (!live) return;
      if (w) { setComposeNow({ anchor: w.anchor, quote: w.quote, text: w.text, ...(w.kind ? { kind: w.kind } : {}), ...(w.edit ? { edit: w.edit } : {}) }); store.setComposing(true); }
      if (gone) setTaken(true);
    });
    return () => { live = false; };
  }, []);
  const point = useRef<{ x: number; y: number } | null>(null);      // where the last drawing of a region ended
  useEffect(() => {
    const up = (e: PointerEvent) => { point.current = { x: e.clientX, y: e.clientY }; };
    document.addEventListener('pointerup', up, true);
    return () => document.removeEventListener('pointerup', up, true);
  }, []);
  const now = useRef({ o, kind: it.kind });
  now.current = { o, kind: it.kind };
  const [changes, setChanges] = useState<number | null>(null), [at, setAt] = useState(0), [none, setNone] = useState('');
  const [place, setPlace] = useState<SourcePlace | null>(null);
  // beside a LaTeX source, the changes of its PDF: counted on their own, shown and hidden with the source's
  const [pdfChanges, setPdfChanges] = useState<number | null>(NO_BASE);
  const told = useRef<number | null>(null);
  const onChanges = (n: number | null, why = '') => { if (told.current !== n) setAt(0); told.current = n; setChanges(n); setNone(why); };
  useEffect(() => onStep(setAt), []);
  useEffect(() => { if (changes === 0) setAt(0); }, [pdfChanges]);  // n, p go through the PDF's changes: a new count starts them anew

  /** The anchor of a range of the item's text, or of the words of its PDF. */
  const anchorIn = (r: Range, root: HTMLElement): Anchor | null => {
    if (!root.classList.contains('pdf-pages')) return anchorOf(r, root);
    const region = selectionRegion(r), { o: cur, kind } = now.current;
    // beside a paper's source not in review, a region is the paper's PDF's: the hub finds it in the sources
    return region && kind === 'latex' && !paper && cur?.text && region.quote ? withLines(region, cur.text) : region;
  };
  const taps = useTaps({ on: phone && !ro, view, sel, setSel, writing: !!compose, anchor: anchorIn });
  useEffect(() => {                                      // a selection in the item's text offers a comment on it
    if (ro) return;
    const look = () => {
      const picked = getSelection();
      if (!picked || picked.isCollapsed || !picked.rangeCount) { setSel((x) => (x?.region || x?.part || x?.tap ? x : null)); return; }      // a region's menu, or a diagram part's, stays until a press elsewhere; what taps picked, until a tap
      const el = (n: Node | null) => (n instanceof Element ? n : n?.parentElement ?? null);
      const root = el(picked.anchorNode)?.closest<HTMLElement>('.annotatable');
      if (!root || !root.contains(picked.focusNode) || !view.current?.contains(root)) { setSel(null); return; }
      const r = picked.getRangeAt(0), anchor = anchorIn(r, root);
      if (!anchor) { setSel(null); return; }
      setSel({ anchor, ...selectedAt(r) });
    };
    const seen = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('.sel-menu, .composer, .ph-foot, .pdf-pages[data-mark]')) return;
      window.setTimeout(look);
    };
    // the handles of a phone's or a tablet's own browser select with no press or release on the page
    let settling = 0;
    const handles = () => {
      window.clearTimeout(settling);
      if ((holds('compact') || byFinger()) && !getSelection()?.isCollapsed && !document.activeElement?.closest('.composer')) settling = window.setTimeout(look, 350);
    };
    const key = (e: KeyboardEvent) => { if (e.shiftKey || e.key === 'Shift') seen(e); };
    const away = (e: MouseEvent) => { if (!(e.target as Element | null)?.closest?.('.sel-menu, .ph-foot')) setSel((x) => (x?.region || x?.part ? null : x)); };
    // a click on a part of a drawn diagram (src/diagram.ts): the same menu, on that part's words in the diagram's source
    const part = (e: Event) => {
      const d = (e as CustomEvent<DocPick>).detail, root = (e.target as Element | null)?.closest?.<HTMLElement>('.annotatable');
      if (!d || !root || !view.current?.contains(root)) return;
      const anchor = anchorOf(d.range, root);
      if (anchor) setSel({ anchor, x: d.x, y: d.y, part: true });
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('mouseup', seen);
    document.addEventListener('keyup', key);
    document.addEventListener('doc-pick', part);
    document.addEventListener('selectionchange', handles);
    return () => { window.clearTimeout(settling); document.removeEventListener('selectionchange', handles); document.removeEventListener('mouseup', seen); document.removeEventListener('keyup', key); document.removeEventListener('mousedown', away); document.removeEventListener('doc-pick', part); };
  }, []);
  useEffect(() => () => store.setComposing(false), []);

  const key = itemKey(it.project, it.item), busy = !!s.busy[key], refused = s.refused[key], n = paperList ? paperList.length : s.drafts.length;
  const said = ro ? '' : paperList ? decidedWords(it, paperList.filter((x) => !x.draft.reject).length, false, false)
    : decidedWords(it, s.drafts.filter((d) => !d.reject).length, s.drafts.some((d) => d.reject), !!it.unchecked);
  const ready = !!o && o.status === 'ready';
  const region = (r: Region) => regionDrawn(it.kind === 'latex' && !paper && o?.text ? withLines(r, o.text) : r, point.current, setSel, (a) => setCompose({ anchor: a, quote: r.quote ?? '' }));
  const pictureRegion = (r: PictureRegion) => regionDrawn(r, point.current, setSel, (a) => setCompose({ anchor: a, quote: '' }));
  const pick = (kind?: 'explain') => { if (!sel) return; setCompose({ anchor: sel.anchor, quote: quoteOf(sel.anchor), ...(kind ? { kind } : {}) }); getSelection()?.removeAllRanges(); };
  const approvePassage = (a: Anchor, text = '') => {
    store.addDraft(a, text, 'approve'); getSelection()?.removeAllRanges(); setSel(null);
    if (phone) store.notify('ok', 'This passage is approved: it waits for the Send.');      // its card is out of sight
  };
  // Alt+E and Alt+A: on the selection or the drawn region, or inside the box of a new comment on a passage
  useCommentKeys({
    explain: () => {
      if (ro) return false;
      if (sel) { pick('explain'); return true; }
      if (compose && !compose.edit && compose.anchor && compose.kind !== 'explain') {
        const typed = document.querySelector<HTMLTextAreaElement>('.composer textarea')?.value ?? compose.text ?? '';
        setCompose({ ...compose, kind: 'explain', text: typed }); return true;
      }
      return false;
    },
    approve: () => {
      if (ro) return false;
      if (sel) { approvePassage(sel.anchor); return true; }
      if (compose && !compose.edit && compose.anchor) {
        const typed = document.querySelector<HTMLTextAreaElement>('.composer textarea')?.value.trim() ?? '';
        approvePassage(compose.anchor, typed); setCompose(null); return true;
      }
      return false;
    },
  });

  const body = !o || o.status === 'loading' ? <p class="cap muted rv-loading" role="status">Reading {shortName(it.item)}…</p>
    : o.status === 'failed' && o.tooLarge ? <TooLarge it={it} o={o} store={store} />
    : o.status === 'failed' ? <Empty icon="alert" title="It cannot be shown" text={o.why ?? ''} />
    : <Body it={it} o={o} s={s} store={store} onRegion={ro ? undefined : region} onPictureRegion={ro ? undefined : pictureRegion} composing={compose && !compose.edit ? compose.anchor : phone && sel?.region ? sel.anchor : null}
      onChanges={onChanges} onPdfChanges={setPdfChanges} pdfSteps={changes === 0} onPlace={setPlace} place={place} cols={cols} tight={tight} onTurn={unpick} goto={lines} paper={paper} />;
  const file = phone && s.drawer === 'file', covered = !phone && over && s.drawer === 'margin';      // what lies under the comments' shade
  /** A PDF or a picture opens in a tab of its own from the file's view: the viewer's bar has no room for it there. */
  const newTab = (to: string) => (it.kind === 'pdf' || it.kind === 'image') && !o?.gone && <a class="ph-item" href={to} target="_blank" rel="noopener noreferrer"><Icon n="external" />Open it in a new tab</a>;
  const noDiff = it.kind !== 'outer' && <NoDiffBox />, columns = it.kind === 'latex' && <ColumnsSwitch cols={cols} />;
  if (ro) return <section class="view review" ref={view} data-project={it.project} data-item={it.item} data-kind={it.kind} data-ro="" data-ready={o?.status === 'ready' ? '' : undefined}>
    <div class="titlerow" data-line={line ? '' : undefined}>
      {back}
      {phone ? <PhoneTitle it={it} said="" store={store} /> : line ? <><CrumbLine it={it} s={s} /><span class="pill state" data-state="none">Not in review</span></> : <>
        <Crumb it={it} s={s} />
        <ItemFacts it={it} ro />
        {noDiff}
        {columns && <><span class="spacer" />{columns}</>}
      </>}
    </div>
    {line && <div class="rv-facts" data-line="">{noDiff}<span class="rv-more"><ReadOnlyMeta it={it} /></span>{columns}</div>}
    {o?.stale && <div class="line line-stale" role="status"><Icon n="alert" />This file changed since it was shown.
      <button type="button" class="btn-link" onClick={() => store.reloadOpen()}>Reload</button></div>}
    {n > 0 && <div class="line line-stale" role="status"><Icon n="alert" />This item left review. Your {plural(n, 'unsent comment')} {n === 1 ? 'is' : 'are'} kept in this browser.</div>}
    <div class="rv-body"><div class="rv-main">{body}</div></div>
    {phone && <PhoneFoot it={it} ro o={o} s={s} store={store} busy={busy} writing={false} strip={it.kind === 'latex' && <div class="ph-strip"><PaneSwitch pane={pane} onPane={setPane} /></div>} />}
    {file && <PhoneFile it={it} ro o={o} s={s} store={store} said="" more={newTab(store.api.docUrl(it.project, it.item))} />}
  </section>;

  // a paper's source not in review has no approved version: no diff
  const diff = !o?.gone && it.kind !== 'outer' && it.state !== 'evidence' && !paper
    && <DiffBox it={it} o={o} s={s} store={store} changes={changes} pdf={it.kind === 'latex' ? pdfChanges : 0} at={at} none={none} />;
  const saidPill = said && <span class="pill said" data-said={it.state === 'approved' ? (it.held ? 'held' : 'approved') : 'unsent'} title={it.note ? `Your note: ${it.note}` : undefined}>{said}</span>;
  // comments alone that wait for the Send: the button of the comments counts them too
  const counted = it.state !== 'approved' && !s.drafts.some((d) => d.reject);
  const changed = o?.gone ? <span class="pill said" data-said="gone">Deleted · waits for you</span> : paper ? <NoDiffBox /> : diff;
  const comments = <button type="button" class="btn btn-ghost btn-sm margin-btn" aria-controls="margin" aria-expanded={s.drawer === 'margin'}
    onClick={() => store.setDrawer(s.drawer === 'margin' ? '' : 'margin')}><Icon n="comment" />Comments {n}</button>;
  const decide = <span class="decide" role="group" aria-label="Your decision"><DecideButtons it={it} o={o} s={s} store={store} busy={busy} onNote={() => setNoting(true)} /></span>;
  const note = noting && it.state !== 'approved' && <NoteBox store={store} onDone={() => setNoting(false)} />;
  return <section class="view review" ref={view} data-project={it.project} data-item={it.item} data-kind={it.kind} data-ready={ready ? '' : undefined} data-diff={s.diff ? 'on' : 'off'} data-over={over ? '' : undefined} data-picking={taps.picking || undefined}>
    <div class="titlerow" data-line={line ? '' : undefined} inert={covered}>
      {back}
      {phone ? <PhoneTitle it={it} said={o?.gone ? 'Deleted · waits for you' : said} store={store} />
        : line ? <><CrumbLine it={it} s={s} /><ItemFacts it={it} ro={false} />{comments}</> : <>
        <Crumb it={it} s={s} />
        <ItemFacts it={it} ro={false} />
        {saidPill}
        {comments}
        {changed}
        <span class="spacer" />
        {decide}
      </>}
    </div>
    {/* a LaTeX source's columns stand on the line under the head, where they cost the decision no room; in a phone's
        window what these lines say is in the file's own view (ui/phone-review.tsx) */}
    {!phone && <FactsLine it={it} s={s} store={store} said={said} line={line} lead={line && <>{!counted && saidPill}{changed}</>} more={counted && saidPill} covered={covered}>{columns}</FactsLine>}
    {!phone && it.state === 'standing' && (paper
      ? <div class="rv-standing" role="note" data-paper=""><Icon n="comment" />
        <span><b>Open for your comments at any time; it waits for no approval.</b> {it.kind === 'latex' ? 'Select words in the source or on the PDF, or draw a region on a page' : 'Select words'}, then Send: the writer works each one into the paper.</span></div>
      : <div class="rv-standing" role="note"><Icon n="comment" />
        <span><b>Open for your comments at any time; it waits for no approval.</b> Select words or draw a region on a page, then Send: the writer works each comment into its section, and the PDF is built again.</span></div>)}
    {!phone && !line && note}
    {o?.stale && <div class="line line-stale" role="status"><Icon n="alert" />This file changed since it was shown.{n ? ' Your unsent comments stay.' : ''}
      <button type="button" class="btn-link" onClick={() => store.reloadOpen()}>Reload</button></div>}
    {o?.gone && <div class="line line-gone" role="status"><Icon n="trash" />{shortName(it.item)} was deleted from the worktree. What it held when you last saw it is shown, read only: Approve approves the deletion, or comment on what it held.</div>}
    {refused && <div class="refused bar" role="alert">{refused}</div>}
    {taken && <div class="line line-stale" role="status" data-what="taken"><Icon n="alert" />Your comment on this file was taken by another tab of this browser while this tab was away: add or drop it there.
      <button type="button" class="btn-link" onClick={() => setTaken(false)}>Dismiss</button></div>}
    <div class="rv-body">
      <div class="rv-main" inert={covered}>{body}</div>
      <Margin it={it} s={s} store={store} over={over} compose={compose} setCompose={setCompose} onWords={onWords} onShow={toShow} paper={host} list={paperList} here={here} />
    </div>
    {line && note}
    {line && it.state !== 'evidence' && it.state !== 'standing' && <div class="rv-foot" inert={covered}>{decide}</div>}
    {sel && !compose && !phone && <SelMenu sel={sel} kind={it.kind} onComment={() => pick()} onExplain={() => pick('explain')} onApprove={() => approvePassage(sel.anchor)} />}
    {phone && (sel && !compose
      ? <PickedFoot sel={sel} kind={it.kind} taps={taps} onComment={() => pick()} onExplain={() => pick('explain')} onApprove={() => approvePassage(sel.anchor)} />
      : <PhoneFoot it={it} ro={false} o={o} s={s} store={store} busy={busy} writing={!!compose} count={n}
        strip={(diff || it.kind === 'latex') && <div class="ph-strip">{it.kind === 'latex' && <PaneSwitch pane={pane} onPane={setPane} />}{diff}</div>} />)}
    {file && <PhoneFile it={it} ro={false} o={o} s={s} store={store} said={o?.gone ? 'Deleted · waits for you' : said} diff={diff} onWhole={() => setCompose({ anchor: null, quote: '' })} whole={paper ? 'Comment on the whole paper' : undefined}
      more={newTab(paper ? store.api.docUrl(it.project, it.item) : store.api.fileUrl(it.project, it.item))} />}
  </section>;
}

/** A region of a LaTeX item's PDF with the lines of its source where the words under it stand, when they are found. */
function withLines(r: Region, source: string): Region {
  const lines = r.quote ? texLines(source, r.quote) : null;
  return lines ? { ...r, lines } : r;
}

/** The places to draw of master's comments not sent yet: passages in the text, regions on the PDF or on the picture; and
 *  the place of the comment being written. A comment master sent is drawn nowhere, the hub keeping it for the agents;
 *  but on a paper's PDF open for comments (`standing`) the regions of those sent stay drawn (`c:<id>`) until the writer
 *  deals with them. */
function marksOf(it: Item, s: State, composing: Anchor | null, paper: Item | null): { text: TextMark[]; regions: RegionMark[]; pictures: PictureMark[] } {
  const text: TextMark[] = [], regions: RegionMark[] = [], pictures: PictureMark[] = [];
  const add = (id: string, a: Anchor | null, kind?: DraftKind) => {
    if (!a) return;
    if (isPictureRegion(a)) pictures.push({ id, anchor: a, words: anchorWords(a, it.kind), ...(kind ? { kind } : {}) });
    else if (isRegion(a)) regions.push({ id, anchor: a, words: anchorWords(a, it.kind), ...(kind ? { kind } : {}) });
    else text.push({ id, anchor: a as Passage, ...(kind ? { kind } : {}) });
  };
  // beside a paper's source not in review: the paper's comments, those sent on the PDF and on this source, and the
  // regions not sent yet, kept under the PDF's own name
  const host = paper ?? it, here = paper ? partsOf(it.item).path : '';
  if (host.state === 'standing') for (const c of host.comments ?? []) {
    const a = readAnchor(c.anchor), kind = c.kind === 'explain' || c.kind === 'approve' ? { kind: c.kind } : {};
    if (a && isRegion(a)) regions.push({ id: `c:${c.id}`, anchor: a, words: anchorWords(a, 'pdf'), sent: true, ...kind });
    else if (a && here && !isPictureRegion(a) && (a as Passage).file === here) text.push({ id: `c:${c.id}`, anchor: a as Passage, sent: true, ...kind });
  }
  for (const d of s.drafts) add(`d:${d.id}`, d.anchor, d.kind);
  if (paper) for (const d of entryOf(it.project, paper.item).list) add(`d:${d.id}`, d.anchor, d.kind);
  add('d:', composing);
  return { text, regions, pictures };
}

function Body({ it, o, s, store, onRegion, onPictureRegion, composing, onChanges, onPdfChanges, pdfSteps, onPlace, place, cols, tight, onTurn, goto, paper = null }: {
  it: Item; o: Open; s: State; store: Store; onRegion?(r: Region): void; onPictureRegion?(r: PictureRegion): void; composing: Anchor | null;
  /** The paper the file is a source of, not in review: read only, but marked with the paper's comments. */
  paper?: Item | null;
  /** The columns of a LaTeX source; `goto`: lines of the source to open it at. */
  cols: Columns; goto?: [number, number] | undefined;
  /** The window has not the room of a LaTeX source, its PDF and the comments: the two take the room there is. `onTurn`:
   *  the PDF went from beside the source to under it, or back. */
  tight: boolean; onTurn(): void;
  onChanges(n: number | null, why?: string): void; onPlace(p: SourcePlace): void; place: SourcePlace | null;
  /** Beside a LaTeX source: the PDF's changes, and whether n and p step through them (the source has none). */
  onPdfChanges(n: number | null): void; pdfSteps: boolean;
}) {
  // read only: no diff, no comment; a paper's source not in review is read so too, and takes the paper's comments
  const ro = o.ro, marking = !ro || !!paper, marks = !marking ? { text: [], regions: [], pictures: [] } : marksOf(it, s, composing, paper);
  const noPdf = !o.compiled || 'missing' in o.compiled;
  useEffect(() => { if (noPdf) onPdfChanges(NO_BASE); }, [noPdf]);      // no PDF beside it: none of its changes stay counted
  // the diff of a text shown as it is; a drawn doc compares its approved text (`before`) as drawn
  // (a new file has none: no diff that is empty, which would say that nothing changed)
  const rows = useMemo(() => (ro || (!o.base && !o.baseFrom) || o.baseFrom === 'new' ? null : parseDiff(o.diff ?? '')), [ro, o.base, o.baseFrom, o.diff]);
  // a link from one doc to another of the same folder opens it, in review or not: by its path in that folder
  const wt = worktreeOf(it.item), tree = s.trees[treeKey(it.project, wt)], docPath = docPathOf(it.item) ?? it.item;
  const files = useMemo(() => new Set([...(s.items[it.project] ?? []).filter((x) => isDocItem(x) && x.worktree === wt).map((x) => docPathOf(x.item) ?? ''), ...(tree?.files ?? []).map((f) => f.path)]),
    [s.items[it.project], tree, wt]);
  const inReview = !ro && it.state !== 'evidence' || !!s.items[it.project]?.some((x) => x.item === it.item);
  const name = shortName(it.item);
  const placed = !marking ? () => undefined : (found: Record<string, [number, number] | null>) => store.placed(found);
  const changes = ro ? undefined : onChanges;

  const viewer = viewerOf(o.kind, it.item);
  const fileHref = inReview ? store.api.fileUrl(it.project, it.item) : store.api.docUrl(it.project, it.item);
  if (viewer === 'other') return <div class="pane-scroll"><OtherView name={name} size={o.size ?? 0} /></div>;
  if (viewer === 'picture') return <div class="rv-pane rv-picture"><div class="pane-scroll">
    <PictureView o={o} name={fileName(it.item)} marks={marks.pictures} onRegion={o.gone ? undefined : onPictureRegion} diff={s.diff}
      onChanges={changes} onUnseen={ro || o.gone ? undefined : (how) => store.markUnseen(o.n, how)} say={(w) => store.notify('ok', w)} href={fileHref} />
  </div></div>;
  if (viewer === 'outer') return <div class="pane-scroll"><OuterView name={name} open={it.open ?? ''} /></div>;
  if (viewer === 'pdf') return <div class="rv-pane rv-pdf"><div class="pane-scroll">
    <PdfView bytes={o.bytes!} hash={o.hash} name={name} regions={marks.regions} onRegion={onRegion} href={fileHref} {...(it.paper ? { most: ALONE } : {})}
      onShowDiff={() => { if (!s.diff) flipDiff(store); }} onSay={(w) => store.notify('ok', w)}
      base={ro ? undefined : o.pdfBase} diff={s.diff} steps={!ro} onChanges={changes} />
  </div></div>;

  const text = o.text ?? '';
  if (viewer === 'latex') {
    const c = o.compiled, shown = !!c && !('missing' in c);
    // the hub builds the document by itself: while its PDF is not the build of the sources, the pane says so
    const says = ro ? null : buildSays(s.build, shown);
    return <Panes cols={cols} tight={tight} onTurn={onTurn}>
      <div class="rv-pane rv-src" data-view={place ? place.view.join('-') : undefined} data-at={place?.at ? place.at.join('-') : undefined} data-by={place?.by}>
        <div class="pane-scroll"><SourceView path={docPath} text={text} rows={rows} marks={marks.text} onPlaced={placed} onChanges={changes} onPlace={onPlace} steps={ro || !pdfSteps} goto={goto} fromStart={tight && cols === 'both'} /></div>
      </div>
      <div class="rv-pane rv-pdf">
        {/* over the pane, not in what scrolls: the PDF opens at the section's place, pages below its top */}
        {says && <BuildNote says={says} />}
        <div class="pane-scroll">
          {!c || 'missing' in c
            ? says ? null
            : <div class="empty-note pdf-missing">No PDF beside it: {c && 'missing' in c ? shortName(c.missing) : ''}. <button type="button" class="btn-link" onClick={() => store.reloadOpen()}>Look again</button></div>
            : <PdfView bytes={c.bytes} hash={c.hash} name={shortName(c.path)} regions={marks.regions} onRegion={onRegion} {...(cols === 'pdf' ? { most: ALONE } : {})}
              onShowDiff={() => { if (!s.diff) flipDiff(store); }} onSay={(w) => store.notify('ok', w)}
              href={ro ? store.api.docUrl(it.project, c.path) : store.api.compiledUrl(it.project, it.item)}
              base={ro ? undefined : o.pdfBase} diff={s.diff} follow={{ source: text, place, whole: c.path !== ownPdf(it.item) }} steps={!ro && pdfSteps} onChanges={ro ? undefined : onPdfChanges}
              note={!says && c.stale ? <div class="line line-stale pdf-stale" role="note"><Icon n="alert" />This PDF was built before the last change of the source.</div> : null} />}
        </div>
      </div>
    </Panes>;
  }

  // markdown: one column, the doc drawn (or, for another ending, the text as it is), its changes in place
  // a progress page (`progress/<project>/<page>.md`): its component calls are drawn, its media read from the worktree looked at
  const reports = progressProject(docPath);
  const ctx: DocContext = {
    path: docPath, files,
    assetUrl: (w) => store.api.assetUrl(it.project, it.item, w, inReview),
    routeTo: (p) => href({ view: 'item', project: it.project, item: beside(it.item, p) }),
    ...(reports ? { present: { mediaBase: store.api.mediaBase(it.project, reports), mediaUrl: (rel: string) => store.api.mediaUrl(it.project, reports, rel, wt) } } : {}),
  };
  return <div class="rv-pane rv-doc"><div class="pane-scroll">
    {viewer === 'doc'
      ? <DocView text={text} before={ro ? null : o.before ?? null} ctx={ctx} pictures={store.api.assetUrl(it.project, it.item, '', inReview)} marks={marks.text} onPlaced={placed} onChanges={changes} />
      : <SourceView path={docPath} text={text} rows={rows} marks={marks.text} onPlaced={placed} onChanges={changes} goto={goto} />}
  </div></div>;
}

/** The two panes of a LaTeX source, the source and its PDF. Whether the PDF stands beside the source or under it is the
 *  stylesheet's, by the room of the pane they share (app.css, "a LaTeX source and its PDF"); `data-stood` says how they
 *  stand, for the rules that ask, and for the two to stay so a little past the limit: an edge dragged there does not turn
 *  them to and fro. */
function Panes({ cols, tight, onTurn, children }: { cols: Columns; tight: boolean; onTurn(): void; children: [ComponentChildren, ComponentChildren] }) {
  const box = useRef<HTMLDivElement>(null), turned = useRef(onTurn);
  turned.current = onTurn;
  useLayoutEffect(() => {
    const el = box.current!, [source, pdf] = el.children;
    const look = () => {
      const a = source!.getBoundingClientRect(), b = pdf!.getBoundingClientRect(), had = el.dataset.stood;
      const now = !a.width || !b.width ? undefined : b.top >= a.bottom - 2 ? 'under' : 'beside';
      if (now === had) return;
      if (now) el.dataset.stood = now; else delete el.dataset.stood;      // one shown alone: the two begin anew
      if (had && now) turned.current();
    };
    const seen = new ResizeObserver(look);
    seen.observe(source!);
    seen.observe(pdf!);
    look();
    return () => seen.disconnect();
  }, []);
  return <div ref={box} class="rv-split" data-layout="latex" data-cols={cols} data-tight={tight ? '' : undefined}>{children}</div>;
}

/** What the hub says of the build of a LaTeX document while its PDF is not the build of its sources: one line, and
 *  under a failed build the error lines of its log, as text, scrolled when they are many. */
function BuildNote({ says }: { says: BuildSays }) {
  return <div class="pdf-build" data-state={says.state} role="status">
    <div class="line"><Icon n={says.state === 'failed' ? 'alert' : 'pdf'} />{says.text}</div>
    {says.errors.length > 0 && <pre class="build-errors" tabIndex={0} aria-label="The error lines of the build's log">{says.errors.join('\n')}</pre>}
  </div>;
}

/** A text too large to draw: its size, a new tab, and its hash read, so that it is still decided from here. */
function TooLarge({ it, o, store }: { it: Item; o: Open; store: Store }) {
  const href = o.ro ? store.api.docUrl(it.project, it.item) : store.api.fileUrl(it.project, it.item);
  return <div class="pane-scroll"><Empty icon="text" title={shortName(it.item)} text={o.why ?? ''}>
    {!o.ro && <p class="muted">Approve and Reject stand: they are bound to the bytes of this file as it is now.</p>}
    <p><a class="btn btn-secondary btn-sm" data-act="new-tab" href={href} target="_blank" rel="noopener noreferrer"><Icon n="external" />Open it in a new tab</a></p>
  </Empty></div>;
}
