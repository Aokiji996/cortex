// The margin of a review: the comment being written, and master's comments and reject not sent yet
// (kept in this browser until master's Send, src/send.ts). A comment master sent is shown nowhere on
// the page any more: the hub keeps it for the agents until it is dealt with. Every text is set as
// text. A click on a comment shows where it points.
//
// But for a paper's PDF open for comments (state `standing`): the comments master sent on it stay,
// as cards under "Sent", until the writer deals with them: whether the writer read each, and where
// the hub found it in the document's sources, a link that opens the source at those lines (or why it
// was not found).
//
// The margin of a paper's source that is not in review, and of the paper's PDF itself, lists the whole paper's comments
// (src/paper.ts): those on the PDF and those on passages of its sources, not sent and sent, each with its place ("Page 2
// · …", "main.tex · lines 14–16"). A click shows the place: in the PDF, in the source shown, or, for a passage of
// another source, that source's page at its lines.
//
// A comment card (46) says its kind (Comment, Explain, Approve), its age ("3 min ago", the date and
// time on hover), two lines of its passage with the whole on hover, and "Show the passage" when it is
// longer. It has Edit (not a reject, nor an Approve on a passage) and Remove; a Remove offers Undo
// for 6 s. Explain's box may be left empty: it is sent as "Explain this passage".
import { useEffect, useRef, useState } from 'preact/hooks';
import { anchorWords, fileLinesWords, isPictureRegion, isRegion } from '../anchor.ts';
import type { PaperDraft } from '../paper.ts';
import { grow } from '../grow.ts';
import { compositionKey } from '../keys.ts';
import { entryOf, type Draft } from '../send.ts';
import type { State, Store } from '../store.ts';
import { ago, plural } from '../text.ts';
import { docPathOf, fileName } from '../names.ts';
import { readAnchor } from '../anchor.ts';
import type { Anchor, Comment, Item, Passage, Source } from '../types.ts';
import { Icon } from './icons.tsx';
import { href, Words } from './parts.tsx';
import { PhoneHead, usePhone } from './phone.tsx';

/** What the composer is writing: a new comment on a place (or on the whole item), or an unsent one being changed.
 *  `kind`: an Explain of the passage, whose words may be left out. */
export interface Compose { anchor: Anchor | null; quote: string; edit?: string; text?: string; kind?: 'explain'; at?: string }

/** The words a comment points at, as the composer and the margin show them. */
export const quoteOf = (a: Anchor | null): string => (!a || isPictureRegion(a) ? '' : isRegion(a) ? a.quote ?? '' : a.quote);

/** A comment's kind in words. */
export const KIND_WORDS = { comment: 'Comment', explain: 'Explain', approve: 'Approve' } as const;
/** A passage longer than this is shown in two lines, with "Show the passage". */
const LONG = 140;

/** Shows the mark of an unsent comment in the drawn text, on the PDF or on the picture, for a moment. A comment on a
 *  drawn diagram is marked on the drawing (`data-comments`, src/diagram.ts) and in its source, which is out of sight:
 *  the one that is drawn is scrolled to. */
function showComment(id: string): void {
  const marks = [...document.querySelectorAll<HTMLElement>(`.review :is([data-comment="${CSS.escape(id)}"],[data-comments~="${CSS.escape(id)}"])`)];
  if (!marks.length) return;
  (marks.find((m) => m.getClientRects().length) ?? marks[0]!).scrollIntoView({ block: 'center' });
  for (const m of marks) m.classList.add('is-active');
  window.setTimeout(() => { for (const m of marks) m.classList.remove('is-active'); }, 1500);
}

