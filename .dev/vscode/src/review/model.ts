// The review of one window: the code items in review of the worktree the window's folder lies in,
// as the hub has them now, and that worktree's entry in the hub's list (its holder, what its holder
// has not read, whether it is settled). It holds nothing of its own beyond those, the hash of what
// each open page last showed, which is what a decision on that page is bound to, and master's
// comments and rejects not sent yet (src/review/unsent.ts).
//
// Nothing master gives reaches an agent before master's Send. An approval is one request, final at
// once, and the hub holds it until the Send (`held`). Comments, Explain and Approve on lines and
// quick rejects are kept here. The Send of the worktree (`POST send {rounds, worktree}`) carries
// all of them and every approval of the worktree not yet sent, in one request, all or nothing, and
// the worktree's holder is woken once.
//
// A comment that was sent is no longer master's to see: once the Send is taken it leaves the unsent
// here, and with them its thread and its row's count. The hub keeps it for the worktree's holder on
// the item (`comments`); that list is read as a fact of the file (its reject) and drawn nowhere.
// No VS Code here: the tests drive it against the stand-in hub.

import { HubClient, HubError, HubUnreachable, hubAddress } from '../hub/client.ts';
import { HubStream, type StreamState } from '../hub/stream.ts';
import { isGone } from '../hub/facts.ts';
import type { Anchor, Base, CommentKind, Item, Project, Round, Served, StreamEvent, Worktree } from '../hub/types.ts';
import { inParts, type ToApprove } from './approve-folder.ts';
import { folderTree, inTreeOrder, nextToReview } from './files.ts';
import { findPlace, itemOf, samePlace, splitItem, type Found, type Listed, type Place } from './place.ts';
import { settled, type Settled } from './settle.ts';
import { isRejected } from './signs.ts';
import { UnsentStore, wordsOptional, type Keep, type Unsent, type UnsentKind } from './unsent.ts';

export interface ModelOptions {
  /** The hub's address now; undefined while none is known. It may throw (a bad setting). */
  url: () => string | undefined;
  /** The window's folders on disk. */
  folders: () => string[];
  /** The stream's first wait before it tries again. */
  retryMs?: number;
  /** Where master's unsent comments are kept across a reload of the window; none: in memory only. */
  keep?: Keep;
}

/** What a Send did. Nothing was asked of the hub when `asked` is false: nothing waited to be sent. */
export interface Sent {
  asked: boolean;
  /** How many comments went (rejects, Explains and Approves on lines among them), on how many files. */
  comments: number;
  files: number;
  rejects: number;
  explains: number;
  approves: number;
  /** How many approvals of the worktree it carried, as the hub counted them. */
  approvals: number;
  /** Files no longer in review that hold unsent comments: those were not sent, and are still kept. */
  left: Array<{ rel: string; count: number }>;
}

/** What waits to be sent in a window: comments (Explains and Approves on lines among them), rejects, and approvals the hub holds. */
export interface Waiting {
  comments: number;
  rejects: number;
  /** The files the comments and rejects are on. */
  files: number;
  approvals: number;
}

/** The longest note on an approval, in characters (the hub's limit). */
export const NOTE_MAX = 2000;

/** The hub refused the feedback: nothing was sent. `rel` is the file the refusal is about, when it names one. */
export class FeedbackRefused extends Error {
  readonly error: HubError;
  readonly rel?: string;
  /** The hub's words, without the item's name in front. */
  readonly reason: string;
  constructor(error: HubError, rel: string | undefined, reason: string) {
    super(rel ? `${rel}: ${reason}` : reason);
    this.error = error;
    this.rel = rel;
    this.reason = reason;
  }
}

/**
 * The hub refused a part of a folder's approval: nothing of that part was approved. `approved`
 * is how many files earlier parts approved; `rel` the file the refusal names, when it names one.
 */
export class FolderRefused extends Error {
  readonly error: unknown;
  readonly approved: number;
  readonly rel?: string;
  readonly reason: string;
  constructor(error: unknown, approved: number, rel: string | undefined, reason: string) {
    super(reason);
    this.error = error;
    this.approved = approved;
    this.rel = rel;
    this.reason = reason;
  }
}

