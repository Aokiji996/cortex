// What the view says of the worktree itself: its holder and since when, what its holder has not
// read, and whether it is settled; the review's names; who a Send reaches.
import { describe, expect, it } from 'vitest';
import type { Holder } from '../src/hub/types.ts';
import { reviewTitle, reviewWhere } from '../src/review/names.ts';
import { holderWords, settledNotice, settledWords, toldWords, typeWords, unreadWords, when, worktreeLine } from '../src/review/worktree.ts';

const SINCE = '2026-12-20T14:02:00Z';
const holder = (client: string): Holder => ({ client, terminal: 'term_1', gen: 2, since: SINCE });

describe("the worktree's line", () => {
  it('names the holder by its type, with the CLI it runs in, and since when', () => {
    expect(holderWords(holder('cx'))).toBe(`Held by cx (Codex) since ${when(SINCE)}`);
    expect(holderWords(holder('cc'))).toBe(`Held by cc (Claude Code) since ${when(SINCE)}`);
    expect(holderWords(holder('ag'))).toBe(`Held by ag (Antigravity) since ${when(SINCE)}`);
    expect(holderWords({ ...holder('cx'), since: '' })).toBe('Held by cx (Codex)');
    expect(holderWords(null)).toBe('No agent holds it');
    expect(typeWords('zz')).toBe('zz'); // (a type this plugin does not know is said as it is)
    expect(when('not a time')).toBe('not a time');
  });

  it('says how many things master sent that the holder has not read, and since when', () => {
    expect(unreadWords({ unread: 0, unread_since: '', holder: holder('cx') })).toBe('nothing you sent is unread');
    expect(unreadWords({ unread: 1, unread_since: SINCE, holder: holder('cx') })).toBe(`1 thing you sent is not read yet (since ${when(SINCE)})`);
    expect(unreadWords({ unread: 3, unread_since: '', holder: holder('cx') })).toBe('3 things you sent are not read yet');
    // (what master sent is kept for the agent that takes a worktree nobody holds)
    expect(unreadWords({ unread: 2, unread_since: SINCE, holder: null })).toBe(`2 things you sent wait for the agent that takes it (since ${when(SINCE)})`);
    expect(unreadWords({ unread: 1, unread_since: '', holder: null })).toBe('1 thing you sent waits for the agent that takes it');
  });

  it('says whether it is settled, and puts the three in one line', () => {
    expect(settledWords(true)).toBe('settled: all approved and sent');
    expect(settledWords(false)).toBe('not settled');
    expect(worktreeLine({ holder: holder('cx'), unread: 2, unread_since: SINCE, settled: false })).toBe(
      `Held by cx (Codex) since ${when(SINCE)} · 2 things you sent are not read yet (since ${when(SINCE)}) · not settled.`,
    );
    expect(worktreeLine({ holder: null, unread: 0, unread_since: '', settled: true })).toBe('No agent holds it · nothing you sent is unread · settled: all approved and sent.');
  });

  it('says a worktree a Send left settled: the coordinator merges it', () => {
    expect(settledNotice('add-head')).toBe('add-head: all approved and sent: the coordinator merges it.');
  });

  it('says who a Send reaches: the holder, woken once, or the agent that takes a worktree nobody holds', () => {
    expect(toldWords(holder('cx'))).toBe('Its holder, cx, is told once.');
    expect(toldWords(null)).toBe('No agent holds it: what you sent waits for the one that takes it.');
    expect(toldWords(undefined)).toBe('Its holder is told once.');
  });
});

describe('the names of a review', () => {
  it('name the window by its worktree', () => {
    expect(reviewTitle({ worktree: 'add-head' })).toBe('add-head: code review');
    expect(reviewWhere({ worktree: 'add-head' })).toBe('the code review of add-head');
  });
});
