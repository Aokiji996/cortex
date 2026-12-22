// A task-list line of a markdown file (`- [ ] …`, `- [x] …`), as the vault's view reads it before it
// asks the hub to tick or untick the line (`POST /v1/vault/tick`). Pure: no state, no request.

/** A task-list line of markdown: its indent and bullet, the box's character, the rest. */
const TASK = /^(\s*[-*+]\s+\[)([ xX])(\].*)$/;

/** The task-list line a drawn box stands on: the line's number, counted from 1, its text as the file holds it, and
 *  whether its box is ticked. Null when the line the doc names is no task-list line. */
export function taskAt(text: string, line: number): { line: number; was: string; checked: boolean } | null {
  const was = (text.split('\n')[line - 1] ?? '').replace(/\r$/, ''), m = TASK.exec(was);
  return m ? { line, was, checked: m[2] !== ' ' } : null;
}
