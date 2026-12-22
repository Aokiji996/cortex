// The page's keys: the one keydown listener of the page, what each key does where master is, and
// the list of keys (? or the settings' Keys row). Which press reads as which key, the guards, the
// order j, k, [ and ] walk and the words a key says when it cannot act are src/keys.ts.
//
// A press is asked first of the views that take keys of their own, then of the features' keys
// (src/keyreg.ts), then of the page's own keys below. a, r and s are src/keys-decide.ts's. A key held
// down acts once where acting twice would decide, send, flip or go up twice; the moving keys repeat.
import { COLUMNS, keepColumns, keptColumns, nextColumns } from '../columns.ts';
import { useEffect } from 'preact/hooks';
import { zoomOpen } from '../changes.ts';
import { decideKey, sendKey, shown } from '../keys-decide.ts';
import { shortName, treeKey, worktreeOf } from '../names.ts';
import { unsentOf } from '../send.ts';
import { compositionKey, KEYS, neighbour, nextWaiting, nothingLeft, ONCE, onlyLeft, pageKey, placeOrder, treeFiles, waits } from '../keys.ts';
import { ReadKeys } from '../read/entries.tsx';
import { passKey } from '../keyreg.ts';
import type { Store } from '../store.ts';
import { diffKey } from './review.tsx';

/** The one keydown listener of the page, and a click outside the list of keys or the settings closing it. */
export function useKeys(store: Store): void {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as Element | null;
      const field = !!target?.closest?.('input, textarea, select, [contenteditable]');
      const card = !!target?.closest?.('.qcard');
      if (compositionKey(e) && (field || card)) return;         // an input method typing in a box: its own
      const st = store.state, k = pageKey(e);
      if (k === 'Escape' && st.drawer && !field) { store.setDrawer(''); e.preventDefault(); return; }      // a drawer closes first
      const went = passKey({ key: k, alt: e.altKey, shift: e.shiftKey, repeat: e.repeat, event: e }, {
        key: k, mod: e.ctrlKey || e.altKey || e.metaKey, field, card, pop: !!st.pop,
        writing: st.composing || !!document.querySelector('.composer'), marking: !!document.querySelector('.pdf-pages[data-mark]'),
      }, e.ctrlKey || e.metaKey, (p) => act(p.key, p.repeat, store));
      if (went === 'none') return;
      if (went === 'close-list') store.setPop('');
      else if (went === 'toggle-list') store.setPop(st.pop === 'keys' ? '' : 'keys');
      e.preventDefault();
    };
    const down = (e: MouseEvent) => { if (store.state.pop && !(e.target as Element | null)?.closest?.('.pop-wrap')) store.setPop(''); };
    document.addEventListener('keydown', key);
    document.addEventListener('mousedown', down);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', down); };
  }, [store]);
}

/** Does what a key does where master is. True when the key was taken (its default is then prevented). */
export function act(k: string, again: boolean, store: Store): boolean {
  const s = store.state, r = s.route;
  if (ONCE.has(k) && again) return k === 'u' || r.view === 'item';      // held down: taken, and nothing more done
  if (k === 'u') { up(store); return true; }
  if (k === 's') { sendKey(store); return true; }       // Send the feedback, on any page
  if (r.view === 'project') {
    if (k === 'j' || k === 'k') { stepWaiting(store, r.project, '', k === 'j' ? 1 : -1); return true; }
    if (k === ']' || k === '[') { stepFile(store, r.project, '', '', k === ']' ? 1 : -1); return true; }
    return false;
  }
  if (r.view === 'worktree') {
    if (k === 'j' || k === 'k') { stepWorktree(store, r.project, r.worktree, k === 'j' ? 1 : -1); return true; }
    if (k === ']' || k === '[') { stepFile(store, r.project, r.worktree, '', k === ']' ? 1 : -1); return true; }
    return false;
  }
  if (r.view !== 'item') return false;
  const it = shown(store, r.project, r.item);
  if (k === 'j' || k === 'k') { stepWaiting(store, r.project, r.item, k === 'j' ? 1 : -1); return true; }
  if (k === ']' || k === '[') { stepFile(store, r.project, worktreeOf(r.item), r.item, k === ']' ? 1 : -1); return true; }
  if (it.kind === 'code' && 'arhnpf'.includes(k)) { store.notify('ok', 'Code is reviewed in VS Code.'); return true; }
  if (decideKey(store, k)) return true;
  if (k === 'l') {                                       // a LaTeX source's columns: both, the source alone, the PDF alone
    if (it.kind !== 'latex') return false;
    const next = nextColumns(keptColumns());
    keepColumns(next);
    store.notify('ok', COLUMNS.find(([c]) => c === next)![2] + '.');
    return true;
  }
  if (k === 'h' || k === 'n' || k === 'p' || k === 'f') { diffKey(store, k); return true; }
  if (k === '+' || k === '=' || k === '-' || k === '0' || k === '1') {
    const z = zoomOpen();
    if (!z) return false;
    if (!z.ready()) { store.notify('ok', document.querySelector('.view.review .imgview') ? 'The picture is still being read, or cannot be drawn.' : 'The PDF is still being read.'); return true; }
    if (k === '0') z.fit(); else if (k === '1') z.own(); else z.by(k === '-' ? -1 : 1);
    return true;
  }
  return false;
}

