// What the page asks the library project's coordinator for, worked out from the answers alone: who is reached (the
// terminal its session named), and the one line each asking is. The hub sends a line to that terminal and wakes it;
// the coordinator's playbook (`/cortex-read`) reads each line as master's words. No DOM, and nothing of a view:
// unit-tested (test/read/unit/coordinator.test.ts).
import { LINE_MAX } from './api.ts';
import type { Coordinator, Paper } from './types.ts';

/** How a session becomes the coordinator, said where nothing can be asked without one. */
export const START_COORDINATOR = 'Type /cortex-read in a session at the workspace\'s top: it becomes the coordinator and names its terminal.';

/** The line under a view's head: that the coordinator is named, or that none is. '' until it is read. `what`: what the
 *  view asks for ("reads", "lesson levels", "tasks"); a task waits in the papers service, a line from the page does not. */
export function coordinatorWords(c: Pick<Coordinator, 'terminal'> | null, what = 'reads'): string {
  if (!c) return '';
  if (c.terminal) return `Coordinator: named, at terminal ${c.terminal}`;
  return what === 'tasks' ? `No coordinator is named: a task you start waits until one is. ${START_COORDINATOR}`
    : `No coordinator is named: ${what} cannot be asked from the page until one is. ${START_COORDINATOR}`;
}

/** What the page says when the hub took no line: no coordinator is named (409), or Orca did not carry it. */
export const notSentWords = (none: boolean, why: string): string =>
  (none ? `Not sent: no coordinator is reached. ${START_COORDINATOR}` : `Not sent: ${why}`);

/** A text as one line the hub takes: no control character, runs of blanks as one, at most `most` characters. */
export function oneLine(text: string, most: number = LINE_MAX): string {
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
}

const HEAD = 'Read page · ';

/** The line that asks for a paper's read: "Read page · read <citekey> (Zotero key <KEY>): <title>"; `again` for a paper
 *  read before. */
export const readLine = (p: Pick<Paper, 'key' | 'citekey' | 'title'>, again: boolean): string =>
  oneLine(`${HEAD}read${again ? ' again' : ''} ${p.citekey} (Zotero key ${p.key}): ${p.title || p.key}`);

/** The line that asks for a level of a lesson: "Read page · lesson <topic>: <the level in words>". */
export const lessonLine = (topic: string, level: string): string => oneLine(`${HEAD}lesson ${topic}: ${level}`);

/** The line that asks for a math chapter: "Read page · math chapter <topic>". */
export const mathLine = (topic: string): string => oneLine(`${HEAD}math chapter ${topic}`);

/** The quote of an Ask holds at most this many characters in the line; the lines it names say where it stands. */
const QUOTE_MAX = 300;

/** The line of an Ask on a finished chapter: "Read page · an Ask on openspec/<path>, lines <a>-<b>, on "<quote>":
 *  <question>". An empty question asks to explain the passage. */
export function askLine(path: string, lines: readonly [number, number], quote: string, question: string): string {
  const q = oneLine(quote, QUOTE_MAX).replace(/"/g, '\'');
  return oneLine(`${HEAD}an Ask on openspec/${path}, lines ${lines[0]}-${lines[1]}, on "${q}": ${question.trim() || 'Explain this passage'}`);
}
