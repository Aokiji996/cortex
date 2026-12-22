// Whether the window closes after `s` sent the worktree's feedback: each reason it stays,
// and none, from the old `windowStaysOpen` cases of the older Hub Review 0.13.8.
import { describe, expect, it } from 'vitest';
import { shellHasChildren, windowStaysOpen } from '../src/review/close.ts';

const root = '/work/repo/.worktrees/calib';
const folder = (fsPath: string, scheme = 'file') => ({ uri: { scheme, fsPath } });
const quiet = { debug: false, task: false };

describe('windowStaysOpen', () => {
  it('closes a window opened for the review on the worktree alone, with nothing running and nothing unsaved', () => {
    expect(windowStaysOpen(root, [folder(root)], true, false, quiet)).toBeUndefined();
    expect(windowStaysOpen(root, [folder(root + '/')], true, false)).toBeUndefined();
  });

  it('stays for each reason, said in words', () => {
    expect(windowStaysOpen(root, [folder(root)], true, true, quiet)).toBe('an editor has unsaved changes');
    expect(windowStaysOpen(root, [folder(root)], true, false, { ...quiet, terminal: 'bash' })).toBe('a program is running in the terminal bash');
    expect(windowStaysOpen(root, [folder(root)], true, false, { ...quiet, debug: true })).toBe('a debug session is running');
    expect(windowStaysOpen(root, [folder(root)], true, false, { ...quiet, task: true })).toBe('a task is running');
    for (const folders of [undefined, [], [folder(root), folder('/work/other')], [folder('/work/repo')], [folder(root, 'vscode-remote')]])
      expect(windowStaysOpen(root, folders, true, false, quiet)).toBe('this window was not opened for the review');
    expect(windowStaysOpen(root, [folder(root)], false, false, quiet)).toBe('this window was not opened for the review');
  });

  it('says the first reason when there are several', () => {
    expect(windowStaysOpen(root, [], false, true, { terminal: 'bash', debug: true, task: true })).toBe('an editor has unsaved changes');
  });
});

describe('shellHasChildren', () => {
  it('reads the shell\'s children, and counts a shell it cannot read as running', async () => {
    expect(await shellHasChildren(42, async (f) => (f === '/proc/42/task/42/children' ? '4711 ' : ''))).toBe(true);
    expect(await shellHasChildren(42, async () => '\n')).toBe(false);
    expect(await shellHasChildren(42, async () => Promise.reject(new Error('gone')))).toBe(true);
    expect(await shellHasChildren(undefined)).toBe(true);
  });
});