function Composer({ c, kind, shown, onDone, onCancel, onWords }: { shown: boolean; c: Compose; kind: Item['kind']; onDone(text: string): void; onCancel(): void; onWords(text: string): void }) {
  const [text, setText] = useState(c.text ?? '');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const b = box.current; if (b && shown) { b.focus(); grow(b); } }, [shown]);      // also when the drawer it stands in is opened again
  const quote = quoteOf(c.anchor), explain = c.kind === 'explain';
  const add = () => { if (text.trim() || explain) onDone(text.trim()); };
  return <div class="composer" role="form" aria-label={explain ? 'Explain this passage' : 'Your comment'} data-kind={explain ? 'explain' : 'comment'}>
    <div class="cmt-where cap">{explain && <span class="cmt-kind" data-kind="explain">Explain</span>}{anchorWords(c.anchor, kind)}</div>
    {quote && <blockquote class="cmt-quote"><Words text={quote.length > LONG ? `${quote.slice(0, LONG)}…` : quote} /></blockquote>}
    <textarea ref={box} class="input" data-grow rows={3} placeholder={explain ? 'What is unclear here? (optional)' : 'Your comment'} value={text}
      onInput={(e) => { const t = (e.target as HTMLTextAreaElement).value; setText(t); onWords(t); }}
      onKeyDown={(e) => {
        if (compositionKey(e)) return;                   // an input method's Enter or Escape picks or cancels its word
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); }
        else if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
      }} />
    <div class="composer-foot">
      <button type="button" class="btn btn-primary btn-sm" disabled={!text.trim() && !explain} title="Ctrl+Enter" onClick={add}>{c.edit ? 'Save' : 'Add'}</button>
      <button type="button" class="btn btn-ghost btn-sm" title="Escape" onClick={onCancel}>Cancel</button>
      <span class="cap muted">{explain && !text.trim() ? 'Left empty, it asks: Explain this passage. ' : ''}It waits for Send the feedback.</span>
    </div>
  </div>;
}

/** Two lines of a comment's passage, the whole on hover, and "Show the passage" when it is longer. */
function Passage({ quote }: { quote: string }) {
  const [open, setOpen] = useState(false);
  if (!quote) return null;
  const long = quote.length > LONG || quote.includes('\n');
  return <>
    <blockquote class="cmt-quote" data-open={open ? '' : undefined} data-long={long ? '' : undefined} title={quote}><Words text={quote} /></blockquote>
    {long && <button type="button" class="btn-link cmt-more" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{open ? 'Show less' : 'Show the passage'}</button>}
  </>;
}

/** A comment's age, the date and time on hover. */
function Age({ at }: { at: string }) {
  if (!at) return null;
  return <time class="cmt-age muted" dateTime={at} title={new Date(at).toLocaleString()}>{ago(at)}</time>;
}

/** The words of an unsent comment, as the hub will keep them. */
function draftWords(d: Draft): string {
  if (d.reject) return 'Rejected, with no words';
  if (d.text.trim()) return d.text;
  return d.kind === 'explain' ? 'Explain this passage' : d.kind === 'approve' ? 'Approve' : '';
}

function kindOfDraft(d: Draft): 'comment' | 'explain' | 'approve' | 'reject' {
  return d.reject ? 'reject' : d.kind ?? 'comment';
}

