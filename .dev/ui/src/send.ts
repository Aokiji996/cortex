// What waits to be sent, and how master's Send carries it. Master's comments and rejects on an item
// are kept in this browser until the Send (src/drafts.ts, one entry per item: the hash of the bytes
// they were written on, and the list); the approvals wait in the hub (`held`). A Send carries a
// project's rounds, in the order of its trees, and the hub adds every approval it holds.
//
// Everything here is plain: the storage's map in, counts, rounds and words out. The store
// (src/store-decide.ts) reads and writes the storage and makes the request.
import type { Round } from './api.ts';
import { readAnchor } from './anchor.ts';
import { drafts, itemDraftKey, itemsKept, type KeptMap } from './drafts.ts';
import { shortName } from './names.ts';
import { plural } from './text.ts';
import { projectOf, type Route } from './route.ts';
import type { Anchor, Project } from './types.ts';

/** A comment's kind: a comment (left out), `explain` (explain this passage) or `approve` (approve this passage alone). */
export type DraftKind = 'explain' | 'approve';

/** An unsent comment. `reject`: the quick reject, with no words. `lost`: its words are not in the file as it is now.
 *  `sending`: when it went to the hub in a Send whose answer has not come back. `at`: when it was written. */
export interface Draft {
  id: string; anchor: Anchor | null; text: string; kind?: DraftKind; reject?: true;
  lost?: boolean; sending?: number; at?: number;
}

/** What waits on one item: the hash of the bytes master was shown when writing (left out for an outer thing, and for a
 *  list kept by an earlier page, which is bound at the item's next open), the list, and whether a Send was refused
 *  because the file changed since. `gone`: held back until the item is in review again. */
export interface Entry { hash?: string; list: Draft[]; changed?: true; gone?: true }
export interface ItemEntry { item: string; entry: Entry }
export interface HeldBack extends ItemEntry { project: string }

/** A draft as the storage holds it, read defensively; null when it is no draft. */
function readDraft(x: unknown): Draft | null {
  const d = x as Partial<Draft> | null;
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || typeof d.text !== 'string') return null;
  const out: Draft = { id: d.id, anchor: readAnchor(d.anchor), text: d.text };
  if (d.kind === 'explain' || d.kind === 'approve') { if (out.anchor) out.kind = d.kind; else return null; }      // a kind needs a passage
  if (d.reject === true && !out.anchor && !out.text) out.reject = true;
  if (d.lost === true) out.lost = true;
  if (typeof d.sending === 'number') out.sending = d.sending;
  if (typeof d.at === 'number') out.at = d.at;
  return out;
}

/** An item's entry as the storage holds it: the shape `{hash, list}`, or a bare list kept by an earlier page (no hash). */
export function readEntry(v: unknown): Entry {
  const raw = (Array.isArray(v) ? { list: v } : v) as Partial<Entry> | null;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.list)) return { list: [] };
  const out: Entry = { list: raw.list.map(readDraft).filter((d): d is Draft => !!d) };
  if (typeof raw.hash === 'string' && raw.hash) out.hash = raw.hash;
  if (raw.changed === true) out.changed = true;
  if (raw.gone === true) out.gone = true;
  return out;
}

/** The entry of one item in this browser. */
export const entryOf = (project: string, item: string, all: KeptMap = drafts.all()): Entry => readEntry(all[itemDraftKey(project, item)]?.v);

/** Keeps an item's entry; an empty list takes it out. */
export function keepEntry(project: string, item: string, e: Entry): void {
  drafts.write(itemDraftKey(project, item), e.list.length ? e : null);
}

/** Every item of a project with something unsent, with its entry. */
export function entriesIn(project: string, all: KeptMap = drafts.all()): ItemEntry[] {
  return itemsKept(all, project).map((item) => ({ item, entry: entryOf(project, item, all) })).filter((x) => x.entry.list.length > 0);
}

/** How many of master's comments and rejects on an item wait to be sent. */
export function unsentOf(project: string, item: string, all?: KeptMap): number {
  const entry = entryOf(project, item, all);
  return entry.gone ? 0 : entry.list.length;
}

/** What waits to be sent in one project: comments (of every kind), rejects, approvals the hub holds. */
export interface Waiting { comments: number; rejects: number; approvals: number; count: number }

function countEntries(entries: readonly ItemEntry[], held: number): Waiting {
  let comments = 0, rejects = 0;
  for (const { entry } of entries) for (const d of entry.list) { if (d.reject) rejects++; else comments++; }
  return { comments, rejects, approvals: held, count: comments + rejects + held };
}

export function waitingIn(project: string, held: number, all?: KeptMap): Waiting {
  return countEntries(entriesIn(project, all).filter((x) => !x.entry.gone), held);
}