/** u: up one level: a file to its worktree's page (a file of the merged docs to its project), a worktree or a folder's
 *  grid to its project; a question to the inbox master came from, else to its project; a project, Projects or the vault
 *  to the inbox; a file of the vault to the vault; on the inbox, words. */
function up(store: Store): void {
  const s = store.state, r = s.route;
  if (r.view === 'item') { const wt = worktreeOf(r.item); store.go(wt ? { view: 'worktree', project: r.project, worktree: wt } : { view: 'project', project: r.project }); }
  else if (r.view === 'worktree' || r.view === 'grid') store.go({ view: 'project', project: r.project });
  else if (r.view === 'question') {
    const q = s.inbox.find((x) => x.type === 'question' && x.question.id === r.id);
    const project = q && q.type === 'question' ? q.question.project : '';
    store.go(s.back.view === 'inbox' ? s.back : project ? { view: 'project', project } : { view: 'inbox' });
  } else if (r.view === 'vault' && r.path) store.go({ view: 'vault' });
  else if (r.view === 'progress' && r.page) store.go({ view: 'progress' });
  else if (r.view === 'project' || r.view === 'projects' || r.view === 'vault' || r.view === 'progress') store.go({ view: 'inbox' });
  else store.notify('ok', 'The inbox is the top of the page.');
}

const filesOf = (store: Store, project: string) => (wt: string) => store.state.trees[treeKey(project, wt)]?.files ?? [];

/** j, k: the next or previous item of the project that waits for master, worktree by worktree in each tree's order,
 *  around the ends. */
function stepWaiting(store: Store, project: string, current: string, by: 1 | -1): void {
  const s = store.state, items = s.items[project] ?? [];
  const next = nextWaiting(placeOrder(items, filesOf(store, project)), (p) => waits(items.find((x) => x.item === p), unsentOf(project, p)), current, by);
  if (next) { store.go({ view: 'item', project, item: next }); return; }
  store.notify('ok', waits(items.find((x) => x.item === current), unsentOf(project, current)) ? onlyLeft(shortName(current), project) : nothingLeft(project));
}

/** j, k on a worktree's page: the worktree's first or last item that waits for master, in its tree's order. */
function stepWorktree(store: Store, project: string, worktree: string, by: 1 | -1): void {
  const s = store.state, items = (s.items[project] ?? []).filter((x) => x.worktree === worktree);
  const next = nextWaiting(placeOrder(items, filesOf(store, project)), (p) => waits(items.find((x) => x.item === p), unsentOf(project, p)), '', by);
  if (next) store.go({ view: 'item', project, item: next });
  else store.notify('ok', `Nothing of the worktree ${worktree} is left to decide.`);
}

/** ], [: the next or previous file of one tree (a worktree's, or with '' the merged docs'), in review or not; nothing at
 *  the ends. From a place that is no file of it (`current` ''), its first or last file. */
function stepFile(store: Store, project: string, worktree: string, current: string, by: 1 | -1): void {
  const s = store.state, next = neighbour(treeFiles(filesOf(store, project)(worktree), s.items[project] ?? [], worktree), current, by);
  if (next) store.go({ view: 'item', project, item: next });
}

/** The list of keys, in the middle of the page; Esc or a click outside closes it. */
export function KeysList() {
  return <div class="pop-wrap keys-wrap"><div class="keys" role="dialog" aria-label="Keys">
    <h2 class="eyebrow">Keys</h2>
    <dl>{KEYS.map((row) => <div key={row.shown}><dt><kbd>{row.shown}</kbd></dt><dd>{row.what}</dd></div>)}</dl>
    <ReadKeys />
    <p class="cap muted">After a or r the page opens the next item of this project that waits for you. A key held down acts once.
      No key acts while you type, while a comment is being written, or while this list is open. In a question card, its letters and
      numbers choose its options. Esc or a click outside closes this list.</p>
  </div></div>;
}
