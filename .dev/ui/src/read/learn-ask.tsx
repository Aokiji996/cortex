// Ask on a line of a finished chapter in Learn: master selects words of a merged chapter and asks about that passage.
// The question goes to the project's coordinator as one line through the hub; the coordinator has it answered in the
// chapter at that line, and the answer comes back as a change of the chapter, in review. Nothing is answered here, and
// there is no chat.
//
// | Master | What happens |
// |---|---|
// | selects words of a chapter | a menu with one button, Ask (Alt+E); a formula is taken whole, as its source (src/passage.ts) |
// | Ask | a box with the words quoted and a field for the question, which may be left empty ("Explain this passage") |
// | Send question (Ctrl+Enter) | one line for the coordinator: the chapter's file, the lines, the words quoted and the question. The hub keeps no line: when no coordinator is reached, the box stays open with what master typed and says so |
//
// A chapter that waits in review in a worktree is asked on there, with a comment on the line (the hub's own review):
// Learn says so and leads to that review. What was sent from this tab is counted under the chapter until its change
// shows in review.
import { useEffect, useRef, useState } from 'preact/hooks';
import { anchorWords } from '../anchor.ts';
import { grow } from '../grow.ts';
import { compositionKey } from '../keys.ts';
import { byFinger, rootZoom } from '../layout.ts';
import { anchorOf } from '../passage.ts';
import type { Store } from '../store.ts';
import type { Item, Passage } from '../types.ts';
import { Words } from '../ui/parts.tsx';
import { selectedAt } from '../ui/selmenu.tsx';
import { noCoordinator, problem } from './api.ts';
import { forgetAsked, markAsked, useAsked } from './asked.ts';
import { readApi } from './common.tsx';
import { askLine, notSentWords } from './coordinator.ts';
import { LIBRARY } from './data.ts';
import { ASK_IN_REVIEW, ASK_PLACEHOLDER, ASK_TITLE, askSentWords, MAKE_LESSONS, NO_COORDINATOR, reviewHref } from './learn-levels.ts';
import type { Coordinator } from './types.ts';
import { useViewKeys } from './viewkeys.ts';

/** Words selected in the chapter: their passage, and where on the screen they start. */
interface Picked { anchor: Passage; x: number; y: number; finger?: boolean }

/** A passage longer than this is cut in the box; its whole stands in the title. */
const LONG = 220;

/** The keys the tab remembers the questions sent on a chapter by: `ask:<path>:<n>`. */
const sentHead = (path: string): string => `ask:${path}:`;

function AskBox({ picked, busy, error, onSend, onCancel }: { picked: Passage; busy: boolean; error: string; onSend(text: string): void; onCancel(): void }) {
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const b = box.current; if (b) { b.focus(); grow(b); } }, []);
  const quote = picked.quote;
  return <div class="composer learn-ask-box" role="form" aria-label="Your question" data-kind="explain">
    <div class="cmt-where cap"><span class="cmt-kind" data-kind="explain">Ask</span>{anchorWords(picked, 'markdown')}</div>
    {quote && <blockquote class="cmt-quote" title={quote}><Words text={quote.length > LONG ? `${quote.slice(0, LONG)}…` : quote} /></blockquote>}
    <textarea ref={box} class="input" data-grow rows={2} placeholder={ASK_PLACEHOLDER} aria-label="Your question" value={text}
      onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
      onKeyDown={(e) => {
        if (compositionKey(e)) return;                   // an input method's Enter or Escape picks or cancels its word
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSend(text.trim()); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
      }} />
    <div class="composer-foot">
      <button type="button" class="btn btn-primary btn-sm" data-act="ask-send" title="Ctrl+Enter" disabled={busy} onClick={() => onSend(text.trim())}>Send question</button>
      <button type="button" class="btn btn-ghost btn-sm" data-act="ask-cancel" title="Escape" disabled={busy} onClick={onCancel}>Cancel</button>
      <span class="cap muted">It goes to the coordinator at once.</span>
    </div>
    {error && <p class="read-problem" role="alert" data-ask-error="">{error}</p>}
  </div>;
}

/** Ask on a chapter shown in Learn. `there`: the hub lists the library project; `path`: the chapter's place from the
 *  `openspec` folder; `item`: its item in a worktree while a change of it waits there; `coordinator`: the project's, null
 *  until it is read; `body`: the drawn chapter; `after`: where the focus goes when the box closes. */
