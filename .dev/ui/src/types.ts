// The hub's answers, as the contract (../../contract/README.md) gives them. Facts of the shapes: an
// item's name is `<worktree>:<path>`, the path as git writes it from the worktree's top
// (src/names.ts); `by` and a check's `by` are an agent's type (`cc`, `cx`, `ag`), `by` empty when no
// agent put the item in review; `hash` is left out for an outer thing and while a file is gone;
// `open` is there for an outer thing only; `context` is left out when empty; `base` is "" until the
// first approval; a quick reject is kept as a comment with the text "rejected".

import type { SignIn } from './signin.ts';

/** A project the hub found: `repo` its folder, `docs` the main checkout's `openspec` folder (what is merged), `there`
 *  false once its folder is gone (it can then be forgotten). `priority`: master's order, higher first, 0 until set.
 *  `held`: how many of its approvals wait for master's Send. */
export interface Project { id: string; repo: string; docs: string; there: boolean; priority: number; held: number; created_at?: string }

export type Kind = 'markdown' | 'latex' | 'pdf' | 'outer' | 'code' | 'image' | 'text';
/** `evidence`: a file of an evidence folder, read and commented on, never decided on. `standing`: the PDF of a LaTeX
 *  document of a worktree, open for master's comments at any time and waiting for no decision (contract, "A paper's
 *  PDF"). */
export type State = 'needs_review' | 'commented' | 'approved' | 'evidence' | 'standing';

/** A passage of a markdown doc, a LaTeX source or code (contract, "A comment's anchor"). `file`: on a paper's PDF, the
 *  source (a path from the worktree's top) the passage is of (contract, "A comment on a paper's source"). */
export interface Passage { lines: [number, number]; quote: string; prefix?: string; suffix?: string; nth?: number; file?: string }
/** A region of a PDF page, or of a LaTeX item's PDF: `rect` is [x, y, w, h] as fractions of the page from its upper left.
 *  `where`: the words the page gives the place, for an agent to read. */
/** `bands`: a region made by selecting words: the box of each line they cover, fractions of the page, so that they are
 *  underlined where they stand. */
export interface Region { page: number; rect: [number, number, number, number]; quote?: string; lines?: [number, number]; where?: string; bands?: [number, number, number, number][] }
/** A region of a picture: `rect` as fractions of the picture from its upper left (`w = h = 0` for a point), `size` its
 *  own pixels [w, h] as master saw it. */
export interface PictureRegion { rect: [number, number, number, number]; size: [number, number] }
export type Anchor = Passage | Region | PictureRegion;

/** The PDF master approved, to compare a PDF with: a pdf item's base, or the PDF kept beside a latex item at its
 *  approval; for an item never approved, the one at the merge base (`from: 'baseline'`). `none`: never approved
 *  (`first`), approved while no PDF was kept (`not-kept`), or a latex item never approved with no PDF at the merge base
 *  (`baseline`); `failed`: it could not be read from the hub. */
export type PdfBase = { bytes: ArrayBuffer; hash: string; from?: 'baseline' | 'commented' } | { none: 'first' | 'not-kept' | 'baseline' } | { failed: string };
/** `from: 'commented'`: a standing PDF compared with the PDF this browser kept when master's comments on it were sent. */

/** `kind`: `comment`, `explain` (master asks for the passage to be explained) or `approve` (master approves that passage
 *  alone); left out by a hub from before comment kinds, which means `comment`. `where`: the hub's words for a
 *  region of a picture or a PDF ("on figures/loss.png, the region at the upper left, 20% × 15% (…)"). */
export interface Comment { id: number; anchor?: unknown; text: string; at: string; kind?: 'comment' | 'explain' | 'approve'; where?: string; read?: boolean; source?: Source }

/** Where a comment on a region of a LaTeX document's PDF lies in the document's sources, as the hub found it at the
 *  Send: the file (from the worktree's top) and its lines, by SyncTeX or by the words under it; or why none was found.
 *  `by: 'master'`: a comment master made on a passage of a source itself, at that file and those lines. */
export interface Source { file?: string; lines?: [number, number]; by?: 'synctex' | 'words' | 'master'; unresolved?: string }

/** What an item says when its file is the PDF of a LaTeX document of its worktree: the document (from the worktree's
 *  top), the PDF's pages (0 when the hub cannot read them) and when the PDF was written. */
export interface Paper { document: string; pages: number; modified_at: string }

/** An agent's clean check of exactly the bytes an item holds now. */
export interface Check { by: string; at: string }

/** An item in review. `worktree`: the worktree it belongs to. `marked`: an agent put it in review as it is now. `gone`:
 *  the file was deleted (a deletion to decide). `last`: master's decision before it came back. `held`: approved, waiting
 *  for Send. `note`, `note_done`: master's note on the approval, and whether the agent made it. `check`: the check
 *  standing on it. `unchecked`: approved while no check stood on it. `baseline`: the file stands in what it is compared
 *  with. */
export interface Item {
  project: string; worktree: string; item: string; kind: Kind; state: State; by: string; base: string;
  open?: string; at: string; hash?: string; comments: Comment[] | null;
  marked?: boolean; gone?: boolean; last?: string; held?: boolean;
  note?: string; note_done?: boolean; check?: Check | null; unchecked?: boolean; baseline?: boolean;
  /** The file is the PDF of a LaTeX document of its worktree. */
  paper?: Paper;
}