export function Margin({ it, s, store, over, compose, setCompose, onWords, onShow, paper = null, list = null, here = '' }: {
  /** Before the place a comment points at is shown: a LaTeX source shows the pane it lies in (in a phone's window, or
   *  where one column is shown alone). True when the layout changes first. */
  onShow?(a: Anchor): boolean | void;
  /** The paper whose comments are listed whole (src/paper.ts): those not sent (`list`), and those sent on its PDF.
   *  `here`: the source shown (from the worktree's top), when it is one of the paper's. */
  paper?: Item | null; list?: PaperDraft[] | null; here?: string;
  /** The comments slide over the file (review.tsx): they are in sight only while their drawer is open. */
  over: boolean;
  it: Item; s: State; store: Store; compose: Compose | null; setCompose(c: Compose | null): void; onWords(text: string): void;
}) {
  const phone = usePhone(), open = s.drawer === 'margin';
  void s.draftsAt;
  const rows: PaperDraft[] = list ?? s.drafts.map((draft) => ({ item: it.item, draft }));
  const changedOf = (item: string) => !!entryOf(it.project, item).changed;
  const changed = rows.some((r) => changedOf(r.item));
  const whole = here ? 'Comment on the whole paper' : it.kind === 'outer' ? 'Comment on the whole thing' : it.kind === 'pdf' ? 'Comment on the whole PDF' : it.kind === 'image' ? 'Comment on the whole picture' : 'Comment on the whole doc';
  /** A passage of another source of the paper: that source's page, at its lines. */
  const goTo = (file: string, lines: [number, number]) => { if (paper) store.go({ view: 'item', project: it.project, item: `${paper.worktree}:${file}`, lines }); };
  const done = (text: string) => {
    if (!compose) return;
    if (compose.edit) store.editDraft(compose.edit, text, compose.at ? { project: it.project, item: compose.at } : undefined); else store.addDraft(compose.anchor, text, compose.kind);
    getSelection()?.removeAllRanges();
    // in a phone's window a comment on a place leads back to it, where master goes on reading
    if (phone && !compose.edit && compose.anchor) { store.setDrawer(''); store.notify('ok', 'Added: it waits for the Send.'); }
    setCompose(null);
  };
  const cancel = () => { if (phone && compose && !compose.edit && compose.anchor) store.setDrawer(''); setCompose(null); };
  /** Shows where a comment points; where the comments lie over the file, it comes back from under them first. */
  const show = (id: string, a: Anchor | null) => {
    if (!over) {
      if (a && onShow?.(a)) requestAnimationFrame(() => requestAnimationFrame(() => showComment(id)));
      else showComment(id);
      return;
    }
    if (!a) return;
    onShow?.(a);
    store.setDrawer('');
    requestAnimationFrame(() => requestAnimationFrame(() => showComment(id)));
  };
  /** A comment of the paper on a passage of a source: shown in place when it is the source shown, else that source opens. */
  const showOrGo = (id: string, a: Anchor | null) => {
    const file = a && !isRegion(a) && !isPictureRegion(a) ? (a as Passage).file : undefined;
    if (file && file !== here) { if (phone) store.setDrawer(''); goTo(file, (a as Passage).lines); return; }
    show(id, a);
  };
  return <aside class="margin" id="margin" aria-label="Comments" data-open={open ? '' : undefined}>
    {phone && <PhoneHead title="Comments" sub={fileName(it.item)} label="Back to the text" onBack={() => store.setDrawer('')} />}
    <div class="margin-head">
      {!phone && <h2 class="eyebrow">Comments</h2>}
      {!compose && <button type="button" class="btn btn-ghost btn-sm" onClick={() => setCompose({ anchor: null, quote: '' })}><Icon n="comment" />{whole}</button>}
    </div>
    {compose && <Composer key={(compose.edit ?? JSON.stringify(compose.anchor)) + (compose.kind ?? '')} c={compose} kind={it.kind} shown={open || !over} onDone={done} onCancel={cancel} onWords={onWords} />}
    {rows.length > 0 && <section class="cmt-group" data-group="unsent">
      <h3 class="cap muted">{rows.length === 1 && rows[0]!.draft.reject ? 'A reject' : plural(rows.length, 'comment')} not sent: {rows.length === 1 ? 'it waits' : 'they wait'} for Send the feedback</h3>
      {changed && <p class="cap warn-text" role="note">The file changed since these were written: look again, then Send.</p>}
      {rows.map(({ item, draft: d, file }) => {
        const k = kindOfDraft(d), q = quoteOf(d.anchor), moved = changedOf(item), at = { project: it.project, item };
        // a passage of a source of the paper names its file; a region of the paper's PDF is said as on its PDF
        const where = file && d.anchor && 'lines' in d.anchor && !('page' in d.anchor) ? fileLinesWords(file, d.anchor.lines) : anchorWords(d.anchor, item === it.item ? it.kind : 'pdf');
        const anchor = file && d.anchor && !isRegion(d.anchor) && !isPictureRegion(d.anchor) ? { ...d.anchor, file } : d.anchor;
        return <article key={d.id} class="cmt" data-draft={d.id} data-kind={k} data-lost={d.lost ? '' : undefined} data-changed={moved ? '' : undefined} data-file={file}
          onClick={() => showOrGo(`d:${d.id}`, anchor)}>
          <div class="cmt-where cap"><span class="cmt-kind" data-kind={k}>{k === 'reject' ? 'Reject' : KIND_WORDS[k]}</span>{where}
            <span class="pill cmt-pill">{moved ? 'the file changed' : 'not sent'}</span><span class="spacer" />{d.at ? <Age at={new Date(d.at).toISOString()} /> : null}</div>
          <Passage quote={q} />
          <p class="cmt-text" data-empty={!d.text.trim() ? '' : undefined}><Words text={draftWords(d)} /></p>
          {d.lost && <p class="cap warn-text">These words are not in the file as it is now.</p>}
          <div class="cmt-acts">
            {!d.reject && d.kind !== 'approve' && <button type="button" class="btn-link" onClick={(e) => { e.stopPropagation(); setCompose({ anchor: d.anchor, quote: q, edit: d.id, text: d.text, ...(d.kind === 'explain' ? { kind: 'explain' as const } : {}), ...(item !== it.item ? { at: item } : {}) }); }}>Edit</button>}
            <button type="button" class="btn-link" data-act="remove" onClick={(e) => { e.stopPropagation(); store.dropDraft(d.id, at); }}>Remove</button>
          </div>
        </article>;
      })}
    </section>}
    {(() => { const on = paper ?? it; return on.state === 'standing' && (on.comments?.length ?? 0) > 0 && <SentGroup it={on} show={showOrGo} />; })()}
    {phone && !compose && !rows.length && <p class="cap muted">{it.kind === 'image' ? 'Press Region under the picture, then tap two corners of the place' : `Tap a paragraph${it.kind === 'latex' || it.kind === 'text' ? ' or a line' : ''} to comment on it, or on the words you pick in it`}: Comment, Explain or Approve.</p>}
    {!phone && !compose && !rows.length && it.kind === 'image' && <p class="cap muted">Press Comment on a region and draw a box on the picture, or click a point: Comment, Explain (Alt+E) or Approve (Alt+A).</p>}
    {!phone && !compose && !rows.length && it.kind !== 'image' && <p class="cap muted">Select words to comment on them{it.kind === 'pdf' || it.kind === 'latex' ? ', or draw a region on the PDF' : it.kind === 'markdown' ? ', or click a part of a drawn diagram' : ''}: Comment, Explain (Alt+E) or Approve (Alt+A).</p>}
  </aside>;
}