/** The words of a refusal for a file whose comments were written on other bytes than master is shown now. */
const changedSince = (item: string): HubError => new HubError(409, 'changed', `${item}: changed since it was shown: look at it again`);

/** What went of a comment, to drop it from the unsent once the request was taken. */
const wentOf = (list: Unsent[]): Array<Pick<Unsent, 'id' | 'text'>> => list.map((u) => ({ id: u.id, text: u.text }));

/** A comment as a Send carries it: a reject as the hub's quick reject, `{text: ""}`; an Explain or an Approve with its kind. */
const toSend = (u: Unsent): { kind?: CommentKind; anchor?: Anchor; text: string } =>
  u.kind === 'reject' ? { text: '' } : { ...(u.kind !== 'comment' ? { kind: u.kind } : {}), ...(u.anchor ? { anchor: u.anchor } : {}), text: u.text };

/** A file's round in the order master wrote it, its reject last. */
const inRound = (list: Unsent[]): Unsent[] => [...list.filter((u) => u.kind !== 'reject'), ...list.filter((u) => u.kind === 'reject')];

/** How long after a change of an item the worktree's entry is read again: once its burst of changes is over, at the latest two seconds on. */
const ENTRY_QUIET_MS = 300;
const ENTRY_LATEST_MS = 2000;

export class ReviewModel {
  /** The worktree this window shows, when its folder lies in one. */
  place?: Place;
  /** What the window's folders are to the hub: a worktree, a main checkout (never reviewed), or nothing it knows. */
  found: Found = { is: 'none' };
  projects: Project[] = [];
  /** The place's worktree as the hub lists it: its holder, what its holder has not read, whether it is settled. */
  worktree?: Worktree;
  /** The place's code items in review, oldest first. */
  items: Item[] = [];
  connection: StreamState = 'down';
  /** Why the last reading of the lists failed, in words; undefined when it did not. */
  problem?: string;
  /** Settles once the lists were read for the first time, or that reading failed. */
  readonly loaded: Promise<void>;

  private readonly o: ModelOptions;
  private readonly stream: HubStream;
  private readonly listeners = new Set<() => void>();
  private readonly shown = new Map<string, string>();
  private readonly unsent: UnsentStore;
  private sending = false;
  private refreshing?: Promise<void>;
  private again = false;
  private clientOf?: HubClient;
  private settle!: () => void;
  /** Reads the worktree's entry again once a burst of its items' changes is over: `settled` follows the items. */
  private readonly entry: Settled;

  constructor(o: ModelOptions) {
    this.o = o;
    this.unsent = new UnsentStore(o.keep);
    this.loaded = new Promise<void>((resolve) => (this.settle = resolve));
    this.entry = settled(() => void this.quietly(() => this.readWorktree()), ENTRY_QUIET_MS, ENTRY_LATEST_MS);
    this.stream = new HubStream(
      () => {
        try {
          return o.url();
        } catch {
          return undefined;
        }
      },
      { onEvent: (e) => this.onEvent(e), onState: (s) => this.onState(s), retryMs: o.retryMs },
    );
  }

  start(): void {
    this.stream.start();
  }

  dispose(): void {
    this.entry.dispose();
    this.stream.stop();
    this.listeners.clear();
  }

  /** Connect again now rather than after the stream's wait (the window gained focus). */
  retryNow(): void {
    this.stream.retryNow();
  }

  /** Drop the stream and connect again from the start: the hub's address changed (a setting). */
  reconnect(): void {
    this.stream.stop();
    this.connection = 'down';
    this.fire();
    this.stream.start();
  }

  onChange(fn: () => void): { dispose(): void } {
    this.listeners.add(fn);
    return { dispose: () => void this.listeners.delete(fn) };
  }

