// Master's comments not sent yet as VS Code comment threads on the `now` page of a file, on the
// lines they are anchored to. The comments on one passage are one thread; those on the whole file,
// and a reject, are one thread on its first line. A comment master writes is kept as not sent
// (src/review/unsent.ts): it stands in its thread marked "not sent", can be edited or removed, and
// reaches the hub only with master's Send. A reject not sent stands there too, with Remove.
//
// A comment master sent is no longer shown to master ("the comments will be cleaned when it was
// sent to the agent", "no need to keep it until the docs approve"): from the moment the Send
// succeeds it is gone from its thread, and a thread whose comments all went is gone with them. The
// hub keeps it for the worktree's holder (an item's `comments`); no thread is drawn from those.
//
// A deleted file's comments stand on its page of what it held (the `base` page): master comments
// on what it held there, and they go with the hash `gone`.
//
// A new comment box has two more buttons beside Add Comment: Explain This and Approve These Lines
// (comment kinds `explain` and `approve`, words optional). Alt+E and Alt+A on selected lines open
// such a box on them, as Explain or as Approve (`openBox`).
// Built on VS Code's Comments API, starting from Microsoft's comment-sample (MIT, see
// THIRD_PARTY_NOTICES.md).

import fs from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { isGone } from '../hub/facts.ts';
import type { Anchor, CommentKind, Item } from '../hub/types.ts';
import { locateAnchor, makeAnchor, type Located } from '../review/anchor.ts';
import { splitItem, type Place } from '../review/place.ts';
import type { Unsent } from '../review/unsent.ts';
import { pageHere, sideUri } from './uris.ts';

/** What the threads need of the review. */
export interface ThreadsModel {
  readonly place?: Place;
  readonly items: readonly Item[];
  find(rel: string): Item | undefined;
  /** Keeps a comment (of a kind) as not sent. */
  comment(rel: string, anchor: Anchor | undefined, text: string, kind?: CommentKind): Unsent;
  unsentOf(rel?: string): Unsent[];
  editUnsent(id: string, text: string): void;
  removeUnsent(id: string): void;
}

/** The page comments of a file stand on: what a deleted file held, else the file now. */
export const commentSide = (item: Item | undefined): 'base' | 'now' => (item && isGone(item) ? 'base' : 'now');

/** A comment of a thread as it is drawn: one not sent yet, with its id. */
export interface DrawnComment extends vscode.Comment {
  unsentId: string;
}

/** The words of a comment VS Code hands back: a string while it is edited, else markdown. */
const bodyText = (c: vscode.Comment): string => (typeof c.body === 'string' ? c.body : c.body.value);

/** The passage a comment is on, as a key: comments on the same passage are one thread. */
export const anchorKey = (anchor: Anchor | undefined): string => (anchor ? JSON.stringify([anchor.lines, anchor.quote ?? '']) : 'whole');

/** The words of a thread's label: where it is, when that is not certain. */
export function placeWords(anchor: Anchor | undefined, at: Located): string {
  if (!anchor) return 'on the whole file';
  if (at.outdated) return 'the passage has changed since';
  if (at.byNumber) return 'kept at its line number: check it is the passage meant';
  if (at.unsure) return 'found again by its text: check it is the same passage';
  return '';
}

/** The label of a comment of a kind. */
export const KIND_LABEL: Record<Exclude<CommentKind, 'comment'>, string> = { explain: 'Explain', approve: 'Approve these lines' };

/** What a comment of a kind with no words reads, as the hub keeps it. */
const EMPTY_WORDS: Record<Unsent['kind'], string> = { comment: '', explain: 'Explain this passage', approve: 'Approve', reject: 'Rejected' };

/** The label of a box opened for a kind, until master adds it. */
export const BOX_LABEL: Record<Exclude<CommentKind, 'comment'>, string> = {
  explain: 'Explain: words are optional; press Explain This (or Add Comment with words)',
  approve: 'Approve these lines: words are optional; press Approve These Lines (or Add Comment with words)',
};

