// Master's comments and rejects not sent yet. A comment master writes, an Explain or an Approve on
// lines, and a quick reject (r) are kept here until master's Send: then every one of the worktree
// goes to the hub in one request (`POST send`), with the worktree's approvals not yet sent, and
// the worktree's holder is woken once. They are kept per worktree (project and worktree) in the window's own
// storage, so a reload of the window loses none. What a Send carried is dropped from here, and is
// then shown to master nowhere: only what is kept here is drawn. No VS Code here.

import type { Anchor, CommentKind } from '../hub/types.ts';
import type { Place } from './place.ts';

/** The window's storage key that holds them. */
export const UNSENT_KEY = 'hubReview.unsent';

/**
 * What master gave: a comment, an Explain or an Approve on lines (both need an anchor, words are
 * optional), or a quick reject (no words, no anchor; it goes last in its file's round as `{text: ""}`).
 */
export type UnsentKind = CommentKind | 'reject';

export interface Unsent {
  /** Its own id, for editing and removing it. */
  id: string;
  /** The file, inside the worktree. */
  rel: string;
  kind: UnsentKind;
  /** The passage; absent for a comment on the whole file and for a reject. */
  anchor?: Anchor;
  /** Master's words; empty only for an Explain, an Approve or a reject. */
  text: string;
  /** The hash of the file as master was shown it when the comment was written. */
  hash: string;
  /** When it was written. */
  at: string;
}

/** Where they are kept: the window's storage (VS Code's workspaceState), or nothing in a test. */
export interface Keep {
  get(): unknown;
  set(value: Record<string, Unsent[]>): unknown;
}

const placeKey = (place: Pick<Place, 'project' | 'worktree'>): string => `${place.project}\n${place.worktree}`;

const isAnchor = (a: unknown): a is Anchor =>
  !!a && typeof a === 'object' && Array.isArray((a as Anchor).lines) && (a as Anchor).lines.length === 2 && (a as Anchor).lines.every((n) => Number.isInteger(n) && n >= 1);

const KINDS: readonly UnsentKind[] = ['comment', 'explain', 'approve', 'reject'];

/** Is this a kind whose words master may leave out? */
export const wordsOptional = (kind: UnsentKind): boolean => kind !== 'comment';

/**
 * One kept comment as it was read back; undefined for anything that is not one. A record kept
 * before kinds came (no `kind`) is a comment.
 */
function readOne(v: unknown): Unsent | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const u = v as Record<string, unknown>;
  const kind = u.kind === undefined ? 'comment' : (u.kind as UnsentKind);
  if (!KINDS.includes(kind)) return undefined;
  if (typeof u.id !== 'string' || typeof u.rel !== 'string' || !u.rel || typeof u.text !== 'string' || typeof u.hash !== 'string') return undefined;
  if (!u.text.trim() && !wordsOptional(kind)) return undefined;
  if (u.anchor !== undefined && !isAnchor(u.anchor)) return undefined;
  if (kind === 'reject' && (u.anchor !== undefined || u.text.trim())) return undefined;
  if ((kind === 'explain' || kind === 'approve') && u.anchor === undefined) return undefined;
  return { id: u.id, rel: u.rel, kind, ...(u.anchor ? { anchor: u.anchor as Anchor } : {}), text: u.text, hash: u.hash, at: typeof u.at === 'string' ? u.at : '' };
}

let counter = 0;
const newId = (): string => `${Date.now().toString(36)}-${(++counter).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class UnsentStore {
  private all: Record<string, Unsent[]> = {};
  private readonly keep?: Keep;

  constructor(keep?: Keep) {
    this.keep = keep;
    const kept = keep?.get();
    if (kept && typeof kept === 'object' && !Array.isArray(kept)) {
      for (const [k, list] of Object.entries(kept as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        const read = list.map(readOne).filter((u): u is Unsent => !!u);
        if (read.length) this.all[k] = read;
      }
    }
  }

  private save(): void {
    try {
      void Promise.resolve(this.keep?.set(structuredClone(this.all))).catch(() => {});
    } catch {
      // the storage's failure is its own: the comments are still held while the window is open
    }
  }

  /** The place's unsent comments, in the order written; those of one file when it is named. */
  of(place: Pick<Place, 'project' | 'worktree'> | undefined, rel?: string): Unsent[] {
    if (!place) return [];
    const list = this.all[placeKey(place)] ?? [];
    return rel === undefined ? [...list] : list.filter((u) => u.rel === rel);
  }

  add(place: Pick<Place, 'project' | 'worktree'>, c: Omit<Unsent, 'id' | 'at'>): Unsent {
    const u: Unsent = { id: newId(), rel: c.rel, kind: c.kind, ...(c.anchor ? { anchor: c.anchor } : {}), text: c.text, hash: c.hash, at: new Date().toISOString() };
    (this.all[placeKey(place)] ??= []).push(u);
    this.save();
    return u;
  }

  find(place: Pick<Place, 'project' | 'worktree'> | undefined, id: string): Unsent | undefined {
    return this.of(place).find((u) => u.id === id);
  }

  /** New words for an unsent comment; answers whether it was there. */
  edit(place: Pick<Place, 'project' | 'worktree'>, id: string, text: string): boolean {
    const u = (this.all[placeKey(place)] ?? []).find((x) => x.id === id);
    if (!u) return false;
    u.text = text;
    this.save();
    return true;
  }

  /**
   * Binds a file's comments to the hash master is shown now: master was told the file changed
   * since they were written and has looked at it again. Answers how many were bound anew.
   */
  rebind(place: Pick<Place, 'project' | 'worktree'>, rel: string, hash: string): number {
    let n = 0;
    for (const u of this.all[placeKey(place)] ?? []) {
      if (u.rel === rel && u.hash !== hash) {
        u.hash = hash;
        n++;
      }
    }
    if (n) this.save();
    return n;
  }

  /**
   * Drops the comments that went, as they went: one whose words were changed since (or that is
   * gone already) is left alone, so new words are never lost. Answers how many were dropped.
   */
  removeSent(place: Pick<Place, 'project' | 'worktree'>, sent: Iterable<Pick<Unsent, 'id' | 'text'>>): number {
    const went = new Map([...sent].map((u) => [u.id, u.text]));
    const now = this.all[placeKey(place)] ?? [];
    return this.remove(place, now.filter((u) => went.get(u.id) === u.text).map((u) => u.id));
  }

  /** Drops the comments named (sent, or removed by master); answers how many were there. */
  remove(place: Pick<Place, 'project' | 'worktree'>, ids: Iterable<string>): number {
    const key = placeKey(place);
    const drop = new Set(ids);
    const list = this.all[key] ?? [];
    const kept = list.filter((u) => !drop.has(u.id));
    if (kept.length === list.length) return 0;
    if (kept.length) this.all[key] = kept;
    else delete this.all[key];
    this.save();
    return list.length - kept.length;
  }
}
