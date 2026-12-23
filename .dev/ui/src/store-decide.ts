// Master's comments and decisions: the unsent comments and rejects (kept in this browser at once,
// src/send.ts), where the viewer found each again, Approve (with or without a note), Reject, and
// master's Send. The Store calls these functions; the views see only the store's `drafts` (the open
// item's list) and its methods.
//
// | Master | What happens |
// |---|---|
// | writes a comment (a comment, Explain, Approve on a passage) | kept in this browser, bound to the hash of the bytes shown; nothing reaches the hub |
// | Reject | an unsent comment with no words (the hub's quick reject), kept the same way; nothing is added when comments are unsent |
// | Approve | `approve` at once: final, held by the hub until the Send; unsent comments stay for the Send |
// | Approve with a note | the same, with the note |
// | Send | the project's rounds in the order of its trees, retried without items that left review; the hub adds its held approvals |
//
// A Send marks its drafts `sending` in the browser until its answer comes back, so a second tab never
// sends them twice; when a tab is reloaded or loses the answer meanwhile, a draft the hub holds
// (the same words, kind and anchor) is dropped and the others are unsent again.
import { ApiFailure } from './api.ts';
import { isRegion } from './anchor.ts';
import { paperOfSource } from './paper.ts';
import type { Anchor, Item, SendResult } from './types.ts';
import { forgetCommented, rememberCommented, rememberCommentedPdf } from './commented.ts';
import { itemKey } from './inbox.ts';
import { placeOrder } from './keys.ts';
import { partsOf, shortName, treeKey } from './names.ts';
import {
  entriesIn, entryOf, heldBackWords, heldText, keepEntry, refusedItem, roundsOf, sentKey, sentWords, toSend,
  type Draft, type DraftKind, type Entry, type ItemEntry,
} from './send.ts';
import type { Open } from './store-open.ts';
import type { Store } from './store.ts';

export type { Draft } from './send.ts';

/** Words for a refused decision on a row. */
export const CHANGED = 'It changed since this list was read: look at it and decide again.';
export const GONE = 'No longer in review.';

/** The unsent comments this browser keeps for an item. */
export function keptDrafts(project: string, item: string): Draft[] {
  return entryOf(project, item).list;
}

const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Keeps one item's entry, and the open item's list in the state when it is that item. */
function keepItem(store: Store, project: string, item: string, e: Entry): void {
  keepEntry(project, item, e);
  const o = store.state.open;
  if (o && o.project === project && o.item === item) store.set({ drafts: e.list, draftsAt: store.state.draftsAt + 1 });
  else store.set({ draftsAt: store.state.draftsAt + 1 });
}

/** The open item's list, kept, bound to the hash of the bytes shown. */
function keepOpen(store: Store, list: Draft[]): void {
  const o = store.state.open;
  if (!o) return;
  const had = entryOf(o.project, o.item);
  const e: Entry = { ...had, list };
  if (o.kind !== 'outer' && o.hash) e.hash = o.hash;
  keepItem(store, o.project, o.item, e);
}

/** The paper the open file is a source of, when it is not in review (src/paper.ts): its comments are the paper's. */
export function paperOfOpen(store: Store, o: Open | null = store.state.open): Item | null {
  if (!o || !o.ro) return null;
  const pdf = o.compiled && 'path' in o.compiled ? o.compiled.path : undefined;
  return paperOfSource(store.state.items[o.project] ?? [], o.item, pdf);
}

/** A new unsent comment on the open item: on a passage or a region (`anchor`), or on the whole item. `kind`: Explain or
 *  Approve on a passage. An Approve on a passage already approved unsent is not added twice. On a paper's source that is
 *  not in review, a region of the PDF beside it and a comment on the whole are the paper's PDF's, bound to the PDF shown
 *  (or, with none shown, to the PDF as the hub lists it). */