interface Shown {
  thread: vscode.CommentThread;
  rel: string;
  anchor?: Anchor;
  /** What its comments were drawn from: they are drawn again only when it changes, so an edit in progress is left alone. */
  drawn?: string;
}

export class ReviewThreads implements vscode.Disposable {
  readonly controller: vscode.CommentController;
  /** `<rel>\n<passage>` to its thread. */
  private readonly threads = new Map<string, Shown>();
  private readonly model: ThreadsModel;
  private rendering?: Promise<void>;
  private again = false;
  /** The unsent comments master is editing now. */
  private readonly editing = new Set<string>();
  /** Boxes opened for a kind by a key (Alt+E, Alt+A on selected lines), until master adds or leaves them. */
  private readonly boxes = new Map<vscode.CommentThread, { kind: Exclude<CommentKind, 'comment'>; first: number; last: number }>();

  /** What a deleted file held, as bytes: its comments' lines are read from it. */
  private readonly held?: (rel: string) => Promise<Buffer>;

  constructor(model: ThreadsModel, held?: (rel: string) => Promise<Buffer>) {
    this.model = model;
    this.held = held;
    this.controller = vscode.comments.createCommentController('hubReview', 'Cortex Review');
    this.controller.options = { prompt: 'Comment on these lines', placeHolder: 'What should change here? Kept as not sent until you press Send Feedback.' };
    // Master may comment on any line of the `now` page of a file in review, or of what a deleted file held.
    this.controller.commentingRangeProvider = {
      provideCommentingRanges: (document) => {
        const at = pageHere(this.model.place, document.uri);
        if (!at || !this.model.find(at.rel) || at.side !== commentSide(this.model.find(at.rel))) return [];
        return [new vscode.Range(0, 0, Math.max(document.lineCount - 1, 0), 0)];
      },
    };
  }

  get size(): number {
    return this.threads.size;
  }

  /** The threads shown now, for the tests. */
  shown(): Array<{ rel: string; anchor?: Anchor; thread: vscode.CommentThread }> {
    return [...this.threads.values()];
  }

  /**
   * Is master editing an unsent comment now (of that file, when one is named)? Its box holds words
   * not saved yet: nothing that would send the comment runs meanwhile.
   */
  editingAny(rel?: string): boolean {
    const open = this.model.unsentOf(rel).filter((u) => this.editing.has(u.id));
    return open.length > 0;
  }

  dispose(): void {
    this.clear();
    this.controller.dispose();
  }

  private clear(): void {
    for (const t of this.threads.values()) t.thread.dispose();
    this.threads.clear();
    for (const box of this.boxes.keys()) box.dispose();
    this.boxes.clear();
  }

  /**
   * Opens a new comment box on lines of a page of the review, as an Explain or an Approve of that
   * passage: master may add words, and its button (or Add Comment) keeps it as not sent. A box
   * opened before and left empty gives way to it.
   */
  openBox(kind: Exclude<CommentKind, 'comment'>, uri: vscode.Uri, first: number, last: number): vscode.CommentThread {
    for (const box of this.boxes.keys()) box.dispose();
    this.boxes.clear();
    const box = this.controller.createCommentThread(uri, new vscode.Range(first, 0, last, 0), []);
    box.canReply = true;
    box.label = BOX_LABEL[kind];
    box.contextValue = `box-${kind}`;
    box.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    this.boxes.set(box, { kind, first, last });
    return box;
  }

  /** The kind a box was opened for; undefined for a box master opened or a thread. */
  boxKind(thread: vscode.CommentThread): Exclude<CommentKind, 'comment'> | undefined {
    return this.boxes.get(thread)?.kind;
  }

  /** Brings the threads in line with master's comments not sent. Calls during a pass are folded into one more pass. */
  render(): Promise<void> {
    if (this.rendering) {
      this.again = true;
      return this.rendering;
    }
    this.rendering = (async () => {
      do {
        this.again = false;
        await this.pass();
      } while (this.again);
    })().finally(() => (this.rendering = undefined));
    return this.rendering;
  }