/** The words of what waits: "2 comments · 1 reject · 1 approval". */
export function waitingWords(w: Waiting): string {
  return countWords(w.comments, w.rejects, w.approvals).join(' · ') || 'nothing';
}

function countWords(comments: number, rejects: number, approvals: number): string[] {
  return ([[comments, 'comment'], [rejects, 'reject'], [approvals, 'approval']] as const).filter(([n]) => n > 0).map(([n, w]) => plural(n, w));
}

/** The words of a Send done (76): "Sent to vggt_any: 1 comment, 1 reject, 2 approvals". */
export function sentWords(project: string, comments: number, rejects: number, approvals: number): string {
  const said = countWords(comments, rejects, approvals);
  return `Sent to ${project}: ${said.length ? said.join(', ') : 'nothing new'}.`;
}

/** What this Send left in the browser, also the title of the bar's held-back list. */
export function heldBackWords(entries: readonly ItemEntry[]): string {
  if (!entries.length) return '';
  const { comments, rejects } = countEntries(entries, 0);
  const where = entries.length === 1 ? `${shortName(entries[0]!.item)}, which is` : `${plural(entries.length, 'file')} that are`;
  return `Held back: ${countWords(comments, rejects, 0).join(', ')} on ${where} no longer in review.`;
}

/** The drafts a Send takes: those not on their way in another tab's Send (marked `sending` less than `fresh` ms ago). */
export const SENDING_MS = 60_000;
export const toSend = (list: readonly Draft[], now: number): Draft[] => list.filter((d) => !d.sending || now - d.sending > SENDING_MS);

/** The rounds of a Send, one per item, in `order` (the trees', then the outer things); items not in it after, by
 *  name. A reject is a comment with no words; an explain or an approve keeps its kind. */
export function roundsOf(entries: readonly { item: string; entry: Entry; list: readonly Draft[] }[], order: readonly string[]): Round[] {
  const at = new Map(order.map((p, i) => [p, i]));
  const rank = (p: string) => at.get(p) ?? order.length;
  return entries.filter((e) => !e.entry.gone && e.list.length).sort((a, b) => rank(a.item) - rank(b.item) || (a.item < b.item ? -1 : 1)).map(({ item, entry, list }) => ({
    item, ...(entry.hash ? { hash: entry.hash } : {}),
    comments: list.map((d) => ({ ...(d.anchor ? { anchor: d.anchor } : {}), ...(d.kind ? { kind: d.kind } : {}), text: d.text })),
  }));
}

/** A comment's words as the hub keeps them: a reject reads "rejected", an empty explain "Explain this passage", an
 *  empty approve "Approve". */
export function heldText(d: Pick<Draft, 'text' | 'kind' | 'reject'>): string {
  const t = d.text.trim();
  if (d.reject) return 'rejected';
  if (!t && d.kind === 'explain') return 'Explain this passage';
  if (!t && d.kind === 'approve') return 'Approve';
  return t;
}

/** A comment's words, kind and anchor, to know a sent draft among the comments the hub holds. */
export function sentKey(text: string, kind: string | undefined, anchor: Anchor | null): string {
  return JSON.stringify([text.trim(), kind && kind !== 'comment' ? kind : '', anchor ? readAnchor(anchor) : null]);
}

/** The item a refusal of a Send names: its words start with the item's name ("c.md: changed since it was shown"). */
export function refusedItem(message: string, items: readonly string[], after = ': '): string | null {
  let best: string | null = null;
  for (const it of items) if (message.startsWith(it + after) && (!best || it.length > best.length)) best = it;
  return best;
}

/** What a Send from the page shown carries (D6): on a project's place (the project, a worktree, a file of it, a
 *  folder's grid) that project; elsewhere (the inbox, Projects, a question, the vault) every project with something
 *  waiting, higher priority first, then by name. `others`: what waits in the other projects. */
export function sendScope(projects: readonly Project[], route: Route, all: KeptMap = drafts.all()):
  { here: string; shown: { id: string; w: Waiting }[]; others: { id: string; w: Waiting }[]; heldBack: HeldBack[] } {
  const here = projectOf(route);
  const shown: { id: string; w: Waiting }[] = [], others: typeof shown = [], heldBack: HeldBack[] = [];
  for (const p of [...projects].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || (a.id < b.id ? -1 : 1))) {
    const inScope = !here || here === p.id, entries = entriesIn(p.id, all);
    if (inScope) for (const x of entries) if (x.entry.gone) heldBack.push({ project: p.id, ...x });
    const w = countEntries(entries.filter((x) => !x.entry.gone), p.held ?? 0);
    if (w.count) (inScope ? shown : others).push({ id: p.id, w });
  }
  return { here, shown, others, heldBack };
}