export function addDraft(store: Store, anchor: Anchor | null, text: string, kind?: DraftKind): void {
  if (kind && !anchor) return;
  const o = store.state.open, paper = paperOfOpen(store);
  if (o && paper && (!anchor || isRegion(anchor))) {
    const e = entryOf(o.project, paper.item), list = e.list.filter((d) => !d.reject);
    if (kind === 'approve' && list.some((d) => d.kind === 'approve' && JSON.stringify(d.anchor) === JSON.stringify(anchor))) return;
    const hash = o.compiled && 'hash' in o.compiled && o.compiled.path === paper.item ? o.compiled.hash : paper.hash;
    keepItem(store, o.project, paper.item, { ...e, ...(hash ? { hash } : {}), list: [...list, { id: newId(), anchor, text, ...(kind ? { kind } : {}), at: Date.now() }] });
    return;
  }
  const list = store.state.drafts.filter((d) => !d.reject);      // words written go back with them: the empty reject goes
  if (kind === 'approve' && list.some((d) => d.kind === 'approve' && JSON.stringify(d.anchor) === JSON.stringify(anchor))) return;
  keepOpen(store, [...list, { id: newId(), anchor, text, ...(kind ? { kind } : {}), at: Date.now() }]);
}

/** Changes the words of an unsent comment of the open item, or of the item `at` names (a paper's comment kept under its
 *  PDF or another of its sources). */
export function editDraft(store: Store, id: string, text: string, at?: { project: string; item: string }): void {
  const o = store.state.open;
  if (!at || (o && o.project === at.project && o.item === at.item)) { keepOpen(store, store.state.drafts.map((d) => (d.id === id ? { ...d, text } : d))); return; }
  const e = entryOf(at.project, at.item);
  keepItem(store, at.project, at.item, { ...e, list: e.list.map((d) => (d.id === id ? { ...d, text } : d)) });
}

/** Removes an unsent comment or reject of an item (the open one when `item` is left out); the notice offers Undo for
 *  6 s, which puts it back where it stood. */
export function dropDraft(store: Store, id: string, at?: { project: string; item: string }): void {
  const o = store.state.open, where = at ?? (o ? { project: o.project, item: o.item } : null);
  if (!where) return;
  const e = entryOf(where.project, where.item), i = e.list.findIndex((d) => d.id === id);
  if (i < 0) return;
  const gone = e.list[i]!;
  keepItem(store, where.project, where.item, { ...e, list: e.list.filter((d) => d.id !== id) });
  store.notify('ok', gone.reject ? 'Reject removed.' : 'Comment removed.', {
    label: 'Undo', run: () => {
      const now = entryOf(where.project, where.item);
      if (now.list.some((d) => d.id === id)) return;
      const list = [...now.list];
      list.splice(Math.min(i, list.length), 0, gone);
      keepItem(store, where.project, where.item, { ...now, ...(now.hash || !e.hash ? {} : { hash: e.hash }), list });
    },
  });
}

/** Drop the whole held-back entry. Undo keeps any words added meanwhile, still bound to the original bytes. */
export function dropHeldBack(store: Store, project: string, item: string): void {
  const entry = entryOf(project, item);
  if (!entry.gone) return;
  keepItem(store, project, item, { list: [] });
  const what = entry.list.length > 1 ? 'Comments' : entry.list[0]?.reject ? 'Reject' : 'Comment';
  store.notify('ok', `${what} removed.`, {
    label: 'Undo', run: () => {
      const now = entryOf(project, item);
      const added = now.list.filter((d) => !entry.list.some((old) => old.id === d.id));
      keepItem(store, project, item, { ...entry, list: [...entry.list, ...added] });
    },
  });
}

/** Only a fresh list tells us an item is back. Keep the original hash until master looks again. */
export function backInReview(store: Store, project: string, rows: readonly Item[]): void {
  for (const { item, entry } of entriesIn(project)) {
    if (!entry.gone || !rows.some((x) => x.item === item)) continue;
    const { gone: _gone, ...rest } = entry;
    keepItem(store, project, item, rest);
  }
}

