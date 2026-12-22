// The pages of the review, served as files of a read-only file system: nothing can be typed into
// them, on either side of a diff, from the moment they are shown.
//
// - `now`: the file as the hub serves it, with its hash. Only reading a `now` page records
//   that hash as what master was shown (ReviewModel.noteShown): a decision on the page is bound
//   to exactly those bytes. A deleted file has none: its page says so.
// - `base`: what the file is compared with (`GET file?base=1`): what master last approved, or,
//   for a file master never approved, the file at the merge base of its worktree and the main
//   checkout; for a deletion, what it held. Empty for a file that is new.
// - `diff`: the hub's own diff, for when the base cannot be had.
//
// What a file is compared with is read from the item's facts (`base`, `baseline`).
//
// A page whose hub cannot be read now is refused (the editor keeps what it showed, and the
// hash recorded for it); a page whose file left review says so.

import * as vscode from 'vscode';
import { comparedOf, isGone } from '../hub/facts.ts';
import type { Base, Item, Served } from '../hub/types.ts';
import type { Place } from '../review/place.ts';
import { asText } from '../review/text.ts';
import { pageHere, SCHEME } from './uris.ts';

/** What the pages need of the review. */
export interface PagesModel {
  readonly place?: Place;
  readonly loaded: Promise<void>;
  find(rel: string): Pick<Item, 'base' | 'baseline' | 'hash' | 'gone'> | undefined;
  read(rel: string): Promise<Served>;
  base(rel: string): Promise<Base>;
  diff(rel: string): Promise<string>;
  noteShown(rel: string, hash: string): void;
  forget(rel: string): void;
}

/** Marks the bytes as UTF-8 whatever master's settings say about the encoding of files: the editor reads the mark first. */
const UTF8 = Buffer.from([0xef, 0xbb, 0xbf]);
const refuse = (): never => {
  throw vscode.FileSystemError.NoPermissions('The pages of a review are read-only.');
};
const page = (text: string): Buffer => Buffer.concat([UTF8, Buffer.from(text, 'utf8')]);

export const NOT_IN_REVIEW = 'No longer in review.\n';
export const NOT_HERE = 'This page is of a review this window does not show.\n';
/** The page of a deleted file as it is now. */
export const DELETED = 'Deleted. What it held is its page "(deleted: what it held)": comment there, or approve the deletion.\n';

/** A page read for `stat`, kept for the `readFile` that follows it, so both see the same bytes. */
interface Read {
  bytes: Buffer;
  /** For a `now` page: the file and the hash of what it shows. */
  shown?: { rel: string; hash: string };
  at: number;
}

/** How long a page read for `stat` is kept for its `readFile`. */
const KEPT_MS = 2000;
/** How many approved contents are kept in memory: a blob never changes, so it is read once. */
const BASES = 32;

export class ReviewPages implements vscode.FileSystemProvider {
  private readonly changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.changed.event;
  private readonly model: PagesModel;
  /** Counts the readings: a page read after a refresh is a newer file. */
  private reading = 1;
  private readonly kept = new Map<string, Read>();
  private readonly bases = new Map<string, Buffer>();
  /** How long a page waits for the review's first reading of its lists (VS Code restores pages before that). */
  private readonly waitMs: number;

  constructor(model: PagesModel, waitMs = 5000) {
    this.model = model;
    this.waitMs = waitMs;
  }

  /** What files never approved are compared with (the file at the merge base), by file, while the item's base and hash stay. */
  private readonly baselines = new Map<string, { key: string; bytes: Buffer }>();

  private static keyOf(item: Pick<Item, 'base' | 'hash'>): string {
    return `${item.base}\n${item.hash ?? ''}`;
  }

  private keep(blob: string, bytes: Buffer): void {
    if (this.bases.size >= BASES) this.bases.delete(this.bases.keys().next().value!);
    this.bases.set(blob, bytes);
  }

  /**
   * The bytes the file is compared with: what master last approved, or, never approved, the file
   * at the merge base; for a deletion, what it held. Empty for a file that is new.
   */
  async baseOf(rel: string): Promise<Buffer> {
    const item = this.model.find(rel);
    if (!item) return Buffer.alloc(0);
    const key = ReviewPages.keyOf(item);
    if (comparedOf(item) === 'new' && !isGone(item)) return Buffer.alloc(0);
    if (item.base) {
      const known = this.bases.get(item.base);
      if (known) return known;
    } else {
      const known = this.baselines.get(rel);
      if (known && known.key === key) return known.bytes;
    }
    const served = await this.model.base(rel);
    if (item.base && served.hash === item.base) this.keep(item.base, served.bytes);
    else if (!item.base) this.baselines.set(rel, { key, bytes: served.bytes });
    if (this.baselines.size > BASES) this.baselines.delete(this.baselines.keys().next().value!);
    return served.bytes;
  }

  /** The one wait for the first reading of the lists: once it ended, by the reading or by the time, no page waits again. */
  private firstReading?: Promise<void>;

  private waitForFirstReading(): Promise<void> {
    if (!this.firstReading) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      this.firstReading = Promise.race([this.model.loaded, new Promise<void>((resolve) => (timer = setTimeout(resolve, this.waitMs)))]).finally(() => clearTimeout(timer));
    }
    return this.firstReading;
  }

  private async read(uri: vscode.Uri): Promise<Read> {
    await this.waitForFirstReading();
    const at = pageHere(this.model.place, uri);
    if (!at) return { bytes: page(NOT_HERE), at: Date.now() };
    const item = this.model.find(at.rel);
    if (!item) {
      this.model.forget(at.rel);
      return { bytes: page(NOT_IN_REVIEW), at: Date.now() };
    }
    try {
      if (at.side === 'now' && isGone(item)) {
        this.model.forget(at.rel);
        return { bytes: page(DELETED), at: Date.now() };
      }
      if (at.side === 'now') {
        const served = await this.model.read(at.rel);
        return { bytes: page(asText(served.bytes)), shown: { rel: at.rel, hash: served.hash }, at: Date.now() };
      }
      if (at.side === 'base') return { bytes: page(asText(await this.baseOf(at.rel))), at: Date.now() };
      const diff = await this.model.diff(at.rel);
      return { bytes: page(diff ? asText(Buffer.from(diff, 'utf8')) : 'Nothing changed since your approval.\n'), at: Date.now() };
    } catch (err) {
      // (Refused, not shown as text: the editor keeps the page as it was, and what it was is what a decision is bound to.)
      throw vscode.FileSystemError.Unavailable(`${at.rel} cannot be read now: ${(err as Error).message}`);
    }
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const read = await this.read(uri);
    this.kept.set(uri.toString(), read);
    return { type: vscode.FileType.File, ctime: 0, mtime: this.reading, size: read.bytes.length };
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const key = uri.toString();
    const kept = this.kept.get(key);
    this.kept.delete(key);
    const read = kept && Date.now() - kept.at < KEPT_MS ? kept : await this.read(uri);
    if (read.shown) this.model.noteShown(read.shown.rel, read.shown.hash);
    return read.bytes;
  }

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }
  readDirectory(): [string, vscode.FileType][] {
    return [];
  }
  createDirectory = refuse;
  writeFile = refuse;
  delete = refuse;
  rename = refuse;

  /** What the hub holds moved: the open pages are read again. */
  refresh(): void {
    this.reading++;
    this.kept.clear();
    const open = vscode.workspace.textDocuments.filter((doc) => doc.uri.scheme === SCHEME).map((doc) => doc.uri);
    if (open.length) this.changed.fire(open.map((uri) => ({ type: vscode.FileChangeType.Changed, uri })));
  }
}
