// The deciding keys: a approves and r rejects the review shown, s sends the feedback. a and r are the
// buttons' own: bound to the hash of the bytes shown, so content that changed since is refused and the
// page stays. After a or r the page opens the next item of the project that waits for master, as the
// old page did; the buttons still go back to the list. s is the top bar's Send the feedback, on any
// page: the project shown, or every project (src/send.ts `sendScope`).
// src/ui/keys.tsx calls `decideKey` and `sendKey`.
import { itemKey } from './inbox.ts';
import { docPathOf, shortName, treeKey, worktreeOf } from './names.ts';
import { decideWhy, nextWaiting, nothingLeft, placeOrder, waits, type Shown } from './keys.ts';
import { sendScope, unsentOf } from './send.ts';
import { approvedWords } from './store-decide.ts';
import { filesOf } from './store-open.ts';
import type { Store } from './store.ts';
import { kindOfPath } from './tree.ts';

/** What the item shown is, for a decision key. */
export function shown(store: Store, project: string, item: string): Shown {
  const s = store.state, it = s.items[project]?.find((x) => x.item === item);
  const o = s.open && s.open.project === project && s.open.item === item ? s.open : null;
  const status = (st: string | undefined): Shown['status'] => (st === 'loading' || st === 'ready' || st === 'failed' ? st : 'none');
  // a text too large to draw stands decided from its hash, as its buttons do
  if (it) return { item, kind: it.kind, state: it.state, ro: false, status: o && !o.ro ? (o.tooLarge && o.hash ? 'ready' : status(o.status)) : 'none' };
  // evidence takes master's comments where it can become an item: in a worktree, never in the merged docs
  const evidence = !!worktreeOf(item) && !!filesOf(store, project, item).find((f) => f.path === docPathOf(item))?.evidence;
  return { item, kind: kindOfPath(item) ?? 'markdown', state: evidence ? 'evidence' : 'needs_review', ro: true, status: o ? status(o.status) : 'none' };
}

/** a, r on the review shown. True when the key is one of them. */
export function decideKey(store: Store, k: string): boolean {
  if (k === 'a' || k === 'r') { void decideByKey(store, k === 'a' ? 'approve' : 'reject'); return true; }
  return false;
}

/** a, r: the decision of the buttons on the item shown; then the next item of the project that waits, unless the decision
 *  was refused or master went elsewhere meanwhile. A press while a decision is on its way is dropped without a word. */
async function decideByKey(store: Store, kind: 'approve' | 'reject'): Promise<void> {
  const s = store.state, r = s.route;
  if (r.view !== 'item') return;
  const why = decideWhy(kind, { ...shown(store, r.project, r.item), item: shortName(r.item) }, s.drafts.length);      // named as every other word names it
  if (why) { store.notify('ok', why); return; }
  const o = s.open, unseen = kind === 'approve' && o && o.project === r.project && o.item === r.item ? o.unseen : undefined;
  if (unseen) {                                         // a picture master could not see is approved by the button alone
    const name = shortName(r.item).slice(shortName(r.item).lastIndexOf('/') + 1);
    store.notify('ok', unseen === 'undrawn' ? `${name} could not be drawn: approve it with the button, unseen, or send it back.`
      : `${name} is drawn as one flat colour: approve it with the button, as drawn, or send it back.`);
    return;
  }
  if (s.busy[itemKey(r.project, r.item)]) return;
  if (!(await (kind === 'approve' ? store.approveOpen('stay') : store.rejectOpen('stay')))) return;      // refused: the bar says why
  const done = kind === 'approve' ? approvedWords(r.item, unsentOf(r.project, r.item), false) : `${shortName(r.item)}: rejected · waits for Send.`;
  if (!sameItem(store, r.project, r.item)) { store.notify('ok', done); return; }      // master went elsewhere
  await store.read(`items:${r.project}`);                // the item just decided, and any other decided meanwhile, read as they are now
  const items = store.state.items[r.project] ?? [];
  if (!sameItem(store, r.project, r.item)) { store.notify('ok', done); return; }
  const next = nextWaiting(placeOrder(items, (wt) => store.state.trees[treeKey(r.project, wt)]?.files ?? []), (p) => waits(items.find((x) => x.item === p), unsentOf(r.project, p)), r.item, 1);
  if (next) { store.notify('ok', done); store.go({ view: 'item', project: r.project, item: next }); }
  else store.notify('ok', `${done} ${nothingLeft(r.project)}`);
}

/** Whether the page still shows that item. */
function sameItem(store: Store, project: string, item: string): boolean {
  const now = store.state.route;
  return now.view === 'item' && now.project === project && now.item === item;
}

/** s: Send the feedback, as the top bar's button: the project shown, or every project with something waiting, higher
 *  priority first. A press while a Send is on its way is dropped without a word. */
export function sendKey(store: Store): void {
  const st = store.state;
  const { here, shown } = sendScope(st.projects, st.route);
  if (shown.some((x) => st.sendBusy[x.id])) return;
  if (!shown.length) { store.notify('ok', here ? `Nothing waits to be sent in ${here}.` : 'Nothing waits to be sent here.'); return; }
  void store.sendFeedback(shown.map((x) => x.id), st.sendAsIs !== '' && shown.some((x) => x.id === st.sendAsIs));
}
