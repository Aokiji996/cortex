// Master's decision in a review's head (2, R5, R7): Reject (an unsent comment with no words, waiting
// for the Send; offered while nothing is unsent and the item is not approved), Approve (final at once,
// held by the hub until the Send; "Approve with n comments" leaves them waiting for the Send as
// comments), and Approve with a note (the one way to give a note: a small change the agent makes with
// no new review). The Send is the top bar's (ui/send.tsx). Each decision is bound to the hash of the
// bytes shown (src/store-decide.ts). The note's box (`NoteBox`) opens under the head.
import { useEffect, useRef, useState } from 'preact/hooks';
import { grow } from '../grow.ts';
import { noCheckStands } from '../facts.ts';
import { compositionKey } from '../keys.ts';
import type { Open, State, Store } from '../store.ts';
import { plural } from '../text.ts';
import type { Item } from '../types.ts';
import { Icon } from './icons.tsx';

/** The longest note the hub takes. */
export const NOTE_MAX = 2000;

export function DecideButtons({ it, o, s, store, busy, onNote }: { it: Item; o: Open | null; s: State; store: Store; busy: boolean; onNote(): void }) {
  if (it.state === 'evidence' || it.state === 'standing') return null;      // read and commented on, never decided on (a paper's PDF: until it is put in review)
  const comments = s.drafts.filter((d) => !d.reject).length, rejected = s.drafts.some((d) => d.reject);
  // a text too large to draw is decided all the same: its hash was read
  const ready = !!o && (o.status === 'ready' || (!!o.tooLarge && !!o.hash)), can = ready && (it.kind === 'outer' || !!o?.hash), approved = it.state === 'approved';
  const why = !o || o.status === 'loading' ? 'Wait until it is shown' : !ready && o.status === 'failed' ? 'It cannot be read now' : '';
  const plain = o?.gone ? 'Approve the deletion' : o?.unseen === 'undrawn' ? 'Approve unseen' : o?.unseen === 'flat' ? 'Approve as drawn' : noCheckStands(it) ? 'Approve without a check' : 'Approve';
  const unseen = o?.unseen === 'undrawn' ? 'Approve the picture as it stands, though the page could not draw it: the key a does not'
    : o?.unseen === 'flat' ? 'Approve the picture as it stands, drawn as one flat colour: the key a does not' : '';
  return <>
    {!s.drafts.length && !approved && <button type="button" class="btn btn-secondary btn-sm" data-act="reject" disabled={!can || busy}
      title={why || 'Send it back to the agent as rejected, with no words: it waits for the Send  (r)'}
      onClick={() => void store.rejectOpen()}><Icon n="x" />Reject</button>}
    {!approved && <button type="button" class="btn btn-secondary btn-sm" data-act="approve-note" disabled={!can || busy}
      title={why || 'Approve it and ask for a small change that needs no new review, such as merging the Discussion'}
      onClick={onNote} aria-label="Approve with a note"><Icon n="check" /><span class="note-long">Approve with a note</span><span class="note-short">With a note</span></button>}
    <button type="button" class="btn btn-primary btn-sm" data-act="approve" disabled={!can || busy || approved}
      data-unseen={o?.unseen}
      title={why || (approved ? 'Approved already' : unseen ? unseen : o?.gone ? 'Approve the deletion of this file: final at once, told at the Send  (a)' : comments ? 'Approve it as it is shown; the comments go with the Send, and it comes back to you once they are worked in  (a)'
        : rejected ? 'Approve it as it is shown; the reject waiting for the Send goes  (a)' : 'Approve it as it is shown: final at once, told at the Send  (a)')}
      onClick={() => void store.approveOpen()}><Icon n="check" />{comments ? `Approve with ${plural(comments, 'comment')}` : plain}</button>
  </>;
}

/** The box of an approval's note, under the head: 1 to 2,000 characters; Ctrl+Enter approves with it, Escape closes it. */
export function NoteBox({ store, onDone }: { store: Store; onDone(): void }) {
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); store.setComposing(true); return () => store.setComposing(false); }, []);
  const t = text.trim(), ok = t.length > 0 && t.length <= NOTE_MAX;
  const go = async () => { if (ok && await store.approveOpen('back', t)) onDone(); };
  return <div class="note-box" role="form" aria-label="Approve with a note">
    <label class="cap" for="noteText"><b>Approve with a note.</b> The agent makes this small change and it needs no new review.</label>
    <textarea id="noteText" ref={box} class="input" data-grow rows={2} maxLength={NOTE_MAX} value={text}
      placeholder="The small change you ask for, such as: merge the Discussion into the plan"
      onInput={(e) => { setText((e.target as HTMLTextAreaElement).value); grow(e.target as HTMLTextAreaElement); }}
      onKeyDown={(e) => {
        if (compositionKey(e)) return;
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); }
        else if (e.key === 'Escape') { e.preventDefault(); onDone(); }
      }} />
    <div class="composer-foot">
      <button type="button" class="btn btn-primary btn-sm" data-act="approve-with-note" disabled={!ok} title="Ctrl+Enter" onClick={() => void go()}><Icon n="check" />Approve with this note</button>
      <button type="button" class="btn btn-ghost btn-sm" title="Escape" onClick={onDone}>Cancel</button>
      {t.length > NOTE_MAX && <span class="cap warn-text">{t.length} characters: a note holds at most {NOTE_MAX}.</span>}
    </div>
  </div>;
}

/** What the head says of the decision on the item: held for the Send, a note, the comments and reject waiting. '' when
 *  nothing is to be said. `unchecked`: the hub recorded the approval as made without a check. */
export function decidedWords(it: Item, unsentComments: number, rejected: boolean, unchecked: boolean): string {
  if (it.state === 'approved') {
    const what = it.note ? 'Approved with a note' : unchecked ? 'Approved without a check' : 'Approved';
    if (it.held && unsentComments) return `${what} · ${plural(unsentComments, 'comment')} go${unsentComments === 1 ? 'es' : ''} with the Send: it comes back to you once ${unsentComments === 1 ? 'it is' : 'they are'} worked in`;
    if (it.held) return `${what} · not sent yet`;
    if (unsentComments) return `${what} · ${plural(unsentComments, 'comment')} wait${unsentComments === 1 ? 's' : ''} for the Send`;
    if (it.note) return it.note_done ? `${what} · changed as your note asked` : `${what} · the agent makes the change your note asks`;
    return '';
  }
  if (rejected) return 'Rejected · waits for Send';
  if (unsentComments) return `${plural(unsentComments, 'comment')} wait${unsentComments === 1 ? 's' : ''} for Send`;
  return '';
}