/** Where the viewer found each unsent passage in the file as it is drawn now: its lines are taken anew, and one whose
 *  words are not there is marked lost. */
export function placed(store: Store, found: Record<string, [number, number] | null>): void {
  let changed = false;
  const list = store.state.drafts.map((d) => {
    if (!(d.id in found) || !d.anchor || !('lines' in d.anchor) || 'page' in d.anchor) return d;
    const at = found[d.id];
    if (!at) { if (d.lost) return d; changed = true; return { ...d, lost: true }; }
    if (!d.lost && d.anchor.lines[0] === at[0] && d.anchor.lines[1] === at[1]) return d;
    changed = true;
    const { lost: _lost, ...rest } = d;
    return { ...rest, anchor: { ...d.anchor, lines: at } };
  });
  if (changed) keepOpen(store, list);
}

/** The open item was read and shown as it is now: what master keeps unsent on it is bound to those bytes, and a Send
 *  refused because the file changed may go again (master looked again). */
export function bindDrafts(store: Store): void {
  const o = store.state.open;
  if (!o || (o.ro && !paperOfOpen(store, o)) || o.status !== 'ready' || o.stale) return;      // a paper's source not in review takes comments too
  const e = entryOf(o.project, o.item);
  if (!e.list.length || e.gone) return;
  const hash = o.kind === 'outer' ? undefined : o.hash;
  if (e.hash === hash && !e.changed) return;
  const next: Entry = { list: e.list, ...(hash ? { hash } : {}) };
  keepItem(store, o.project, o.item, next);
}

/** The words of a refused decision on the open item. */
function refusalWords(f: ApiFailure): string {
  if (f.code === 'changed') return 'The file changed since it was shown: reload it, look again, then decide.';
  if (f.status === 404) return GONE;
  return f.message;
}

/** Drafts that went to the hub in a Send whose answer did not come back: those the hub holds as comments of their
 *  item are dropped, the others are unsent again. Waits for the project's items to be read, and, unless `now`, for a
 *  Send of the project still on its way. */
export function settleSent(store: Store, project?: string, now = false): void {
  const p = project ?? store.state.open?.project;
  if (!p || (!now && store.state.sendBusy[p])) return;
  const rows = store.state.items[p];
  if (!rows) return;
  let gone = 0;
  for (const { item, entry } of entriesIn(p)) {
    if (!entry.list.some((d) => d.sending)) continue;
    const row = rows.find((x) => x.item === item);
    // a paper's source not in review: the hub keeps its comments on the paper's PDF, each anchor naming the source
    const paper = row ? null : paperOfSource(rows, item), file = partsOf(item).path;
    const kept = row?.comments ?? (paper?.comments ?? []).filter((c) => (c.anchor as { file?: unknown } | undefined)?.file === file)
      .map((c) => { const { file: _f, ...a } = c.anchor as Record<string, unknown>; return { ...c, anchor: a }; });
    const held = new Set(kept.map((c) => sentKey(c.text, c.kind, (c.anchor ?? null) as Anchor | null)));
    const left = entry.list.filter((d) => !(d.sending && held.has(sentKey(heldText(d), d.kind, d.anchor)))).map(({ sending: _s, ...d }) => d);
    gone += entry.list.length - left.length;
    keepItem(store, p, item, { ...entry, list: left });
  }
  if (gone) store.notify('ok', gone === 1 ? 'The comment sent before had reached the hub.' : `The ${gone} comments sent before had reached the hub.`);
}

/** A refused round was not written. Clear only this Send's marks, keeping edits made while it was on its way. */
function releaseRound(store: Store, project: string, item: string, ids: Set<string>, gone = false): Entry {
  const entry = entryOf(project, item);
  const list = entry.list.map((d) => {
    if (!ids.has(d.id)) return d;
    const { sending: _sending, ...rest } = d;
    return rest;
  });
  const next: Entry = { ...entry, list, ...(gone ? { gone: true } : {}) };
  keepItem(store, project, item, next);
  return next;
}

