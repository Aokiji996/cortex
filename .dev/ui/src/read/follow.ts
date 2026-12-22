// What the read views know of the library project beside its docs, followed once for the whole page: whether the hub
// lists it with its folder there, the coordinator its session named (read when the project is first listed, at each
// `coordinator.changed` of it and at each hello), and its worktrees (at each `worktrees.changed` and `items.changed` of
// it, and at each hello): a read or a lesson's level being written is a worktree of its name. When what is read changes
// the page is drawn again.
//
// It starts with the first read view shown (read/entries.tsx) or when the page calls `followReadRows(store)`, and
// follows for the life of the page; the Console's rows of the inbox are followed beside it (read/follow-jobs.ts).
import { useEffect, useState } from 'preact/hooks';
import { ApiFailure } from '../api.ts';
import type { Store } from '../store.ts';
import type { Worktree } from '../types.ts';
import { problem, ReadApi } from './api.ts';
import { LIBRARY } from './data.ts';
import { followJobRows } from './follow-jobs.ts';
import type { Coordinator } from './types.ts';

/** What the page knows of the library project. */
export interface Library {
  /** The hub lists the project with its folder there. */
  there: boolean;
  /** Its coordinator as last read; null until it is read. */
  coordinator: Coordinator | null;
  /** Its worktrees as last read; null until they are read. */
  worktrees: Worktree[] | null;
  /** Why the last read of the coordinator failed ('' when it did not). */
  error: string;
}

const NONE: Library = { there: false, coordinator: null, worktrees: null, error: '' };

class Follower {
  private kept: Library = NONE;
  private seq = 0;
  private readonly fns = new Set<() => void>();
  private readonly api: ReadApi;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    this.api = new ReadApi(store.api);
    const mine = (d: unknown) => (d as { project?: unknown } | null)?.project === LIBRARY;
    store.onEvent('coordinator.changed', (d) => { if (mine(d) && this.kept.there) void this.readCoordinator(); });
    for (const type of ['worktrees.changed', 'items.changed']) store.onEvent(type, (d) => { if (mine(d) && this.kept.there) void this.readWorktrees(); });
    store.onEvent('hello', () => { if (this.kept.there) this.read(); });
    store.subscribe(() => this.sync());
    this.sync();
  }

  now(): Library { return this.kept; }

  /** Hears every change; answers how to stop. */
  listen(fn: () => void): () => void { this.fns.add(fn); return () => { this.fns.delete(fn); }; }

  /** Reads the coordinator and the worktrees again, now. */
  read(): void { void this.readCoordinator(); void this.readWorktrees(); }

  /** The library project is followed once the hub lists it with its folder there, and let go when it does not. */
  private sync(): void {
    const st = this.store.state;
    if (!st.projectsListed) return;
    const there = st.projects.some((p) => p.id === LIBRARY && p.there);
    if (there === this.kept.there) return;
    this.keep(there ? { ...NONE, there } : NONE);
    if (there) this.read();
  }

  private async readCoordinator(): Promise<void> {
    const n = ++this.seq;
    let next: Library;
    try {
      next = { ...this.kept, coordinator: await this.api.coordinator(LIBRARY), error: '' };
    } catch (e) {
      if (e instanceof ApiFailure && e.code === 'unreachable') return;     // the stream says the hub is gone; its hello reads again
      next = { ...this.kept, error: problem(e) };
    }
    if (n !== this.seq || !this.kept.there) return;
    this.keep({ ...next, worktrees: this.kept.worktrees });
  }

  private async readWorktrees(): Promise<void> {
    let worktrees: Worktree[];
    try {
      const got = await this.api.worktrees(LIBRARY);
      worktrees = Array.isArray(got) ? got : [];
    } catch (e) {
      if (!(e instanceof ApiFailure && e.status === 404)) return;      // the hub did not answer: the worktrees stay as read
      worktrees = [];
    }
    if (this.kept.there) this.keep({ ...this.kept, worktrees });
  }

  private keep(next: Library): void {
    if (JSON.stringify(this.kept) === JSON.stringify(next)) return;
    this.kept = next;
    for (const fn of this.fns) { try { fn(); } catch { /* a view's own */ } }
    this.store.set({});                                   // the page is drawn again
  }
}

const followers = new WeakMap<Store, Follower>();

/** Follows the library project of a store, once for the life of the page, and the Console's rows of the inbox beside it
 *  (read/follow-jobs.ts). The page calls it at its start, so the rows count before a read view was shown. */
export function followReadRows(store: Store): Follower {
  let f = followers.get(store);
  if (!f) { f = new Follower(store); followers.set(store, f); followJobRows(store); }
  return f;
}

/** The library project as the page knows it, followed while the view is drawn, and how to read it again. */
export function useLibraryProject(store: Store): Library & { reload(): void } {
  const f = followReadRows(store);
  const [, redraw] = useState(0);
  useEffect(() => f.listen(() => redraw((n) => n + 1)), [f]);
  return { ...f.now(), reload: () => f.read() };
}
