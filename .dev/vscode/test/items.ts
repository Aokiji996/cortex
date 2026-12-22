// An item as the hub answers it, for the tests that need no hub: every fact said.
import type { Item } from '../src/hub/types.ts';

/** A code item of worktree w1 that waits: marked by cc, approved once before (it has a base), no check on it. */
export const anItem = (over: Partial<Item> = {}): Item => ({
  project: 'p',
  item: 'w1:src/a.ts',
  worktree: 'w1',
  kind: 'code',
  state: 'needs_review',
  by: 'cc',
  base: 'b'.repeat(40),
  at: '2026-12-08T00:00:00Z',
  hash: 'h'.repeat(40),
  comments: [],
  held: false,
  marked: true,
  gone: false,
  last: '',
  baseline: true,
  check: null,
  unchecked: false,
  ...over,
});