/** Master's Send of one project: every waiting round together, with the approvals the hub holds.
 *  `asItStands`: sent while a comment is being written in this tab, without it. `say` tells what came of it (the
 *  notice, by default). True when it was sent. */
export async function sendProject(store: Store, project: string, asItStands = false,
  say: (tone: 'ok' | 'err', text: string) => void = (tone, text) => store.notify(tone, text)): Promise<boolean> {
  if (store.state.sendBusy[project]) return false;
  const o = store.state.open;
  if (!asItStands && store.state.composing && o && o.project === project) {
    store.set({ sendAsIs: project });
    say('ok', `A comment is being written on ${shortName(o.item)}: it is not part of this Send. Press Send as it stands to send the rest.`);
    return false;
  }
  const now = Date.now(), held = store.state.projects.find((p) => p.id === project)?.held ?? 0;
  const entries = entriesIn(project).filter((x) => !x.entry.gone).map((x) => ({ ...x, list: toSend(x.entry.list, now) })).filter((x) => x.list.length);
  const unbound = entries.find((x) => !x.entry.hash && store.state.items[project]?.find((it) => it.item === x.item)?.kind !== 'outer');
  if (unbound) {
    keepItem(store, project, unbound.item, { ...unbound.entry, changed: true });
    say('err', `${shortName(unbound.item)} changed since your comment was written: open it, look again, then Send.`);
    return false;
  }
  if (!entries.length && !held) { say('ok', `Nothing waits to be sent in ${project}.`); return false; }
  const order = placeOrder(store.state.items[project] ?? [], (wt) => store.state.trees[treeKey(project, wt)]?.files ?? []);
  let pending = entries.map((x) => ({ ...x, ids: new Set(x.list.map((d) => d.id)) }));
  const heldBack: ItemEntry[] = [];
  const report = (tone: 'ok' | 'err', text: string) => say(tone, heldBack.length ? `${text} ${heldBackWords(heldBack)}` : text);
  // marked as on their way, until the answer comes back: another tab sends none of them meanwhile
  for (const x of pending) keepItem(store, project, x.item, { ...x.entry, list: x.entry.list.map((d) => (x.ids.has(d.id) ? { ...d, sending: now } : d)) });
  store.set({ sendBusy: { ...store.state.sendBusy, [project]: true }, sendAsIs: '' });
  store.refuse(`send:${project}`, null);
  try {
    let res: SendResult;
    for (;;) {
      const rounds = roundsOf(pending, order);
      try {
        res = await store.api.send(project, rounds.length ? { rounds } : {});
        break;
      } catch (e) {
        // A refusal writes nothing. Retry the same Send with just the missing round taken out.
        if (!(e instanceof ApiFailure) || e.code !== 'not_found') throw e;
        const item = refusedItem(e.message, pending.map((x) => x.item), ' is not in review');
        const missing = pending.find((x) => x.item === item);
        if (!missing) throw e;
        const entry = releaseRound(store, project, missing.item, missing.ids, true);
        if (entry.list.length) heldBack.push({ item: missing.item, entry });
        pending = pending.filter((x) => x !== missing);
        if (!pending.length && !held) {
          report('ok', `Nothing was sent to ${project}.`);
          return false;
        }
      }
    }
    for (const { item, ids } of pending) {
      const e = entryOf(project, item);
      keepItem(store, project, item, { ...e, list: e.list.filter((d) => !ids.has(d.id)) });
    }
    // every approval the hub held went with it: the bar says so before the projects are read again
    store.set({ projects: store.state.projects.map((p) => (p.id === project && p.held ? { ...p, held: 0 } : p)) });
    for (const x of pending) void keepCommented(store, project, x.item, x.entry.hash);
    const rejects = pending.reduce((n, x) => n + x.list.filter((d) => d.reject).length, 0);
    report('ok', sentWords(project, Math.max(0, (res?.comments ?? 0) - rejects), rejects, res?.approvals ?? 0));
    store.want('inbox', `items:${project}`, 'projects', `worktrees:${project}`);
    return true;
  } catch (e) {
    const f = e instanceof ApiFailure ? e : new ApiFailure(0, 'internal', String(e));
    if (f.code === 'unreachable') {
      // the Send may have reached the hub before its answer was lost: the items' comments say which
      report('err', f.message);
      unbusy(store, project);
      await store.read(`items:${project}`);
      settleSent(store, project, true);
      store.want('projects', 'inbox');
      return false;
    }
    for (const { item, ids } of pending) releaseRound(store, project, item, ids);
    if (f.code === 'invalid' && !pending.length) {        // the approvals counted had gone with another tab's Send meanwhile
      report('ok', `Nothing waits to be sent in ${project}.`);
      store.want('projects');
      return false;
    }
    const which = refusedItem(f.message, pending.map((x) => x.item));
    if (which && f.code === 'changed') {
      keepItem(store, project, which, { ...entryOf(project, which), changed: true });
      report('err', `${shortName(which)} changed since your comment was written: open it, look again, then Send.`);
    } else report('err', f.message);
    store.refuse(`send:${project}`, f.message);
    store.want('projects', `items:${project}`);
    return false;
  } finally {
    unbusy(store, project);
  }
}