export function ChapterAsk({ store, there, path, item, coordinator, body, after }: {
  store: Store; there: boolean; path: string; item: Item | undefined; coordinator: Pick<Coordinator, 'terminal'> | null;
  body(): HTMLElement | null; after?(): void;
}) {
  const [sel, setSel] = useState<Picked | null>(null);
  const [asking, setAsking] = useState<Passage | null>(null);
  const [busy, work] = useState(false), [error, fail] = useState(''), lock = useRef(false);
  const waits = item?.state === 'needs_review' || item?.state === 'commented';
  const none = !!coordinator && !coordinator.terminal;
  const can = there && !waits && !none;
  const now = useRef({ body, can });
  now.current = { body, can };
  useEffect(() => { setSel(null); setAsking(null); fail(''); }, [path]);
  useEffect(() => {                                      // a selection in the chapter's text offers Ask on it
    const seen = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('.sel-menu, .composer')) return;
      window.setTimeout(() => {
        const picked = getSelection(), root = now.current.body();
        if (!now.current.can || !root || !picked || picked.isCollapsed || !picked.rangeCount || !root.contains(picked.anchorNode) || !root.contains(picked.focusNode)) { setSel(null); return; }
        const r = picked.getRangeAt(0), anchor = anchorOf(r, root);
        if (!anchor) { setSel(null); return; }
        setSel({ anchor, ...selectedAt(r) });
      });
    };
    let settling = 0;                                    // a finger selects with the browser's handles: no press or release comes
    const handles = () => {
      window.clearTimeout(settling);
      if (byFinger() && !getSelection()?.isCollapsed && !document.activeElement?.closest('.composer')) settling = window.setTimeout(() => seen(new Event('selectionchange')), 350);
    };
    const key = (e: KeyboardEvent) => { if (e.shiftKey || e.key === 'Shift') seen(e); };
    const away = (e: MouseEvent) => { if (!(e.target as Element | null)?.closest?.('.sel-menu')) setSel(null); };
    document.addEventListener('mousedown', away);
    document.addEventListener('mouseup', seen);
    document.addEventListener('keyup', key);
    document.addEventListener('selectionchange', handles);
    return () => { window.clearTimeout(settling); document.removeEventListener('selectionchange', handles); document.removeEventListener('mouseup', seen); document.removeEventListener('keyup', key); document.removeEventListener('mousedown', away); };
  }, []);
  const ask = () => { if (!sel) return; setAsking(sel.anchor); setSel(null); fail(''); getSelection()?.removeAllRanges(); };
  const close = () => { setAsking(null); fail(''); after?.(); };
  const send = async (text: string) => {
    if (!asking || !can || lock.current) return;
    lock.current = true; work(true); fail('');
    try {
      await readApi(store).tell(LIBRARY, askLine(path, asking.lines, asking.quote, text));
      markAsked(`${sentHead(path)}${Date.now()}`, text || 'Explain this passage');
      store.notify('ok', 'Your question was sent to the coordinator.');
      close();
    } catch (e) { fail(notSentWords(noCoordinator(e), problem(e))); }     // the box stays, with what master typed
    finally { lock.current = false; work(false); }
  };
  // Alt+E on the selected words, as the menu's button
  useViewKeys((p) => {
    if (!p.alt || !(p.key.toLowerCase() === 'e' || p.event?.code === 'KeyE') || !sel || asking) return false;
    if (!p.repeat) ask();
    return true;
  });

  const asked = useAsked(), mine = Object.keys(asked).filter((k) => k.startsWith(sentHead(path)));
  // the answer shows as the chapter's change in review: what was sent is counted no longer
  const shown = waits && mine.length > 0 ? mine.join('\n') : '';
  useEffect(() => { if (shown) forgetAsked(...shown.split('\n')); }, [shown]);
  const off = !there ? MAKE_LESSONS : waits ? ASK_IN_REVIEW : none ? NO_COORDINATOR : '';
  const z = rootZoom();
  return <div class="learn-asks" data-ask={can ? 'on' : 'off'}>
    {off && <p class="cap muted" data-ask-off="">{off}{waits && item && <>{' '}<a href={reviewHref(LIBRARY, item.item)}>Open its review</a></>}</p>}
    {asking && <AskBox key={JSON.stringify(asking)} picked={asking} busy={busy} error={error} onSend={(text) => void send(text)} onCancel={close} />}
    {!waits && mine.length > 0 && <p class="cap muted" data-questions-sent={mine.length}>{askSentWords(mine.length)}</p>}
    {sel && !asking && <div class="sel-menu learn-sel-menu" role="toolbar" aria-label="The selected text"
      style={`left:${Math.max(8, Math.min(window.innerWidth / z - 120, sel.x / z))}px;top:${Math.max(8, Math.min(window.innerHeight / z - (sel.finger ? 64 : 48), sel.y / z + (sel.finger ? 30 : -44)))}px`}>
      <button type="button" class="btn btn-ghost" data-act="sel-ask" onMouseDown={(e) => e.preventDefault()} onClick={ask} title={`${ASK_TITLE}  (Alt+E)`}>Ask</button>
    </div>}
  </div>;
}
