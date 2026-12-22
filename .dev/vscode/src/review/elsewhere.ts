// Where master went after a key. Ported as it was from the older Hub Review 0.13.8
// (src/review/elsewhere.ts).
//
// A key of the review is pressed with the keyboard in a page of the review (the rule it is bound
// under says so), and the review then brings the next file to the front (a, r, j, k) or the same
// file shown otherwise (h). VS Code puts the keyboard into the text of a file it brings whenever
// the keyboard was anywhere in the editor (the text, its search box, a comment box). So the file
// comes without the keyboard when, since the key:
//
// - another tab is in front (a new text, a file of master's own);
// - another window has the keyboard;
// - master typed into a comment box or into a text, since the key or just before it (the key
//   reaches the review a moment after it is pressed, and master may already be elsewhere then),
//   and has not left it since.
//
// A file brought later than LATE_MS after the key comes without the keyboard too: master may be in
// the command list, the search over all files or the terminal, which have no text document here.

export const WRITING_MS = 1000;
/** A file brought this long after the key comes without the keyboard. */
export const LATE_MS = 50;

export interface Mark {
  /** The tab in front when the key was taken. */
  readonly tab: string;
  readonly at: number;
}

export class Elsewhere {
  /** When master last wrote in each place: a comment box, or a text that is not the review's. */
  private readonly writes = new Map<string, number>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Master wrote in a comment box or a text (`where`: which). */
  wrote(where = ''): void {
    this.writes.set(where, this.now());
  }

  /** Master left the place: the text put back as it was or closed, the comment box closed. What was written there no longer counts. */
  left(where: string): void {
    this.writes.delete(where);
  }

  /** The key was taken, with this tab in front. */
  mark(tab: string): Mark {
    return { tab, at: this.now() };
  }

  /** Why the file does not take the keyboard now; undefined when master is still where the key was pressed. */
  why(key: Mark, tab: string, windowFocused: boolean): string | undefined {
    if (tab !== key.tab) return 'another tab is in front';
    if (!windowFocused) return 'another window has the keyboard';
    if ([...this.writes.values()].some((at) => at >= key.at - WRITING_MS)) return 'you are writing';
    return undefined;
  }

  /** Is it too late after the key for the file to take the keyboard? */
  late(key: Mark): boolean {
    return this.now() - key.at > LATE_MS;
  }
}

/** The words an input method commits at once: Chinese, Japanese and Korean script. */
const COMPOSED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]+$/u;

/**
 * Whether a change of a text is typing: a letter or two at a time, or one phrase an input method
 * commits at once (up to 32 characters of Chinese, Japanese or Korean script, on one line, over the
 * letters it was composed from). Not a text set whole: a page read again, a file that changed on
 * disk, a text put back, a draft VS Code puts back into a comment box, a paste of lines.
 */
export function typed(changes: ReadonlyArray<{ text: string; rangeLength: number }>): boolean {
  if (!changes.length) return false;
  return changes.every((c) => (c.text.length <= 2 && c.rangeLength <= 2) || (c.text.length <= 32 && c.rangeLength <= 64 && COMPOSED.test(c.text)));
}