/** After a Send of comments on a text never approved: keeps the text master was shown, so the item's next round is
 *  compared with it (src/compare.ts). The open review's text when it is the one commented on, else the file read again,
 *  kept only when its hash is still the one the comments were bound to. A paper's PDF open for comments keeps its bytes
 *  so (src/commented.ts), whether or not it was ever approved: what changes after is shown "since your comments". */
async function keepCommented(store: Store, project: string, item: string, hash: string | undefined): Promise<void> {
  const row = store.state.items[project]?.find((x) => x.item === item);
  if (hash && row?.state === 'standing' && row.kind === 'pdf') {
    const o = store.state.open;
    if (o && o.project === project && o.item === item && !o.ro && o.hash === hash && o.bytes) { await rememberCommentedPdf(project, item, o.bytes, hash); return; }
    try {
      const f = await store.api.fileBytes(project, item);
      if (f.hash === hash) await rememberCommentedPdf(project, item, f.bytes, hash);
    } catch { /* the file is gone or the hub away: nothing is kept */ }
    return;
  }
  if (!hash || !row || row.base || row.gone || (row.kind !== 'markdown' && row.kind !== 'latex' && row.kind !== 'text')) return;
  const o = store.state.open;
  if (o && o.project === project && o.item === item && !o.ro && o.hash === hash && o.text !== undefined) { await rememberCommented(project, item, o.text, hash); return; }
  try {
    const f = await store.api.fileBytes(project, item);
    if (f.hash === hash && f.bytes.byteLength <= 5 * 1024 * 1024) await rememberCommented(project, item, new TextDecoder('utf-8').decode(f.bytes), hash);
  } catch { /* the file is gone or the hub away: nothing is kept, and the next round is compared with the merge base */ }
}

function unbusy(store: Store, project: string): void {
  if (!store.state.sendBusy[project]) return;
  const b = { ...store.state.sendBusy };
  delete b[project];
  store.set({ sendBusy: b });
}

/** Approves the open item as master read it: at once and final, held by the hub until the Send. Its unsent comments
 *  stay for the Send (an empty reject goes: the approval answers it). `note`: master's note, a small change the agent
 *  makes with no new review. `back` (the button): then goes back to the list and says so; `stay` (the key a): leaves the
 *  place and the words to the caller. */
