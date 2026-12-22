// The rows of the inbox and of a project's or a worktree's list. Code files are never listed one by
// one: the code items gather into one row per project and worktree, standing where its first file
// stands, whose link opens VS Code on that worktree's folder (README, "Code review: one entry per
// worktree"). The inbox stands in sections (`sectionsOf`): questions, what is to review, things done;
// each keeps the hub's order (master's priority of the project, then oldest first). A "things done"
// notice leaves when master presses I know.
import { byShort } from './facts.ts';
import { shortName } from './names.ts';
import type { InboxEntry, Item, Notice, NoticeEntry, Question, State } from './types.ts';
import type { Route } from './route.ts';
import { firstWords, plural } from './text.ts';
import { codeIsBack, worktreeWaits, type WorktreeWaits } from './tree.ts';

export type ItemRow = { type: 'item'; key: string; at: string; item: Item };
export type CodeRow = { type: 'code'; key: string; at: string; project: string; worktree: string; count: number; label: string };
export type QuestionRow = { type: 'question'; key: string; at: string; question: Question };
/** A "things done" notice: its holder's words. */
export type NoticeRow = { type: 'notice'; key: string; at: string; notice: Notice };
export type Row = ItemRow | CodeRow | QuestionRow | NoticeRow;

export const itemKey = (project: string, item: string): string => `i:${project}\u001f${item}`;
export const codeKey = (project: string, worktree: string): string => `c:${project}\u001f${worktree}`;
export const questionKey = (id: number): string => `q:${id}`;
export const noticeKey = (id: number): string => `n:${id}`;

/** The project a row belongs to. */
export const projectOfRow = (r: Row): string =>
  (r.type === 'item' ? r.item.project : r.type === 'code' ? r.project : r.type === 'question' ? r.question.project : r.notice.project);

/** Opens VS Code on a worktree's folder, by the path the hub answers for it (`GET …/worktrees`): the review plugin
 *  there shows that worktree's changed code. */
