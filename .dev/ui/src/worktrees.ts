// A project's worktrees as the page reads them (`GET /v1/projects/{id}/worktrees`): what each one
// says in words (its holder, what waits, what its holder has not read), and the races. Worktrees
// that share an OpenSpec change name are a race: several agents work the same change, one worktree
// each, and master compares them and says which one stays. Pure: no state, no request.
import { clientName } from './inbox.ts';
import { docPathOf } from './names.ts';
import { ago, plural } from './text.ts';
import type { Item, Worktree } from './types.ts';

/** A race: the OpenSpec change names its worktrees share, and the worktrees, by name. */
export interface Race { changes: string[]; worktrees: Worktree[] }

const byName = (a: Worktree, b: Worktree): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The worktrees in their races, and the ones that race with none (`single`), each part by name. Two worktrees race
 *  when they name the same OpenSpec change; a worktree that shares one change with one worktree and another change with
 *  a second stands with both in one race, which names every change two of its worktrees share. */
export function racesOf(worktrees: readonly Worktree[]): { races: Race[]; single: Worktree[] } {
  const group = new Map<string, string>();                 // a worktree's name → the name that stands for its race
  const find = (n: string): string => { const up = group.get(n) ?? n; if (up === n) return n; const top = find(up); group.set(n, top); return top; };
  const first = new Map<string, string>();                 // a change's name → the first worktree that names it
  const shared = new Set<string>();
  for (const w of [...worktrees].sort(byName)) {
    for (const change of w.openspec ?? []) {
      const had = first.get(change);
      if (had === undefined) { first.set(change, w.name); continue; }
      if (had === w.name) continue;
      shared.add(change);
      const a = find(had), b = find(w.name);
      if (a !== b) group.set(b, a);
    }
  }
  const members = new Map<string, Worktree[]>();
  for (const w of worktrees) { const top = find(w.name); members.set(top, [...(members.get(top) ?? []), w]); }
  const races: Race[] = [], single: Worktree[] = [];
  for (const list of members.values()) {
    if (list.length < 2) { single.push(...list); continue; }
    const changes = [...new Set(list.flatMap((w) => w.openspec ?? []))].filter((c) => shared.has(c)).sort();
    races.push({ changes, worktrees: [...list].sort(byName) });
  }
  races.sort((a, b) => ((a.changes[0] ?? '') < (b.changes[0] ?? '') ? -1 : 1));
  return { races, single: single.sort(byName) };
}

/** Who holds a worktree, in words: "Codex · since 3 min ago", or "Nobody holds it". */
export function holderWords(w: Pick<Worktree, 'holder'>, now: number = Date.now()): string {
  const h = w.holder;
  if (!h) return 'Nobody holds it';
  const since = h.since ? ago(h.since, now) : '';
  return `${clientName(h.client)}${since ? ` · since ${since}` : ''}`;
}

/** What master sent about a worktree and its holder has not read, in words: "2 things you sent are not read by Codex
 *  yet · since 5 min ago"; with no holder, "… wait for an agent to take it". '' when nothing is unread. */
export function unreadWords(w: Pick<Worktree, 'holder' | 'unread' | 'unread_since'>, now: number = Date.now()): string {
  if (!w.unread) return '';
  const what = `${plural(w.unread, 'thing')} you sent`, since = w.unread_since ? ` · since ${ago(w.unread_since, now)}` : '';
  if (!w.holder) return `${what} wait${w.unread === 1 ? 's' : ''} for an agent to take it${since}`;
  return `${what} ${w.unread === 1 ? 'is' : 'are'} not read by ${clientName(w.holder.client)} yet${since}`;
}

/** A worktree's items by state, in words: "3 to review, 1 commented, 2 approved"; "nothing in review" for none. */
export function countWords(w: Pick<Worktree, 'waits' | 'commented' | 'approved'>): string {
  const parts = [w.waits ? `${w.waits} to review` : '', w.commented ? `${w.commented} commented` : '', w.approved ? `${w.approved} approved` : ''].filter(Boolean);
  return parts.join(', ') || 'nothing in review';
}

/** The first seven signs of a commit, as git shows one. */
export const shortHead = (head: string): string => head.slice(0, 7);

/** The documents of a worktree that belong to one OpenSpec change (`openspec/changes/<change>/…`), each with its path
 *  inside the change: what a race lists side by side. In the order of their paths. */
export function changeFiles(items: readonly Item[], worktree: string, change: string): { item: Item; path: string }[] {
  const head = `changes/${change}/`, out: { item: Item; path: string }[] = [];
  for (const it of items) {
    const doc = it.worktree === worktree ? docPathOf(it.item) : null;
    if (doc?.startsWith(head)) out.push({ item: it, path: doc.slice(head.length) });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