export async function approveOpen(store: Store, then: 'back' | 'stay' = 'back', note?: string): Promise<boolean> {
  const o = store.state.open;
  if (!o || o.ro) return false;
  return decideOpen(store, o, then, note);
}

/** The quick reject of the open item: an unsent comment with no words, waiting for the Send. With comments unsent,
 *  nothing is added: they send it back. `then` as for approveOpen. */
export async function rejectOpen(store: Store, then: 'back' | 'stay' = 'back'): Promise<boolean> {
  const o = store.state.open;
  if (!o || o.ro || store.state.busy[itemKey(o.project, o.item)]) return false;
  if (!store.state.drafts.length) keepOpen(store, [{ id: newId(), anchor: null, text: '', reject: true, at: Date.now() }]);
  if (then === 'stay') return true;
  store.notify('ok', `${shortName(o.item)}: rejected · waits for Send.`);
  store.goBack();
  return true;
}

/** The quick reject from a list's row: bound to the hash the row shows; the row stays, saying it waits for Send. */
export function rejectRow(store: Store, project: string, item: string, hash: string | undefined): void {
  const e = entryOf(project, item);
  if (e.list.length) return;
  keepItem(store, project, item, { list: [{ id: newId(), anchor: null, text: '', reject: true, at: Date.now() }], ...(hash ? { hash } : {}) });
}

/** An approval drops the empty reject of the item, if one waits: the approval answers it. */
export function dropReject(store: Store, project: string, item: string): void {
  const e = entryOf(project, item);
  if (e.list.some((d) => d.reject)) keepItem(store, project, item, { ...e, list: e.list.filter((d) => !d.reject) });
}

async function decideOpen(store: Store, o: Open, then: 'back' | 'stay', note?: string): Promise<boolean> {
  const key = itemKey(o.project, o.item), hash = o.kind === 'outer' ? undefined : o.hash;
  if (store.state.busy[key]) return false;
  store.busyOn(key, true);
  store.refuse(key, null);
  try {
    // a latex item names the PDF master was shown beside it: the hub keeps that one to compare the next build with
    await store.api.approve(o.project, o.item, hash, o.kind === 'latex' ? (o.compiled && 'hash' in o.compiled ? o.compiled.hash : 'none') : undefined, note);
    dropReject(store, o.project, o.item);
    void forgetCommented(o.project, o.item);
    heldOne(store, o.project);
    store.want('inbox', `items:${o.project}`, 'projects', `worktrees:${o.project}`);
    if (then === 'stay') return true;
    store.setComposing(false);                             // the note is given: the keys are the page's again as the notice is said, not once the note's box is taken down
    store.notify('ok', approvedWords(o.item, entryOf(o.project, o.item).list.length, !!note));
    store.goBack();
    return true;
  } catch (e) {
    const f = e instanceof ApiFailure ? e : new ApiFailure(0, 'internal', String(e));
    if (f.code === 'unreachable') store.notify('err', f.message);
    else {
      store.refuse(key, refusalWords(f));
      const now = store.state.open;
      if (f.code === 'changed' && now && now.n === o.n) store.set({ open: { ...now, stale: true } });
    }
    return false;
  } finally {
    store.busyOn(key, false);
  }
}

/** One more approval waits for the Send: the bar counts it before the projects are read again. */
export function heldOne(store: Store, project: string): void {
  store.set({ projects: store.state.projects.map((p) => (p.id === project ? { ...p, held: (p.held ?? 0) + 1 } : p)) });
}

/** The words after an approval: it waits for the Send, with the comments that go with it. */
export function approvedWords(item: string, comments: number, note: boolean): string {
  const what = note ? `${shortName(item)} was approved with a note` : `${shortName(item)} was approved`;
  if (comments) return `${what}; ${comments === 1 ? 'its comment goes' : `its ${comments} comments go`} with the Send.`;
  return `${what}: not sent yet.`;
}