export function vscodeLink(path: string): string {
  return `vscode://file${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** The words of a code row: `compare-losses · 4 code files`. */
export const codeLabel = (worktree: string, count: number): string => `${worktree} · ${plural(count, 'code file')}`;

const byAt = <T extends { at: string }>(list: T[]): T[] => [...list].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

/** Items as rows, in the order given, the code items gathered per project and worktree at the place of the first. */
function gather(entries: ({ at: string } & ({ item: Item } | { question: Question }))[]): Row[] {
  const rows: Row[] = [], code = new Map<string, CodeRow>();
  for (const e of entries) {
    if ('question' in e) { rows.push({ type: 'question', key: questionKey(e.question.id), at: e.at, question: e.question }); continue; }
    const it = e.item;
    if (it.kind !== 'code') { rows.push({ type: 'item', key: itemKey(it.project, it.item), at: e.at, item: it }); continue; }
    const wt = it.worktree, key = codeKey(it.project, wt), had = code.get(key);
    if (had) { had.count++; had.label = codeLabel(wt, had.count); continue; }
    const row: CodeRow = { type: 'code', key, at: e.at, project: it.project, worktree: wt, count: 1, label: codeLabel(wt, 1) };
    code.set(key, row);
    rows.push(row);
  }
  return rows;
}

/** The inbox's rows in the hub's order: by master's priority of the project, higher first, then oldest first. A
 *  worktree's code row stands where its first file stands. */
export function inboxRows(entries: InboxEntry[]): Row[] {
  return gather(entries.map((e) => (e.type === 'item' ? { at: e.at, item: e.item } : { at: e.at, question: e.question })));
}

/** The hub's inbox supplies only items in review. Use the projects' code items to leave out worktrees sent back. */
export function waitingInbox(entries: InboxEntry[], codeByProject: ReadonlyMap<string, readonly Item[]>): InboxEntry[] {
  const waits = new Map([...codeByProject].map(([project, items]) => [project, worktreeWaits(items)]));
  return entries.filter((e) => {
    if (e.type !== 'item' || e.item.kind !== 'code') return true;
    const projectWaits = waits.get(e.item.project);
    return !projectWaits || !codeIsBack(e.item, projectWaits);
  });
}

/** Items by state, each group as rows (code gathered per worktree within its state). `evidence`: files that are
 *  evidence, read and never decided on. */
export function projectRows(items: Item[], waits: WorktreeWaits = worktreeWaits(items)): Record<State, Row[]> {
  const of = (s: State) => gather(byAt(items.filter((i) => i.state === s && (s !== 'needs_review' || !codeIsBack(i, waits)))
    .map((item) => ({ at: item.at, item }))));
  return { needs_review: of('needs_review'), commented: of('commented'), approved: of('approved'), evidence: of('evidence'), standing: of('standing') };
}

/** The "things done" notices as rows, in the hub's order. A notice of another kind is passed over: the inbox lists
 *  `done` ones only. */
export function noticeRows(entries: readonly NoticeEntry[]): NoticeRow[] {
  const out: NoticeRow[] = [];
  for (const e of entries) if (e.type === 'notice' && e.notice?.kind === 'done') out.push({ type: 'notice', key: noticeKey(e.notice.id), at: e.at || e.notice.at || '', notice: e.notice });
  return out;
}

/** The inbox in its sections, each in the hub's order. */
export interface Sections { questions: QuestionRow[]; review: (ItemRow | CodeRow)[]; done: NoticeRow[] }

export function sectionsOf(inbox: InboxEntry[], notices: readonly NoticeEntry[] = []): Sections {
  const rows = inboxRows(inbox);
  return {
    questions: rows.filter((r): r is QuestionRow => r.type === 'question'),
    review: rows.filter((r): r is ItemRow | CodeRow => r.type === 'item' || r.type === 'code'),
    done: noticeRows(notices),
  };
}

/** Every row of the inbox, as its sections stand: what the side menu and the title count. */
export function allRows(inbox: InboxEntry[], notices: readonly NoticeEntry[] = []): Row[] {
  const s = sectionsOf(inbox, notices);
  return [...s.questions, ...s.review, ...s.done];
}

/** How many rows of the inbox wait in each project. */
export function waitingByProject(rows: readonly Row[]): Record<string, number> {
  const n: Record<string, number> = {};
  for (const r of rows) {
    const p = projectOfRow(r);
    n[p] = (n[p] ?? 0) + 1;
  }
  return n;
}

const CLIENT_NAME: Record<string, string> = { cc: 'Claude Code', cx: 'Codex', ag: 'Antigravity' };
/** An agent's type as master reads it: `cx` is Codex; a type the page does not know keeps its name. */
export const clientName = (client: string): string => CLIENT_NAME[client] ?? client;

/** A "things done" notice in words: "vggt_any / add-head · things done", its holder's words, and who says them
 *  ("Codex says"). */
export function doneWords(n: Notice): { head: string; text: string; by: string } {
  return { head: `${n.project} / ${n.worktree} · things done`, text: (n.text ?? '').trim(), by: n.agent ? `${clientName(n.agent)} says` : '' };
}

/** Whether a row can be approved or rejected from the list: a file needs its hash (an outer thing has none). */
export const decidable = (it: Item): boolean => it.kind === 'outer' || !!it.hash;

/** A browser notification of something that came to wait for master: its words and where a click on it leads. */
export interface News { key: string; title: string; body: string; route: Route }

/** The rows of the inbox that were not there before: what came to wait for master since the last read. The items and
 *  the questions in the hub's order, then things done. */
export function newWaiting(before: InboxEntry[], after: InboxEntry[], noticesBefore: readonly NoticeEntry[] = [], noticesAfter: readonly NoticeEntry[] = []): News[] {
  const had = new Set(allRows(before, noticesBefore).map((r) => r.key));
  const out: News[] = [];
  for (const r of [...inboxRows(after), ...noticeRows(noticesAfter)]) {
    if (had.has(r.key)) continue;
    if (r.type === 'notice') {
      const w = doneWords(r.notice);
      out.push({ key: r.key, title: `${r.notice.project}: things done`, body: firstWords(w.text, 160) || r.notice.worktree, route: { view: 'inbox' } });
    } else if (r.type === 'item') out.push({ key: r.key, title: `Review ${shortName(r.item.item)}`, body: [r.item.project, r.item.worktree, byShort(r.item)].filter(Boolean).join(' · '), route: { view: 'item', project: r.item.project, item: r.item.item } });
    else if (r.type === 'code') out.push({ key: r.key, title: `Code to review in ${r.project}`, body: `${r.label}, in VS Code`, route: { view: 'worktree', project: r.project, worktree: r.worktree } });
    else out.push({ key: r.key, title: `${clientName(r.question.by)} asks in ${r.question.project}`, body: firstWords(r.question.question, 120), route: { view: 'question', id: r.question.id } });
  }
  return out;
}