  private fire(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        // a listener's failure is its own
      }
    }
  }

  /** The client of the hub's address now. */
  client(): HubClient {
    const url = this.o.url();
    if (!url) throw new HubUnreachable('(no address)');
    if (this.clientOf?.baseUrl !== hubAddress(url)) this.clientOf = new HubClient(url);
    return this.clientOf;
  }

  // ---- the stream ---------------------------------------------------------------------------

  private onState(s: StreamState): void {
    this.connection = s;
    if (s === 'connected') void this.quietly(() => this.reload());
    this.fire();
  }

  private onEvent(e: StreamEvent): void {
    if (e.type === 'projects.changed') void this.quietly(() => this.reload());
    else if (e.type === 'worktrees.changed') this.onWorktrees(e.data);
    else if (e.type === 'items.changed') this.onItem(e.data);
  }

  /**
   * A worktree of a project came or went, its holder changed, or what its holder has not read
   * changed. Of this window's project: its worktree's entry is read again. With no place yet, the
   * worktree that came may be this window's: the place is looked for again.
   */
  private onWorktrees(d: { project?: string } | undefined): void {
    const place = this.place;
    if (!place) void this.quietly(() => this.reload());
    else if (!d?.project || d.project === place.project) void this.quietly(() => this.readWorktree());
  }

  /** Runs a reading of the lists, keeping its failure in `problem` rather than throwing it. */
  private async quietly(read: () => Promise<void>): Promise<void> {
    try {
      await read();
    } catch (err) {
      this.problem = (err as Error).message;
      this.fire();
    }
  }

  /** An item changed: the event carries it as the list answers it, with its hash and comments, or null when it left review. */
  private onItem(d: { project?: string; item?: string; review?: Item | null } | undefined): void {
    const place = this.place;
    if (!place || !d || d.project !== place.project || typeof d.item !== 'string') return;
    if (splitItem(d.item).worktree !== place.worktree) return;
    // (A reading of the list that is on its way now may have been made before this change: it is made once more.)
    if (this.refreshing) this.again = true;
    if (d.review && !Array.isArray(d.review.comments)) {
      void this.quietly(() => this.refresh()); // a hub that sends the bare row: the list is read again
      return;
    }
    if (d.review && d.review.kind === 'code') this.put(d.review);
    else this.items = this.items.filter((x) => x.item !== d.item);
    this.entry.touch();
    this.fire();
  }

  // ---- reading the lists -----------------------------------------------------------------

  /** The projects and their worktrees, the place of this window among them, and its items. */
  async reload(): Promise<void> {
    try {
      const client = this.client();
      this.projects = await client.projects();
      // (Nothing of a project whose folder is gone is watched: it has no worktrees to ask for.)
      const there = this.projects.filter((p) => p.there !== false);
      const listed: Listed[] = await Promise.all(there.map(async (project) => ({ project, worktrees: await client.worktrees(project.id) })));
      const found = findPlace(this.o.folders(), listed);
      const place = found.is === 'worktree' ? found.place : undefined;
      this.found = found;
      if (!samePlace(place, this.place)) {
        this.place = place;
        this.items = [];
        this.shown.clear();
      }
      this.worktree = place && listed.find((l) => l.project.id === place.project)?.worktrees.find((w) => w.name === place.worktree);
      await this.refresh();
      this.problem = undefined;
      this.fire();
    } finally {
      this.settle();
    }
  }

  /**
   * The place's worktree as the hub lists it now. When it is no longer listed, or its folder
   * moved, the place itself is looked for again.
   */
  async readWorktree(): Promise<void> {
    const place = this.place;
    if (!place) return;
    const now = (await this.client().worktrees(place.project)).find((w) => w.name === place.worktree);
    if (this.place !== place) return;
    if (!now || now.path !== place.root) return this.reload();
    this.worktree = now;
    this.fire();
  }

  /** The place's items again. One reading at a time; calls during one are folded into one more. */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    const run = (async () => {
      try {
        do {
          this.again = false;
          await this.readItems();
        } while (this.again);
      } finally {
        this.refreshing = undefined;
      }
    })();
    this.refreshing = run;
    return run;
  }

  private async readItems(): Promise<void> {
    const place = this.place;
    if (!place) {
      this.items = [];
      this.fire();
      return;
    }
    const all = await this.client().items(place.project, place.worktree);
    if (this.place !== place) {
      this.again = true; // the place moved meanwhile: its own list is read next
      return;
    }
    if (this.again) return; // A newer change may already be shown; read the list again before replacing it.
    this.items = all.filter((i) => i.kind === 'code' && splitItem(i.item).worktree === place.worktree);
    this.fire();
  }

  /** An item as the hub answered it, put into the list (when it is of this place). */
  private put(item: Item): void {
    const place = this.place;
    if (!place || item.project !== place.project || item.kind !== 'code' || splitItem(item.item).worktree !== place.worktree) return;
    const at = this.items.findIndex((x) => x.item === item.item);
    if (at >= 0) this.items[at] = item;
    else this.items.push(item);
  }

  // ---- files -------------------------------------------------------------------------------

  private here(): Place {
    if (!this.place) throw new Error("This window's folder is no worktree of any project");
    return this.place;
  }

  /** The item of a file of this place, as the list has it. */
  find(rel: string): Item | undefined {
    const place = this.place;
    return place ? this.items.find((i) => i.item === itemOf(place, rel)) : undefined;
  }

  /** The file as it is now, and its hash. */
  read(rel: string): Promise<Served> {
    const place = this.here();
    return this.client().file(place.project, itemOf(place, rel));
  }

  /**
   * What the file is compared with, and its hash: what master last approved, or, never approved, the
   * file at the merge base (`from`); for a deletion, what it held. 404 for a file that is new.
   */
  base(rel: string): Promise<Base> {
    const place = this.here();
    return this.client().base(place.project, itemOf(place, rel));
  }

  /** The hub's diff between the base and the file now. */
  diff(rel: string): Promise<string> {
    const place = this.here();
    return this.client().diff(place.project, itemOf(place, rel));
  }

  /** A page showed the file with this hash: a decision taken on it is bound to that. */
  noteShown(rel: string, hash: string): void {
    if (hash) this.shown.set(rel, hash);
  }

  /** The page is closed: a decision goes by the list's hash again. */
  forget(rel: string): void {
    this.shown.delete(rel);
  }

  /** The hash a decision sends: what the open page showed, or else the list's; `gone` for a deletion, whatever a page showed before. */
  hashFor(rel: string): string | undefined {
    const item = this.find(rel);
    if (item && isGone(item)) return 'gone';
    return this.shown.get(rel) ?? item?.hash;
  }

  // ---- decisions ---------------------------------------------------------------------------

  /** A file with a reject that waits to be sent. */
  rejectedUnsent(rel: string): boolean {
    return this.unsent.of(this.place, rel).some((u) => u.kind === 'reject');
  }

  /**
   * Why master's decision on a file is refused before any request, in words; undefined when it may
   * be taken. An approval is final, and a reject waits for Send: neither is turned into the other.
   */
  refusal(rel: string, decision: 'approve' | 'reject'): string | undefined {
    if (decision === 'approve' && this.rejectedUnsent(rel)) return `${rel} is rejected, not sent: remove the reject (its thread's Remove) to approve it.`;
    if (decision === 'reject' && this.find(rel)?.state === 'approved') return `${rel} is approved, and an approval is final: write a comment on it to ask for more.`;
    return undefined;
  }

  /**
   * Approve: one request, bound to what master was shown. The approval is final at once and the
   * hub holds it until master's Send. Master's comments not sent on the file stay not sent and
   * go with the Send (they are comments, never a note). A `note` (1 to 2,000 characters) asks for a
   * small change that needs no new review.
   */
  async approve(rel: string, note?: string): Promise<Item> {
    const place = this.here();
    const words = note?.trim();
    if (note !== undefined && (!words || words.length > NOTE_MAX))
      throw new Error(`A note is 1 to ${NOTE_MAX.toLocaleString('en-US')} characters${words ? `: yours has ${words.length.toLocaleString('en-US')}` : ''}. Nothing was approved.`);
    const refused = this.refusal(rel, 'approve');
    if (refused) throw new Error(refused);
    const hash = this.hashFor(rel);
    if (!hash) throw new Error(`${rel} cannot be read now: nothing was decided`);
    try {
      const item = await this.client().approve(place.project, { item: itemOf(place, rel), hash, ...(words ? { note: words } : {}) });
      this.put(item);
      this.fire();
      return item;
    } catch (err) {
      // What master was shown is no longer what stands, or it left review: the list is read again.
      if (err instanceof HubError && (err.code === 'changed' || err.code === 'not_found')) await this.quietly(() => this.refresh());
      throw err;
    }
  }

  /**
   * Approves the files of a folder's confirmation, each bound to the hash it had there, in requests
   * of 200 in the tree's order (`approve {items}`), each all or nothing. A refusal stops the rest:
   * it throws FolderRefused, saying how many earlier requests approved. Answers how many were approved.
   */
  async approveFiles(files: readonly ToApprove[]): Promise<number> {
    const place = this.here();
    for (const f of files) {
      const refused = this.refusal(f.rel, 'approve');
      if (refused) throw new FolderRefused(new Error(refused), 0, f.rel, refused);
    }
    let approved = 0;
    for (const part of inParts(files)) {
      try {
        const items = await this.client().approveMany(
          place.project,
          part.map((f) => ({ item: itemOf(place, f.rel), hash: f.hash })),
        );
        for (const item of items) this.put(item);
        approved += part.length;
        this.fire();
      } catch (err) {
        if (err instanceof HubError && (err.code === 'changed' || err.code === 'not_found')) await this.quietly(() => this.refresh());
        const message = err instanceof Error ? err.message : String(err);
        const about = part.find((f) => message.startsWith(`${itemOf(place, f.rel)}: `) || message.startsWith(`${itemOf(place, f.rel)} `));
        const name = about ? itemOf(place, about.rel) : '';
        const reason = about ? message.slice(name.length).replace(/^:? /, '') : message;
        throw new FolderRefused(err, approved, about?.rel, reason);
      }
    }
    return approved;
  }

  /**
   * A quick reject: kept as not sent, like a comment, until master's Send; nothing reaches the
   * hub now and nothing is asked. The file leaves what waits. Answers `kept`, or `already` when
   * a reject of it waits to be sent or the hub holds one with nothing after it.
   */
  reject(rel: string): 'kept' | 'already' {
    const place = this.here();
    const item = this.find(rel);
    if (!item) throw new Error(`${rel} is no longer in review: nothing was decided`);
    const refused = this.refusal(rel, 'reject');
    if (refused) throw new Error(refused);
    const own = this.unsent.of(place, rel);
    if (own.some((u) => u.kind === 'reject') || (isRejected(item) && !own.length)) return 'already';
    const hash = this.hashFor(rel);
    if (!hash) throw new Error(`${rel} cannot be read now: nothing was decided`);
    this.unsent.add(place, { rel, kind: 'reject', text: '', hash });
    this.fire();
    return 'kept';
  }

  /** Is the feedback being sent now? */
  get busySending(): boolean {
    return this.sending;
  }

  /** Unsent comments are on their way: none is edited or removed meanwhile. */
  private holdStill(): void {
    if (this.sending) throw new Error('The comments are being sent: edit or remove this one once that is done');
  }

  // ---- master's comments not sent yet ------------------------------------------------------

  /** The unsent comments and rejects of this window's worktree, in the order written; of one file when it is named. */
  unsentOf(rel?: string): Unsent[] {
    return this.unsent.of(this.place, rel);
  }

  /** The approvals of this window's worktree that the hub holds until master's Send. */
  heldCount(): number {
    return this.items.filter((i) => i.held).length;
  }

  /** What waits to be sent: comments, rejects, the files they are on, and the approvals held. */
  unsentCount(): Waiting {
    const list = this.unsentOf();
    const rejects = list.filter((u) => u.kind === 'reject').length;
    return { comments: list.length - rejects, rejects, files: new Set(list.map((u) => u.rel)).size, approvals: this.heldCount() };
  }

  /**
   * A comment on lines (an anchor) or on the whole file (none): kept as not sent, beside its
   * lines, until master's Send. Nothing reaches the hub now. An Explain or an Approve is on lines
   * only, and its words are optional (the hub's "Explain this passage", "Approve").
   */
  comment(rel: string, anchor: Anchor | undefined, text: string, kind: CommentKind = 'comment'): Unsent {
    const place = this.here();
    const words = text.trim();
    if (!words && !wordsOptional(kind)) throw new Error('A comment needs words: an empty one would be a reject');
    if (kind !== 'comment' && !anchor) throw new Error(`${kind === 'explain' ? 'Explain' : 'Approve'} is on lines: select the lines of the file it is about`);
    if (!this.find(rel)) throw new Error(`${rel} is no longer in review: the comment was not kept`);
    const u = this.unsent.add(place, { rel, kind, ...(anchor ? { anchor } : {}), text: words, hash: this.hashFor(rel) ?? '' });
    this.fire();
    return u;
  }

  /** New words for an unsent comment. */
  editUnsent(id: string, text: string): void {
    const place = this.here();
    const words = text.trim();
    const u = this.unsent.find(place, id);
    if (!u) throw new Error('That comment is no longer waiting to be sent');
    if (u.kind === 'reject') throw new Error('A reject has no words: remove it, or write a comment');
    if (!words && !wordsOptional(u.kind)) throw new Error('A comment needs words: to drop it, remove it');
    this.holdStill();
    if (!this.unsent.edit(place, id, words)) throw new Error('That comment is no longer waiting to be sent');
    this.fire();
  }

  /** Drops an unsent comment or reject; it never reaches the hub. A file whose reject is removed waits again. */
  removeUnsent(id: string): void {
    const place = this.here();
    this.holdStill();
    if (!this.unsent.remove(place, [id])) throw new Error('That comment is no longer waiting to be sent');
    this.fire();
  }

  /** Drops every unsent comment of a file (one no longer in review, at master's word); answers how many. */
  removeUnsentOf(rel: string): number {
    const place = this.here();
    this.holdStill();
    const n = this.unsent.remove(place, this.unsent.of(place, rel).map((u) => u.id));
    if (n) this.fire();
    return n;
  }

  /**
   * Master was told a file changed since its comments were written, and it was brought in front to
   * be looked at again: they are bound to the file as the review holds it now (the list's hash,
   * read again on the refusal, which the page brought in front shows), so the next Send takes them.
   * Answers how many were bound anew.
   */
  lookedAgain(rel: string): number {
    const place = this.here();
    const hash = this.find(rel)?.hash;
    if (!hash) return 0;
    const n = this.unsent.rebind(place, rel, hash);
    if (n) this.fire();
    return n;
  }

  /**
   * Are the file's unsent comments written on other bytes than those a Send is bound to now?
   * Comments go only with the hash they were written on: when the file changed under them (its open
   * page read it again, or the window was reloaded), master looks again first.
   */
  private stale(list: Unsent[], hash: string): boolean {
    return list.some((u) => u.hash && u.hash !== hash);
  }

  /**
   * Master's Send of this worktree: every unsent comment and reject of its files in review, and
   * every approval of the worktree the hub holds, in one request (`POST send {rounds, worktree}`):
   * the hub writes them together and wakes the worktree's holder once. All or nothing: when the hub
   * refuses, nothing was sent, every comment stays unsent and every approval stays held. Comments
   * on a file no longer in review are not sent; they are kept and answered in `left`. When nothing
   * waits to be sent, nothing is asked (`asked` false).
   */
  async send(): Promise<Sent> {
    const place = this.here();
    if (this.sending) throw new Error('The feedback is being sent already');
    const all = this.unsent.of(place);
    const groups = new Map<string, Unsent[]>();
    const left = new Map<string, number>();
    for (const u of all) {
      if (this.find(u.rel)) groups.set(u.rel, [...(groups.get(u.rel) ?? []), u]);
      else left.set(u.rel, (left.get(u.rel) ?? 0) + 1);
    }
    const leftList = [...left].map(([rel, count]) => ({ rel, count }));
    const nothing: Sent = { asked: false, comments: 0, files: 0, rejects: 0, explains: 0, approves: 0, approvals: 0, left: leftList };
    if (!groups.size && !this.heldCount()) return nothing;
    const rounds: Array<Round & { rel: string }> = [];
    for (const [rel, list] of groups) {
      // The comments go bound to the bytes master is shown now, and only when they were written on those.
      const hash = this.hashFor(rel);
      if (!hash) throw new Error(`${rel} cannot be read now: nothing was sent, and every comment stays unsent`);
      const item = itemOf(place, rel);
      if (this.stale(list, hash)) {
        await this.quietly(() => this.refresh());
        const err = changedSince(item);
        throw new FeedbackRefused(err, rel, err.message.slice(item.length + 2));
      }
      rounds.push({ rel, item, hash, comments: inRound(list).map(toSend) });
    }
    const going = [...groups.values()].flat();
    const went = wentOf(going);
    this.sending = true;
    let answer;
    try {
      answer = await this.client().send(
        place.project,
        place.worktree,
        rounds.map(({ item, hash, comments }) => ({ item, hash, comments })),
      );
    } catch (err) {
      if (!(err instanceof HubError)) throw err;
      // What master was shown is no longer what stands, or a file left review: the list is read again.
      if (err.code === 'changed' || err.code === 'not_found' || !rounds.length) await this.quietly(() => this.refresh());
      // Only the held approvals were to go, and the hub holds none of them any more (sent from the page meanwhile).
      if (!rounds.length && err.status === 400 && !this.heldCount()) return nothing;
      const about = rounds.find((r) => err.message.startsWith(`${r.item}: `) || err.message.startsWith(`${r.item} `));
      // Only a name set in front ("w1:src/a.ts: changed since …") is cut; a sentence whose subject it is stays whole.
      const reason = about && err.message.startsWith(`${about.item}: `) ? err.message.slice(about.item.length + 2) : err.message;
      throw new FeedbackRefused(err, about?.rel, reason);
    } finally {
      this.sending = false;
    }
    // What went is no longer shown to master: it leaves the unsent, and its thread goes with it.
    this.unsent.removeSent(place, went);
    if (this.refreshing) this.again = true;
    for (const item of answer.items) this.put(item);
    this.fire();
    const of = (kind: UnsentKind) => going.filter((u) => u.kind === kind).length;
    return { asked: true, comments: going.length, files: groups.size, rejects: of('reject'), explains: of('explain'), approves: of('approve'), approvals: answer.approvals, left: leftList };
  }

  /**
   * Is the worktree settled now, as the hub says it: it has items, every one approved and sent,
   * none holding comments, none whose note waits? Its entry is read again for it.
   */
  async worktreeSettled(): Promise<boolean> {
    await this.readWorktree();
    return this.worktree?.settled === true;
  }

  // ---- the order of review -----------------------------------------------------------------

  private rels(): string[] {
    return this.items.map((i) => splitItem(i.item).rel);
  }

  /** The items that wait for master's review: in review, and with no reject of master's waiting to be sent. */
  waiting(): Item[] {
    const rejected = new Set(this.unsentOf().filter((u) => u.kind === 'reject').map((u) => u.rel));
    return this.items.filter((i) => i.state === 'needs_review' && !rejected.has(splitItem(i.item).rel));
  }

  /** The files that wait for master's review, in the order of the tree. */
  order(): string[] {
    const tree = folderTree(this.rels());
    return inTreeOrder(
      tree,
      this.waiting().map((i) => splitItem(i.item).rel),
    );
  }

  /** The next (or previous) file that waits, from a file of the tree; round again past the end. */
  next(from: string | undefined, step: 1 | -1): string | undefined {
    return nextToReview(this.order(), folderTree(this.rels()), from, step);
  }

  counts(): { waiting: number; commented: number; approved: number } {
    const n = { waiting: this.waiting().length, commented: 0, approved: 0 };
    for (const i of this.items) {
      if (i.state === 'commented') n.commented++;
      else if (i.state === 'approved') n.approved++;
    }
    return n;
  }
}
