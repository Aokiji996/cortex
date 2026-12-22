// The margin of a review: the comment being written, and master's comments and reject not sent yet
// (kept in this browser until master's Send, src/send.ts). A comment master sent is shown nowhere on
// the page any more: the hub keeps it for the agents until it is dealt with. Every text is set as
// text. A click on a comment shows where it points.
//
// A comment card (46) says its kind (Comment, Explain, Approve), its age ("3 min ago", the date and
// time on hover), two lines of its passage with the whole on hover, and "Show the passage" when it is
// longer. It has Edit (not a reject, nor an Approve on a passage) and Remove; a Remove offers Undo
// for 6 s. Explain's box may be left empty: it is sent as "Explain this passage".
import { useEffect, useRef, useState } from 'preact/hooks';
import { anchorWords, isPictureRegion, isRegion } from '../anchor.ts';
import { grow } from '../grow.ts';
import { compositionKey } from '../keys.ts';
import { entryOf, type Draft } from '../send.ts';
import type { State, Store } from '../store.ts';
import { ago, plural } from '../text.ts';
import type { Anchor, Item } from '../types.ts';
import { Icon } from './icons.tsx';
import { Words } from './parts.tsx';

/** What the composer is writing: a new comment on a place (or on the whole item), or an unsent one being changed.
 *  `kind`: an Explain of the passage, whose words may be left out. */
export interface Compose { anchor: Anchor | null; quote: string; edit?: string; text?: string; kind?: 'explain' }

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

function Composer({ c, kind, onDone, onCancel, onWords }: { c: Compose; kind: Item['kind']; onDone(text: string): void; onCancel(): void; onWords(text: string): void }) {
  const [text, setText] = useState(c.text ?? '');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const b = box.current; if (b) { b.focus(); grow(b); } }, []);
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

export function Margin({ it, s, store, compose, setCompose, onWords }: {
  it: Item; s: State; store: Store; compose: Compose | null; setCompose(c: Compose | null): void; onWords(text: string): void;
}) {
  const unsent = s.drafts;
  void s.draftsAt;
  const changed = unsent.length > 0 && !!entryOf(it.project, it.item).changed;
  const whole = it.kind === 'outer' ? 'Comment on the whole thing' : it.kind === 'pdf' ? 'Comment on the whole PDF' : it.kind === 'image' ? 'Comment on the whole picture' : 'Comment on the whole doc';
  const done = (text: string) => {
    if (!compose) return;
    if (compose.edit) store.editDraft(compose.edit, text); else store.addDraft(compose.anchor, text, compose.kind);
    getSelection()?.removeAllRanges();
    setCompose(null);
  };
  return <aside class="margin" id="margin" aria-label="Comments" data-open={s.drawer === 'margin' ? '' : undefined}>
    <div class="margin-head">
      <h2 class="eyebrow">Comments</h2>
      {!compose && <button type="button" class="btn btn-ghost btn-sm" onClick={() => setCompose({ anchor: null, quote: '' })}><Icon n="comment" />{whole}</button>}
    </div>
    {compose && <Composer key={(compose.edit ?? JSON.stringify(compose.anchor)) + (compose.kind ?? '')} c={compose} kind={it.kind} onDone={done} onCancel={() => setCompose(null)} onWords={onWords} />}
    {unsent.length > 0 && <section class="cmt-group" data-group="unsent">
      <h3 class="cap muted">{unsent.length === 1 && unsent[0]!.reject ? 'A reject' : plural(unsent.length, 'comment')} not sent: {unsent.length === 1 ? 'it waits' : 'they wait'} for Send the feedback</h3>
      {changed && <p class="cap warn-text" role="note">The file changed since these were written: look again, then Send.</p>}
      {unsent.map((d) => {
        const k = kindOfDraft(d), q = quoteOf(d.anchor);
        return <article key={d.id} class="cmt" data-draft={d.id} data-kind={k} data-lost={d.lost ? '' : undefined} data-changed={changed ? '' : undefined} onClick={() => showComment(`d:${d.id}`)}>
          <div class="cmt-where cap"><span class="cmt-kind" data-kind={k}>{k === 'reject' ? 'Reject' : KIND_WORDS[k]}</span>{anchorWords(d.anchor, it.kind)}
            <span class="pill cmt-pill">{changed ? 'the file changed' : 'not sent'}</span><span class="spacer" />{d.at ? <Age at={new Date(d.at).toISOString()} /> : null}</div>
          <Passage quote={q} />
          <p class="cmt-text" data-empty={!d.text.trim() ? '' : undefined}><Words text={draftWords(d)} /></p>
          {d.lost && <p class="cap warn-text">These words are not in the file as it is now.</p>}
          <div class="cmt-acts">
            {!d.reject && d.kind !== 'approve' && <button type="button" class="btn-link" onClick={(e) => { e.stopPropagation(); setCompose({ anchor: d.anchor, quote: q, edit: d.id, text: d.text, ...(d.kind === 'explain' ? { kind: 'explain' as const } : {}) }); }}>Edit</button>}
            <button type="button" class="btn-link" data-act="remove" onClick={(e) => { e.stopPropagation(); store.dropDraft(d.id); }}>Remove</button>
          </div>
        </article>;
      })}
    </section>}
    {!compose && !unsent.length && it.kind === 'image' && <p class="cap muted">Press Comment on a region and draw a box on the picture, or click a point: Comment, Explain (Alt+E) or Approve (Alt+A).</p>}
    {!compose && !unsent.length && it.kind !== 'image' && <p class="cap muted">Select words to comment on them{it.kind === 'pdf' || it.kind === 'latex' ? ', or draw a region on the PDF' : it.kind === 'markdown' ? ', or click a part of a drawn diagram' : ''}: Comment, Explain (Alt+E) or Approve (Alt+A).</p>}
  </aside>;
}