export interface Option { key: string; label: string; detail?: string }
export interface Answer { options: string[]; labels: string[]; text: string }
/** `worktree`: the worktree it was asked from; `by`: the type of the holder that asked. */
export interface Question {
  id: number; project: string; worktree: string; by: string; question: string; context?: string;
  options: Option[]; choose: 'one' | 'several'; least: number; most: number;
  answer: Answer | null; at: string; answered_at?: string;
}

/** What needs master besides items and questions. `done`: things done in a worktree, said by its holder (`agent`, its
 *  type; `text`, its words), until master's "I know". `not_picked_up`: what master sent and the holder has not read. */
export interface Notice { id: number; project: string; worktree: string; kind: string; agent: string; text: string; at: string }

/** The build of a LaTeX document's PDF, as the hub does it by itself (contract, "Builds"). `worktree`: '' for the main
 *  checkout. `document`, `pdf`: the main `.tex` and its PDF, paths from the checkout's top. `state`: `built` (the PDF is
 *  the build of the sources as they are), `waiting` (due: a source changed), `building`, or `failed`. `errors`: a failed
 *  build's error lines from the log. `undefined`: a built document's undefined references and citations. */
export interface Build {
  worktree: string; document: string; pdf: string; state: 'built' | 'waiting' | 'building' | 'failed'; since: string;
  errors?: string[]; undefined?: string[];
}

/** The inbox's entries: items in review, questions not answered and "things done" notices. The store keeps the items
 *  and questions (`State.inbox`) and the notices beside them (`State.notices`), each in the hub's order; an entry of a
 *  type the page does not know is passed over. */
export type InboxEntry =
  | { type: 'item'; at: string; item: Item }
  | { type: 'question'; at: string; question: Question };
export type NoticeEntry = { type: 'notice'; at: string; notice: Notice };
/** Any entry the hub's inbox answers. */
export type AnyEntry = InboxEntry | NoticeEntry;

/** What a file of an `openspec` folder is, as the hub's `tree` names it. */
export type TreeType = 'markdown' | 'latex' | 'pdf' | 'image' | 'text' | 'other';
/** A file of an `openspec` folder (`tree`), by its path from that folder: not an item, whether or not it is in review.
 *  `evidence`: it is evidence, read and never decided on. */
export interface TreeFile { path: string; size: number; modified_at: string; type?: TreeType; evidence?: boolean }
/** An `openspec` folder as the page lists it (`GET /v1/projects/{id}/tree`): the main checkout's (what is merged), or
 *  with `worktree` one worktree's. `exists` is false when the folder is not there. */
export interface Tree { project: string; worktree?: string; docs: string; exists: boolean; truncated: boolean; files: TreeFile[] }

/** The agent that holds a worktree: its type (`client`), the terminal it runs in, which holder of the worktree it is
 *  (`gen`, from 1), and since when. */
export interface Holder { client: string; terminal: string; gen: number; since: string }
/** A worktree of a project (`GET /v1/projects/{id}/worktrees`): one line of work. `openspec`: the names of its OpenSpec
 *  changes. `waits`, `commented`, `approved`: its items by state. `held`: approvals waiting for Send. `unread`: how many
 *  things master sent that its holder has not read, `unread_since` since when. `settled`: it has items, every one
 *  approved and sent, none holding comments and none whose note waits. */
export interface Worktree {
  name: string; path: string; branch: string; head: string; holder: Holder | null; openspec: string[];
  waits: number; commented: number; approved: number; held: number; unread: number; unread_since: string; settled: boolean;
}
/** One worktree's page (`GET /v1/projects/{id}/worktrees/{name}`): the worktree, its items, its questions not yet
 *  dropped and its notices that stand. The hub answers the worktree's fields beside the three lists; `Api.worktree`
 *  puts them under `worktree`. */
export interface WorktreePage { project: string; worktree: Worktree; items: Item[]; questions: Question[]; notices: Notice[] }

/** A folder of the vault (`GET /v1/vault/tree?root=`): every folder under it and every file the page draws, named from
 *  the vault's top. */
export interface VaultTree { root: string; vault: string; exists: boolean; truncated: boolean; dirs: { path: string; parent: string }[]; files: TreeFile[] }

/** Master's away switch. */
export interface Away { away: boolean; since: string }
/** Notify's state as the page reads it (`readNotify` in away.ts): the switch, whether its channel is ready (or the name
 *  of the setting that is missing), the last result, and the messages that failed or may not have arrived. */
export type { Notify, NotifyLast, NotifyMessage } from './away.ts';

/** What master's Send carried. */
export interface SendResult { items: Item[]; questions: Question[]; comments: number; approvals: number; answers: number }

/** `notify`: `ready`, or `not ready` with the name of the setting that is missing. `vault`: the vault's folder. `orca`:
 *  whether the wake has a command (`ready` or `off`). `latexmk`: whether LaTeX documents are built (`ready` or `off`). */
export interface Health { ok: boolean; version: string; workspace?: string; notify?: string; vault?: string; orca?: string; latexmk?: string; synctex?: string; signIn?: SignIn }

export type ErrorCode = 'invalid' | 'not_found' | 'conflict' | 'changed' | 'replaced' | 'internal';
export interface ErrorBody { error: { code: ErrorCode; message: string } }

/** The stream's events (contract, HTTP: `GET /v1/stream`). The page takes each as a sign to read again, never as data;
 *  an event of another name is passed over. */
export const STREAM_TYPES = ['hello', 'inbox.changed', 'items.changed', 'questions.changed', 'projects.changed',
  'worktrees.changed', 'notices.changed', 'builds.changed', 'vault.changed', 'away.changed', 'notify.changed', 'coordinator.changed'] as const;
export type StreamType = (typeof STREAM_TYPES)[number];
