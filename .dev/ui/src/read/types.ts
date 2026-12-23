// What the papers service answers the read views (its own README, and the contract's "The papers service"), and the
// few shapes the views make of the hub's answers. The page's own types (src/types.ts) are not edited for them.
import type { TreeFile } from '../types.ts';

/** A folder of the library project's merged docs as the views take it: every folder under `root` and every file, each
 *  by its path from the `openspec` folder (`learn/spherical-harmonics/index.md`). `exists` false for a folder that is
 *  not there. `all`: every file of the merged docs by its path, under `root` or not. Made from the hub's `tree`
 *  (read/api.ts `docsTree`). */
export interface DocsTree {
  root: string; exists: boolean; truncated: boolean; all: string[];
  dirs: { path: string; parent: string }[];
  files: TreeFile[];
}

/** A text of the merged docs as the hub's `doc` serves it. */
export interface DocText { text: string; hash: string }

/** The coordinator of a project as the hub knows it (`GET /v1/projects/{id}/coordinator`): the terminal its session
 *  named, '' while none is named. */
export interface Coordinator { project: string; terminal: string; since: string }

/** The papers index's state (`GET /v1/papers`). `folder`: the reads folder's full path (the library project's
 *  `openspec/papers`); `upkeep`: the upkeep folder's; `reads`: how many reads name a paper; `unkeyed`: reads that name none. */
export interface Papers {
  folder: string; upkeep: string; reads: number; unkeyed: string[];
  state: 'ok' | 'stale' | 'none' | 'off' | string;
  version: number; read_at: string; checked_at: string; items: number; collections: number; excluded: string[]; problem: string;
}

/** A Zotero collection: its own papers (`items`) and its subtree's (`total`). `parent` is '' at the top. */
export interface Collection { key: string; name: string; path: string; parent: string; items: number; total: number }

/** A paper's read in the library project: `path` its name in the reads folder (`<citekey>.md`; in the project it is
 *  `openspec/papers/<path>`). */
export interface PaperRead {
  /** `code_url` and `project_url` are links, '' for none. */
  path: string; citekey: string; core_components: string; ai_score: number; code_url: string; project_url: string;
  contents: 'filled' | 'empty' | 'bad' | string;
}

/** What the venue watch found for a paper. */
export interface PaperWatch { state: string; venue: string; year: number | string | null; source: string; found_at: string; gone: boolean }

/** Whether master has read a paper, in the words of a note's `status` line: not read, being read, read. */
export type Status = 'no read' | 'reading' | 'finished';

/** What master says of a paper, by the names of the lines in its note in the vault; a rate is 1 to 10, 0 for none. */
export interface Own { status: Status; rate: number; interesting_rate: number }

/** A paper's note in the vault: its name in the vault's `02-papers`, why its lines are not read, when they are not, and
 *  the project page's link of its block ('' for none, and for a note of the five lines of before). */
export interface VaultNote { path: string; problem: string; project_url: string }

/** One paper of Zotero, with its PDF's attachment key, its read, its venue watch row, its note in the vault
 *  and what master says of it (none from a papers service older than these). */
export interface Paper extends Partial<Own> {
  key: string; citekey: string; type: string; title: string; authors: string[]; year: string; date: string;
  venue: string; doi: string; arxiv: string; url: string; collections: string[]; added: string; modified?: string;
  pdf: string; reads: number; read: PaperRead | null; watch: PaperWatch | null; vault_note?: VaultNote | null;
}

// ---- the Console's jobs and the candidates (the papers service's README: "The Console's jobs", "Candidates", "The needs") ----

/** One input of a job kind, as the Console draws it: `text`, `long_text`, `papers` (Zotero keys), `choice` (one of its
 *  options), `bool`, or `anchors` (the upkeep folder's anchors, by name, each an option with its description). */
export interface JobField { name: string; label: string; type: string; options: (string | { name: string; description: string })[]; required: boolean }

/** A kind of job (`GET /v1/papers/job-kinds`): `finds` it files candidates, `from_card` the Console starts it (an
 *  import starts from the candidates). */
export interface JobKind { kind: string; title: string; words: string; finds: boolean; from_card: boolean; fields: JobField[] }

export type JobState = 'asked' | 'running' | 'waiting' | 'done' | 'failed' | 'stopped';
export interface PreviewRow { id: string; text: string; link?: string }
export interface JobReport { text: string; links: { label: string; url: string }[]; failed: string[] }

/** A task of the library's upkeep. `stamp` names the preview that waits; `told` when a line of it last reached the
 *  project's coordinator ('' while one waits, and for a task the coordinator's side made); `agent` the agent that last
 *  changed it, or made it; `holder` the agent that last took it. */
export interface Job {
  id: number; project: string; kind: string; input: Record<string, unknown>; state: JobState; line: string;
  preview: PreviewRow[]; stamp: string; report: JobReport | null;
  told: string; agent: string | null; holder: string | null; held_at: string;
  started_at: string; ended_at: string; created_at: string; updated_at: string;
}

export type CandidateState = 'new' | 'dropped' | 'imported' | 'in_library';
/** A paper a search or the mail check found. `key`: its Zotero key once imported; `library_key`: the library's paper it
 *  matches; `import_job`: the import that holds it; `variants`: other identities its run gave it; `also`: later runs
 *  that found it again. */
export interface Candidate {
  id: number; title: string; authors: string[]; year: number | null; venue: string; doi: string; arxiv_id: string; url: string;
  pdf_url: string; abstract: string; relevance: number | null; why: string; sources: string[];
  state: CandidateState; key: string; library_key: string; import_job: number | null;
  variants: { title: string; doi: string; arxiv_id: string }[];
  also: { batch: number; at: string; why: string; sources: string[] }[];
}
export interface ProjectCandidate extends Candidate { batch: number }

/** One run that filed candidates. `filed` false while it still files; `partial` when it failed or was stopped. */
export interface CandidateBatch {
  id: number; job: number; kind: string; at: string; filed: boolean; partial: boolean; queries: string[];
  counts: { rows: number; new: number; dropped: number; imported: number; in_library: number; importing: number };
  given: number; known: number; merged: number;
}
/** `library`: `current` while the index's last look read Zotero, else `unknown`. */
export type LibraryKnown = 'current' | 'unknown';
export interface CandidateBatches { library: LibraryKnown; batches: CandidateBatch[] }
export interface CandidateBatchDetail extends CandidateBatch { library: LibraryKnown; candidates: Candidate[] }
export interface CandidateList { library: LibraryKnown; candidates: ProjectCandidate[] }
/** `candidate.changed` of the papers service's stream: `batch` null when every run may have changed. */
export interface CandidateChanged { project: string; batch: number | null }

/** A job row of the page's inbox (`GET /v1/papers/projects/{p}/needs`): `ident` names the need while it stands. */
export interface JobNeed { kind: 'job_waiting' | 'job_failed' | 'job_untold' | string; project: string; ident: string; job: number; title: string; since: string }
export interface JobNeeds { needs: JobNeed[]; count: number }
