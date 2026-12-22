// The keys of the review: which there are, the one rule they are bound under, what the status bar
// says of them, and the file in front that came without the keyboard.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ReviewFront } from '../src/review/front.ts';
import { KEYS, KEYS_WHEN, keysLine, KEYS_WHERE, LINES_WHEN, NO_LINES_WHEN } from '../src/review/keys.ts';

const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')) as {
  contributes: { keybindings: Array<{ command: string; key: string; when: string; args?: unknown }>; commands: Array<{ command: string; title: string }> };
};

describe('the keys of the review', () => {
  it('are a, r, j, k, h and s, each bound with an Alt twin to its command under the one rule', () => {
    expect(KEYS).toEqual({ approve: 'a', reject: 'r', next: 'j', previous: 'k', mode: 'h', send: 's' });
    const commands = { a: 'hubReview.approveInFront', r: 'hubReview.rejectInFront', j: 'hubReview.next', k: 'hubReview.previous', h: 'hubReview.switchMode', s: 'hubReview.sendAndClose' };
    const bound = pkg.contributes.keybindings;
    // each letter and its Alt twin, and Alt+A and Alt+E on selected lines
    expect(bound).toHaveLength(2 * Object.keys(commands).length + 2);
    for (const [letter, command] of Object.entries(commands)) {
      expect(bound.filter((b) => b.key === letter)).toEqual([{ command, key: letter, args: { key: true }, when: KEYS_WHEN }]);
      if (letter !== 'a') expect(bound.filter((b) => b.key === `alt+${letter}`)).toEqual([{ command, key: `alt+${letter}`, args: { key: true }, when: KEYS_WHEN }]);
    }
  });

  it('Alt+A approves the file in front with nothing selected, and opens Approve on lines selected; Alt+E opens Explain on them, and is no key of the review without', () => {
    expect(LINES_WHEN).toBe(`${KEYS_WHEN} && editorHasSelection`);
    expect(NO_LINES_WHEN).toBe(`${KEYS_WHEN} && !editorHasSelection`);
    const bound = pkg.contributes.keybindings;
    expect(bound.filter((b) => b.key === 'alt+a')).toEqual([
      { command: 'hubReview.approveInFront', key: 'alt+a', args: { key: true }, when: NO_LINES_WHEN },
      { command: 'hubReview.approveLines', key: 'alt+a', args: { key: true }, when: LINES_WHEN },
    ]);
    expect(bound.filter((b) => b.key === 'alt+e')).toEqual([{ command: 'hubReview.explain', key: 'alt+e', args: { key: true }, when: LINES_WHEN }]);
  });

  it('act only in a page of this window\'s review that has the keyboard: not a comment box, the command list, the terminal, a view, or a read-only file of master\'s own', () => {
    expect(KEYS_WHEN).toBe("hubReview.reviewKeys && editorTextFocus && resourceScheme == 'hub-review' && !commentEditorFocused && !inQuickOpen && !terminalFocus && focusedView == ''");
    expect(KEYS_WHEN).not.toContain('editorReadonly');
  });

  it('each command that has a key says it in its name, where the command list shows it', () => {
    const title = (id: string) => pkg.contributes.commands.find((c) => c.command === id)!.title;
    expect(['approveInFront', 'rejectInFront', 'next', 'previous', 'switchMode', 'sendAndClose'].map((c) => title(`hubReview.${c}`))).toEqual([
      'Approve the File in Front (A or Alt+A)',
      'Reject the File in Front (R or Alt+R)',
      'Next File to Review (J or Alt+J)',
      'Previous File to Review (K or Alt+K)',
      'Switch Between the Diff and the File Now (H or Alt+H)',
      'Send Feedback and Close (S or Alt+S)',
    ]);
  });

  it('are named in the status bar: h by what it brings, and not on a file that has no diff', () => {
    expect(keysLine('diff')).toBe('a approve · r reject · j next · k previous · h file now · s send');
    expect(keysLine('now')).toBe('a approve · r reject · j next · k previous · h the diff · s send');
    expect(keysLine('')).toBe('a approve · r reject · j next · k previous · s send');
    // under the pointer: where they work, the Alt twins, and what to do in a Chinese input mode
    expect(KEYS_WHERE).toMatch(/page of the review has the keyboard/);
    expect(KEYS_WHERE).toMatch(/comment box.*command list.*terminal/);
    expect(KEYS_WHERE).toMatch(/Alt\+A, Alt\+R, Alt\+J, Alt\+K, Alt\+H and Alt\+S do the same/);
    expect(KEYS_WHERE).toMatch(/With lines selected, Alt\+A .* approve those lines alone, and Alt\+E .* explained/);
    expect(KEYS_WHERE).toMatch(/Chinese input mode.*Escape/);
  });
});

describe('the file in front, as the keys left it', () => {
  it('came without the keyboard until the keyboard reaches it, another file comes, or it leaves the front', () => {
    const front = new ReviewFront();
    front.brought('src/b.ts', 'you are writing');
    expect([front.quiet, front.why]).toEqual(['src/b.ts', 'you are writing']);
    front.focused('src/a.ts'); // another file: nothing changes
    expect(front.quiet).toBe('src/b.ts');
    front.inFront('src/b.ts');
    expect(front.quiet).toBe('src/b.ts');
    front.focused('src/b.ts');
    expect(front.quiet).toBeUndefined();
    front.brought('src/c.ts', 'another window has the keyboard');
    front.brought('src/d.ts');
    expect(front.quiet).toBeUndefined();
    front.brought('src/e.ts', 'it came late after the key');
    front.inFront(undefined);
    expect(front.quiet).toBeUndefined();
  });
});
