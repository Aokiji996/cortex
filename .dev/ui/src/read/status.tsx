// What master says of a paper: its Status (No read, Reading or Read), its Rate and its Interest. They stand in the
// paper's note in the vault, on the lines Obsidian's status widget writes. The papers service reads them there, writes
// the one line a press sets (`POST …/items/<key>/status`), keeps them itself while a paper has no note, and tells every
// page, so that the Library's list, a paper's page, the graph and Obsidian show one state. In the list the status is a
// box to pick from, on a paper's page three buttons. What master pressed shows at once and is taken back when the
// service refuses it: when the note says something else by then, or is not as the template makes it. A papers service
// that keeps none of them answers papers without: nothing is shown then.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Store } from '../store.ts';
import { problem } from './api.ts';
import { ReadStatus, readApi } from './common.tsx';
import { RATE_WORDS, RATES, STATUSES, STATUS_WORDS } from './data.ts';
import type { Own, Paper, Status } from './types.ts';

/** The mark as a small round sign: an empty ring, a ring with its middle, a full disc. */
export function StatusSign({ status }: { status: Status }) {
  return <svg class="status-sign" data-status={status} viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.75" />{status === 'reading' && <circle class="status-sign-mid" cx="6" cy="6" r="2.25" />}
  </svg>;
}

/** One of the three things master says of a paper, and the press that sets it. */
function useOwn<F extends keyof Own>(store: Store, paper: Paper, field: F, none: Own[F]): [Own[F], (to: Own[F]) => void] {
  const kept = paper[field] as Own[F] | undefined;
  const [want, setWant] = useState<Own[F] | null>(null), now = want ?? kept ?? none, last = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => { if (want === kept) setWant(null); }, [want, kept]);
  return [now, (to) => {
    if (to === now) return;
    setWant(to);
    // one press after another: each says what the page showed when it was made
    last.current = last.current.then(() => readApi(store).setOwn(paper.key, field, to, now)).catch((e: unknown) => {
      setWant(null);
      store.notify('err', `${paper.title || paper.key} is not marked: ${problem(e)}`);
    });
  }];
}

/** Where what master says of the paper stands, as the tip of what sets it. */
const place = (paper: Paper): string => (paper.vault_note ? `Kept in its note in the vault: ${paper.vault_note.path}` : 'It has no note in the vault yet: kept here, and written into the note once it is there');

export function StatusBox({ store, paper }: { store: Store; paper: Paper }) {
  const [now, set] = useOwn(store, paper, 'status', 'no read');
  if (!paper.status) return null;
  return <label class="status-box" data-status={now} title={place(paper)}><StatusSign status={now} />
    <select tabIndex={-1} data-read-row-link="" aria-label={`Have you read ${paper.title || paper.key}`} value={now} onChange={(e) => set(e.currentTarget.value as Status)}>
      {STATUSES.map((s) => <option key={s} value={s}>{STATUS_WORDS[s]}</option>)}
    </select></label>;
}

export function StatusButtons({ store, paper }: { store: Store; paper: Paper }) {
  const [now, set] = useOwn(store, paper, 'status', 'no read');
  if (!paper.status) return null;
  return <><div class="status-buttons" role="group" aria-label="Have you read this paper" title={place(paper)}>
    {STATUSES.map((s) => <button type="button" key={s} data-status={s} aria-pressed={now === s} onClick={() => set(s)}><StatusSign status={s} />{STATUS_WORDS[s]}</button>)}
  </div>
    {paper.vault_note?.problem && <ReadStatus>Status, Rate and Interest cannot be set here: its note in the vault, {paper.vault_note.path}, {paper.vault_note.problem}.</ReadStatus>}</>;
}

/** Master's rate of a paper or interest in it: 1 to 10 as the widget's stars, or none. */
export function RateBox({ store, paper, field }: { store: Store; paper: Paper; field: 'rate' | 'interesting_rate' }) {
  const [now, set] = useOwn(store, paper, field, 0);
  return <label class="status-box" data-status={now ? undefined : 'no read'} title={place(paper)}>
    <select aria-label={RATE_WORDS[field]} value={String(now)} onChange={(e) => set(Number(e.currentTarget.value))}>
      <option value="0">Not set</option>{RATES.map((n) => <option key={n} value={String(n)}>{n} of 10</option>)}
    </select></label>;
}
