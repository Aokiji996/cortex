// Ported as it was from the older Hub Review 0.13.8 (test/elsewhere.test.ts): src/review/elsewhere.ts.
// After a key, the review brings the next file to the front only while master is still where the key was pressed:
// the same tab in front, the window holding the keyboard, and nothing written elsewhere just before or since.
import { describe, expect, it } from 'vitest';
import { Elsewhere, LATE_MS, typed, WRITING_MS } from '../src/review/elsewhere.ts';

describe('where master went after a key', () => {
  const at = (start: number) => {
    let clock = start;
    const e = new Elsewhere(() => clock);
    return { e, go: (ms: number) => (clock += ms) };
  };

  it('nowhere: the tab of the key is in front, the window has the keyboard, nothing was written', () => {
    const { e, go } = at(10_000);
    const key = e.mark('review|a.ts');
    go(80);
    expect(e.why(key, 'review|a.ts', true)).toBeUndefined();
  });

  it('another tab came to the front (a new text, a file of master\'s own): the review does not bring another over it', () => {
    const { e, go } = at(10_000);
    const key = e.mark('review|a.ts');
    go(20);
    expect(e.why(key, 'Untitled-1', true)).toBe('another tab is in front');
    expect(e.why(key, '', true)).toBe('another tab is in front');
  });

  it('another window has the keyboard', () => {
    const { e } = at(10_000);
    const key = e.mark('review|a.ts');
    expect(e.why(key, 'review|a.ts', false)).toBe('another window has the keyboard');
  });

  it('master opened a comment box or wrote in one, or typed into a text, since the key or just before it', () => {
    const { e, go } = at(10_000);
    let key = e.mark('review|a.ts');
    go(40);
    e.wrote();
    expect(e.why(key, 'review|a.ts', true)).toBe('you are writing');
    // just before the key counts too: the key may have reached the review after master was already elsewhere
    go(WRITING_MS - 100);
    key = e.mark('review|a.ts');
    expect(e.why(key, 'review|a.ts', true)).toBe('you are writing');
    // long enough before it does not
    go(200);
    key = e.mark('review|a.ts');
    expect(e.why(key, 'review|a.ts', true)).toBeUndefined();
  });

  it('a file that would come long after the key comes late: master may be in a box the review cannot see, so it does not take the keyboard', () => {
    const { e, go } = at(10_000);
    const key = e.mark('review|a.ts');
    go(LATE_MS - 1);
    expect(e.late(key)).toBe(false);
    go(2);
    expect(e.late(key)).toBe(true);
  });

  it('a place master left (a text put back or closed, a comment box closed) is writing no more; another one still is', () => {
    const { e, go } = at(10_000);
    e.wrote('untitled:1');
    go(300);
    e.left('untitled:1');
    expect(e.why(e.mark('review|a.ts'), 'review|a.ts', true)).toBeUndefined();
    e.wrote('untitled:1');
    e.wrote('comment:box');
    e.left('untitled:1');
    expect(e.why(e.mark('review|a.ts'), 'review|a.ts', true)).toBe('you are writing');
  });
});

describe('what counts as typing in a text or a comment box', () => {
  const change = (text: string, rangeLength = 0) => ({ text, rangeLength });
  it('a letter or two at a time, and a phrase an input method commits at once', () => {
    expect(typed([change('a')])).toBe(true);
    expect(typed([change('ab', 1)])).toBe(true);
    expect(typed([change('你好世界')])).toBe(true); // (pinyin, committed whole)
    expect(typed([change('你好世界', 11)])).toBe(true); // (over the letters it was composed from)
    expect(typed([change('こんにちは')])).toBe(true);
    expect(typed([change('안녕하세요')])).toBe(true);
  });
  it('not a text set whole: a page read again, a draft put back, a paste of lines', () => {
    expect(typed([])).toBe(false);
    expect(typed([change('export const a = 1;')])).toBe(false);
    expect(typed([change('a draft of a comment')])).toBe(false);
    expect(typed([change('第一行\n第二行')])).toBe(false);
    expect(typed([change('你'.repeat(40))])).toBe(false);
    expect(typed([change('', 300)])).toBe(false);
    expect(typed([change('你好', 65)])).toBe(false); // (a phrase over more than an input method composes: a text set whole)
  });
});
