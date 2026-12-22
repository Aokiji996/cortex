// The shapes of the hub's answers that a code review uses (.dev/contract/README.md, HTTP).

export interface Project {
  id: string;
  /** The project's folder, a full path: one git repository, whose main checkout is never reviewed. */
  repo: string;
  /** The main checkout's `openspec` folder: a full path. */
  docs: string;
  /** False for a project whose folder is gone: nothing of it is watched. */
  there: boolean;
  /** Master's order of the projects, higher standing higher. */
  priority: number;
  /** How many of its approvals wait for master's Send. */
  held: number;
}

/** An agent's type: the CLI it runs in. `cc` is Claude Code, `cx` Codex, `ag` Antigravity. */
export type AgentType = 'cc' | 'cx' | 'ag';

/** The agent that holds a worktree: its type, the terminal it runs in ('' when it named none), which holder of the worktree it is, and since when. */
export interface Holder {
  client: AgentType | string;
  terminal: string;
  gen: number;
  since: string;
}

/** A project's worktree as `GET …/worktrees` answers it: a linked git worktree, wherever its folder lies. */
export interface Worktree {
  /** The last part of its folder's path. */
  name: string;
  /** Its folder: a full path. */
  path: string;
  branch: string;
  head: string;
  /** The agent that holds it; null when none does. */
  holder: Holder | null;
  /** The names of its OpenSpec changes. */
  openspec: string[];
  /** Its items in `needs_review`, `commented` and `approved`, of every kind. */
  waits: number;
  commented: number;
  approved: number;
  /** Its approvals that wait for master's Send. */
  held: number;
  /** How many things master sent and its holder has not read, and since when ('' when none). */
  unread: number;
  unread_since: string;
  /** It has items, every one approved and sent, none holding comments and none whose note waits. */
  settled: boolean;
}

/** The state of an item of kind `code`. (The hub's other states, `evidence` and `standing` (a LaTeX document's PDF, open for comments), are of documents under `openspec/` alone: no code item has them, and this extension asks for code alone.) */
export type State = 'needs_review' | 'commented' | 'approved';

/** A comment's kind: a comment, master asking for the passage to be explained, or master approving that passage alone. */
export type CommentKind = 'comment' | 'explain' | 'approve';

/**
 * Where a comment on code points: the file's lines, counted from 1, both included, the text of
 * those lines (at most 20), and the words right before and after it (src/review/anchor.ts). The
 * contract's passage anchor; `nth` is the page's, read and never written here.
 */
export interface Anchor {
  lines: [number, number];
  quote?: string;
  prefix?: string;
  suffix?: string;
  nth?: number;
}

export interface Comment {
  id: number;
  kind: CommentKind;
  /** Absent for a comment on the whole file. */
  anchor?: Anchor;
  text: string;
  at: string;
}

/** A clean check of the file as it is now, by an agent of another type than the worktree's holder: the checker's type, and when. */
export interface Check {
  by: AgentType | string;
  at: string;
}

export interface Item {
  project: string;
  /** `<worktree>:<path>`, the path from the worktree's top. */
  item: string;
  /** The worktree it belongs to. */
  worktree: string;
  kind: string;
  state: State;
  /** The type of the holder that last put it in review; '' when no agent did. */
  by: AgentType | string;
  /** The git blob of the content master last approved; empty when never. */
  base: string;
  at: string;
  /** The git blob of the file now (`gone` for a deleted file); absent when the hub could not read it at that moment. */
  hash?: string;
  comments: Comment[];
  /** Approved and not yet carried by master's Send. */
  held: boolean;
  /** Master's note on the approval, and whether the agent made it. */
  note?: string;
  note_done?: boolean;
  /** An agent marked the file and it is still as marked; false when no agent did or it changed since. */
  marked: boolean;
  /** The file was deleted: a deletion master decides. */
  gone: boolean;
  /** How master last decided on it, when it waits again after a change: `approved`, `commented` or ''. */
  last: 'approved' | 'commented' | '';
  /** The file stands in what it is compared with: the merge base of the worktree and the main checkout. */
  baseline: boolean;
  /** The clean check that stands on the file as it is now; null when none does. */
  check: Check | null;
  /** Master approved it while no clean check stood on it. */
  unchecked: boolean;
}

/** One item's round of master's comments, as a request sends it: the item, the hash of what master was shown (`gone` for a deletion), the comments. */
export interface Round {
  item: string;
  hash: string;
  comments: Array<{ kind?: CommentKind; anchor?: Anchor; text: string }>;
}

/** What master's Send carried: the items it wrote or released, and how many comments and approvals. */
export interface SendAnswer {
  items: Item[];
  comments: number;
  approvals: number;
}

/** A file's bytes as the hub served them, with the hash it named for them. */
export interface Served {
  bytes: Buffer;
  hash: string;
}

/** The bytes a file is compared with (`file?base=1`): what master approved, or, never approved, the file at the merge base. */
export interface Base extends Served {
  from: 'approved' | 'baseline';
}

/** The file now; `gone` when it was deleted (a 404 with `X-Hub-Hash: gone`), its bytes then empty. */
export interface Now extends Served {
  gone?: boolean;
}

export interface StreamEvent {
  type: string;
  data: any;
}

/** A project's name, as the contract has it. */
export const isProject = (s: string): boolean => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s);
/** A worktree's name, as the contract has it: the last part of its folder's path. */
export const isWorktree = (s: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s);