/** The comments master sent on a paper's PDF open for comments, until the writer deals with them. */
function SentGroup({ it, show }: { it: Item; show(id: string, a: Anchor | null): void }) {
  const sent = it.comments ?? [];
  return <section class="cmt-group" data-group="sent">
    <h3 class="cap muted">{plural(sent.length, 'comment')} sent: with the writer until it works {sent.length === 1 ? 'it' : 'them'} in</h3>
    {sent.map((c) => <SentCard key={c.id} it={it} c={c} show={show} />)}
  </section>;
}

function SentCard({ it, c, show }: { it: Item; c: Comment; show(id: string, a: Anchor | null): void }) {
  const a = readAnchor(c.anchor), k = c.kind ?? 'comment';
  return <article class="cmt" data-sent={c.id} data-kind={k} data-read={c.read ? '' : undefined} data-file={a && 'file' in a ? a.file : undefined} onClick={() => show(`c:${c.id}`, a)}>
    <div class="cmt-where cap"><span class="cmt-kind" data-kind={k}>{KIND_WORDS[k]}</span>{anchorWords(a, it.kind)}
      <span class="pill cmt-pill" data-read={c.read ? '' : undefined}>{c.read ? 'read by the writer' : 'not read yet'}</span><span class="spacer" /><Age at={c.at} /></div>
    <Passage quote={quoteOf(a)} />
    <p class="cmt-text"><Words text={c.text} /></p>
    {c.source?.by !== 'master' && <SourceLine it={it} source={c.source} />}
  </article>;
}

/** Where the hub found a comment in the document's sources: a link to those lines, or why they were not found. */
function SourceLine({ it, source }: { it: Item; source: Source | undefined }) {
  // the hub is still making the SyncTeX data of that PDF: it says the place once it is made
  if (!source || (!source.file && /being (found|made)/.test(source.unresolved ?? ''))) return <p class="cap muted cmt-source" data-source="looking">Being looked for in the sources.</p>;
  if (!source.file || !source.lines) return <p class="cap cmt-source" data-source="unresolved"><Icon n="alert" />Not found in the sources: {source.unresolved ?? 'no reason given'}. The page and the words show the place.</p>;
  const [a, b] = source.lines, lines = a === b ? `line ${a}` : `lines ${a}–${b}`, shown = docPathOf(`${it.worktree}:${source.file}`) ?? source.file;
  const to = docPathOf(`${it.worktree}:${source.file}`) ? href({ view: 'item', project: it.project, item: `${it.worktree}:${source.file}`, lines: source.lines }) : '';
  const by = source.by === 'synctex' ? 'by SyncTeX' : 'by its words';
  return <p class="cap cmt-source" data-source={source.by ?? 'found'}>
    {to ? <a class="btn-link" data-act="source" href={to} onClick={(e) => e.stopPropagation()}><Icon n="text" />{shown} · {lines}</a> : <span>{shown} · {lines}</span>}
    <span class="muted"> · {by}</span></p>;
}