  private async pass(): Promise<void> {
    const place = this.model.place;
    if (!place) return this.clear();
    const groups = new Map<string, { rel: string; anchor?: Anchor; unsent: Unsent[] }>();
    const inReview = new Set<string>();
    const gone = new Set<string>();
    for (const item of this.model.items) {
      const { rel } = splitItem(item.item);
      inReview.add(rel);
      if (isGone(item)) gone.add(rel);
    }
    // Only what is not sent yet is drawn, each comment in the thread of its passage. The comments
    // the hub holds on an item were sent: they are the holder's now, and no thread shows them.
    for (const u of this.model.unsentOf()) {
      if (!inReview.has(u.rel)) continue;
      const key = `${u.rel}\n${anchorKey(u.anchor)}`;
      const group = groups.get(key) ?? { rel: u.rel, anchor: u.anchor, unsent: [] };
      groups.set(key, group);
      group.unsent.push(u);
    }
    for (const id of [...this.editing]) if (!this.model.unsentOf().some((u) => u.id === id)) this.editing.delete(id);
    for (const [key, shown] of this.threads) {
      if (!groups.has(key)) {
        shown.thread.dispose();
        this.threads.delete(key);
      }
    }
    // The lines are read from the file itself, not through its page: drawing a thread records nothing
    // as shown. A deleted file's are read from what it held.
    const texts = new Map<string, Promise<string[] | undefined>>();
    const linesOf = (rel: string) => {
      if (!texts.has(rel)) {
        const read = gone.has(rel) ? (this.held ? this.held(rel) : Promise.reject(new Error('none'))) : fs.readFile(path.join(place.root, rel));
        texts.set(
          rel,
          read.then(
            (t) => t.toString('utf8').split(/\r?\n/),
            () => undefined,
          ),
        );
      }
      return texts.get(rel)!;
    };
    for (const [key, group] of groups) {
      const lines = await linesOf(group.rel);
      if (this.model.place !== place) return; // the window's review moved meanwhile: the next pass draws it
      if (!lines) {
        // A file that is gone or cannot be read has no lines to put the comment on: its row says so.
        this.threads.get(key)?.thread.dispose();
        this.threads.delete(key);
        continue;
      }
      const at: Located = group.anchor ? locateAnchor(lines, group.anchor) : { start: 0, end: 0, outdated: false, unsure: false };
      const range = new vscode.Range(at.start, 0, at.end, 0);
      const uri = sideUri(place, group.rel, gone.has(group.rel) ? 'base' : 'now');
      let shown = this.threads.get(key);
      if (shown && shown.thread.uri.toString() !== uri.toString()) {
        shown.thread.dispose();
        shown = undefined;
      }
      if (!shown) {
        shown = { thread: this.controller.createCommentThread(uri, range, []), rel: group.rel, anchor: group.anchor };
        this.threads.set(key, shown);
      }
      const { thread } = shown;
      thread.range = range;
      const drawn = JSON.stringify(group.unsent.map((u) => [u.id, u.kind, u.text, this.editing.has(u.id)]));
      if (shown.drawn !== drawn) {
        shown.drawn = drawn;
        thread.comments = group.unsent.map((u): DrawnComment => {
          const editing = this.editing.has(u.id);
          const label = u.kind === 'reject' ? 'Rejected · not sent' : u.kind === 'comment' ? 'not sent' : `${KIND_LABEL[u.kind]} · not sent`;
          return {
            body: editing ? u.text : new vscode.MarkdownString(u.text || `_${EMPTY_WORDS[u.kind]}._`),
            mode: editing ? vscode.CommentMode.Editing : vscode.CommentMode.Preview,
            author: { name: 'master' },
            label,
            // (A reject has no words to edit: Remove alone.)
            contextValue: u.kind === 'reject' ? 'unsent-reject' : 'unsent',
            timestamp: u.at ? new Date(u.at) : undefined,
            unsentId: u.id,
          };
        });
      }
      thread.canReply = true; // a reply is another comment on the same passage
      thread.contextValue = 'review';
      // (Every comment of a thread is one not sent: the label counts them as the row does.)
      thread.label = [`${group.unsent.length} not sent`, placeWords(group.anchor, at)].filter(Boolean).join(' · ');
    }
  }

