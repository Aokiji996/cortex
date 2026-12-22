// The rows the read views add to the page's inbox, besides the hub's: the Console's (a task waiting for master's
// decision, a task that failed, a task the coordinator could not be told of, and, while master's away switch is on, a
// task done since it was turned on). They are counted in the side menu's inbox and the page's title (src/ui/app.tsx);
// Notify does not send them. A source adds its rows with `addReadRows`: the Console's come from read/follow-jobs.ts,
// which follows the library project from the page's start (`followReadRows(store)`).
import type { State } from '../store.ts';

/** One row of the read views' own: its key (stable while it stands), its project, its words and where it leads (`#/…`). */
export interface ReadRow { key: string; project: string; words: string; href: string }

const sources = new Set<(s: State) => readonly ReadRow[]>();

/** A source's rows of the inbox, read from the state each time; answers how to take them away. */
export function addReadRows(rows: (s: State) => readonly ReadRow[]): () => void {
  sources.add(rows);
  return () => { sources.delete(rows); };
}

/** The read views' own rows as the state shows them now. */
export function readRows(s: State): ReadRow[] {
  const out: ReadRow[] = [];
  for (const of of sources) { try { out.push(...of(s)); } catch { /* a view's failure is its own */ } }
  return out;
}