  /** The passage of one of the threads shown; undefined for a new comment box. */
  private ours(thread: vscode.CommentThread): Shown | undefined {
    for (const shown of this.threads.values()) if (shown.thread === thread) return shown;
    return undefined;
  }

  /**
   * Master pressed Add Comment (or Ctrl+Enter), Explain This or Approve These Lines, in a new box or
   * in a thread. In a thread the comment is on that thread's passage; in a new box on the lines of
   * the box. A box opened for a kind (Alt+E, Alt+A) keeps that kind on Add Comment. It is kept as
   * not sent, in its thread; nothing reaches the hub until master's Send. Throws, and keeps the
   * box, when it cannot be kept.
   */
  async submit(reply: vscode.CommentReply, asked?: Exclude<CommentKind, 'comment'>): Promise<Unsent> {
    const text = reply.text.trim();
    const box = this.boxes.get(reply.thread);
    const kind: CommentKind = asked ?? box?.kind ?? 'comment';
    if (!text && kind === 'comment') throw new Error('A comment needs words: to reject the file, use Reject');
    const at = pageHere(this.model.place, reply.thread.uri);
    if (!at || at.side !== commentSide(this.model.find(at.rel))) throw new Error('This page is no file of the review this window shows');
    const known = this.ours(reply.thread);
    let anchor: Anchor | undefined;
    if (known) anchor = known.anchor;
    else if (box || reply.thread.range) {
      const document = await vscode.workspace.openTextDocument(reply.thread.uri);
      const lines = document.getText().split(/\r?\n/);
      if (box) anchor = makeAnchor(lines, box.first, box.last);
      else {
        const r = reply.thread.range!;
        // A selection that ends at the start of a line does not take that line in.
        const end = r.end.line > r.start.line && r.end.character === 0 ? r.end.line - 1 : r.end.line;
        anchor = makeAnchor(lines, r.start.line, end);
      }
    }
    const kept = this.model.comment(at.rel, anchor, text, kind);
    this.boxes.delete(reply.thread);
    if (!known) reply.thread.dispose(); // the comment is drawn in its own thread
    await this.render();
    return kept;
  }

  /** The unsent comment a menu of a comment is on; undefined for anything that is no comment drawn here. */
  private unsentId(c: unknown): string | undefined {
    const id = c && typeof c === 'object' ? (c as DrawnComment).unsentId : undefined;
    return typeof id === 'string' ? id : undefined;
  }

  /** Edit, on an unsent comment: its box opens for its words. */
  edit(c: unknown): Promise<void> {
    const id = this.unsentId(c);
    if (!id) return Promise.reject(new Error('Only a comment not sent yet can be edited'));
    this.editing.add(id);
    return this.render();
  }

  /** Save, in the box of an unsent comment: its new words are kept, still not sent. */
  save(c: unknown): Promise<void> {
    const id = this.unsentId(c);
    if (!id) return Promise.reject(new Error('Only a comment not sent yet can be edited'));
    this.model.editUnsent(id, bodyText(c as vscode.Comment));
    this.editing.delete(id);
    return this.render();
  }

  /** Cancel, in the box of an unsent comment: its words stay as they were. */
  cancel(c: unknown): Promise<void> {
    const id = this.unsentId(c);
    if (id) this.editing.delete(id);
    return this.render();
  }

  /** Remove, on an unsent comment: it is dropped and never sent. */
  remove(c: unknown): Promise<void> {
    const id = this.unsentId(c);
    if (!id) return Promise.reject(new Error('Only a comment not sent yet can be removed'));
    this.model.removeUnsent(id);
    this.editing.delete(id);
    return this.render();
  }
}
