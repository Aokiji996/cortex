import { describe as group, expect, it } from 'vitest';
import { isBackWithAgent } from '../src/hub/facts.ts';
import type { Item } from '../src/hub/types.ts';
import { waitingToCloseWords } from '../src/review/close.ts';
import { describe, folderSign, isRejected, legend, lookOf, markOf, reviewView, shortRow, SIGNS, WAITING_MARKS, worktreePickerWords } from '../src/review/signs.ts';
import { asText, SHOWN, tooLarge } from '../src/review/text.ts';
import { anItem as item } from './items.ts';

/** Another type's clean check of the file as it is now. */
const check = { by: 'cx', at: '2026-12-08T00:00:00Z' };

group('the worktree review count', () => {
  it('is back with the agent while any code item is commented', () => {
    const waiting = [item({ last: 'commented' }), item({ state: 'approved' })];
    const commented = item({ state: 'commented' });
    expect(isBackWithAgent([])).toBe(false);
    expect(isBackWithAgent(waiting)).toBe(false);
    expect(isBackWithAgent([...waiting, { ...commented, kind: 'markdown' }])).toBe(false);
    expect(isBackWithAgent([...waiting, commented])).toBe(true);
  });

  it('shows the view count or sent-back words, with any unsent feedback', () => {
    expect(reviewView(1, false, '')).toEqual({ description: '1 to review', badge: { value: 1, tooltip: '1 file to review' } });
    expect(reviewView(5, false, '2 comments')).toEqual({ description: '5 to review · 2 comments not sent', badge: { value: 5, tooltip: '5 files to review' } });
    expect(reviewView(0, false, '')).toEqual({ description: undefined, badge: undefined });
    expect(reviewView(0, true, '')).toEqual({ description: 'sent back · with the agent', badge: undefined });
    expect(reviewView(3, true, '1 comment')).toEqual({ description: 'sent back · with the agent · 1 comment not sent', badge: undefined });
  });

  it('words each picker row by its own worktree and tells why Send and Close stays open', () => {
    expect(worktreePickerWords([])).toBe('no code in review');
    expect(worktreePickerWords([item({})])).toBe('1 to review');
    expect(worktreePickerWords([item({ state: 'approved' })])).toBe('1 in review, none waiting for you');
    expect(worktreePickerWords([item({}), item({ state: 'commented' })])).toBe('sent back, with the agent');
    expect(waitingToCloseWords(1, false)).toBe('1 file still waits for your review');
    expect(waitingToCloseWords(3, false)).toBe('3 files still wait for your review');
    expect(waitingToCloseWords(3, true)).toBe('there is still code waiting for your review');
  });
});

group('signs', () => {
  it('six marks: each fact set gives its mark, approved before sent back before deleted before changed before checked before waits', () => {
    expect(Object.keys(SIGNS)).toEqual(['waits', 'checked', 'changed', 'deleted', 'approved', 'back']);
    expect(new Set(Object.values(SIGNS).map((s) => s.badge)).size).toBe(6);
    const cases: Array<[Partial<Item>, ReturnType<typeof markOf>]> = [
      [{}, 'waits'],
      [{ check }, 'checked'],
      [{ check, last: 'approved' }, 'changed'],
      [{ check, last: 'commented' }, 'changed'],
      [{ check, last: 'approved', gone: true, hash: 'gone' }, 'deleted'],
      [{ state: 'commented', gone: true, hash: 'gone' }, 'back'],
      [{ state: 'approved', gone: true, hash: 'gone' }, 'approved'],
    ];
    for (const [over, mark] of cases) expect(markOf(item(over)), JSON.stringify(over)).toBe(mark);
    // a reject not sent: back with the agent
    expect(markOf(item({ check }), { rejected: true })).toBe('back');
    expect(lookOf(item({}), { rejected: true })).toBe(SIGNS.back);
    // the icons and colours of the design
    expect([SIGNS.waits.icon, SIGNS.checked.icon, SIGNS.changed.icon, SIGNS.deleted.icon, SIGNS.approved.icon, SIGNS.back.icon]).toEqual(['circle-large-filled', 'pass-filled', 'record', 'trash', 'check', 'arrow-left']);
    // only what waits for master counts as waiting
    const waitsForMaster = (i: Item) => WAITING_MARKS.has(markOf(i)!);
    expect([{}, { check }, { last: 'approved' as const }, { gone: true, hash: 'gone' }].every((o) => waitsForMaster(item(o)))).toBe(true);
    expect([{ state: 'approved' as const }, { state: 'commented' as const }].some((o) => waitsForMaster(item(o)))).toBe(false);
    // a state the plugin does not know (the hub's `evidence`, which no code item has) draws no mark
    expect(markOf(item({ state: 'evidence' as never }))).toBeUndefined();
  });

  it('say on a row only what the icon does not', () => {
    expect(shortRow(item({ check }))).toBe('checked by cx');
    expect(shortRow(item({ hash: undefined, check }))).toBe('checked by cx · cannot be read now');
    expect(shortRow(item({ state: 'approved', hash: 'b'.repeat(40) }))).toBe('');
    expect(shortRow(item({ state: 'approved' }))).toBe('changed since your approval');
    const c = (text: string, anchor?: any) => ({ id: 1, kind: 'comment' as const, text, at: '', ...(anchor ? { anchor } : {}) });
    // the comments master sent are said nowhere on a row, however many the hub holds: only those not sent are counted
    const commented = item({ state: 'commented', comments: [c('why?', { lines: [1, 1] }), c('and this')] });
    expect(shortRow(commented)).toBe('');
    expect(shortRow(commented, 1)).toBe('1 not sent');
    expect(describe(commented)).not.toMatch(/\d comments?\b|why\?|and this/);
    expect(describe(commented)).toContain(SIGNS.back.says); // where the file stands is still said
    const rejected = item({ state: 'commented', comments: [c('why?'), c('rejected')] });
    expect(isRejected(rejected)).toBe(true);
    expect(shortRow(rejected)).toBe('rejected');
    // approved after a reject: the reject is no longer what stands
    expect(isRejected({ ...rejected, state: 'approved' })).toBe(false);
  });

  it('say the words of every changed file: no agent marked it, changed since cc marked it, checked by cx, not checked, approved without a check, new', () => {
    expect(shortRow(item({}))).toBe('not checked');
    expect(shortRow(item({ by: '', marked: false }))).toBe('no agent marked it · not checked');
    expect(shortRow(item({ marked: false }))).toBe('changed since cc marked it · not checked');
    expect(shortRow(item({ check }))).toBe('checked by cx');
    expect(shortRow(item({ base: '', baseline: false, by: '', marked: false }))).toBe('new · no agent marked it · not checked');
    // never approved, and it stands in what it is compared with: no word, its diff is against the start of its branch
    expect(shortRow(item({ base: '', baseline: true }))).toBe('not checked');
    expect(shortRow(item({ last: 'approved', marked: false, check }))).toBe('changed since your approval · checked by cx');
    expect(shortRow(item({ last: 'commented', marked: false }))).toBe('changed since your comments · not checked');
    const approved = item({ state: 'approved', hash: 'b'.repeat(40) });
    expect(shortRow({ ...approved, unchecked: true })).toBe('approved without a check');
    expect(shortRow({ ...approved, unchecked: true, held: true })).toBe('approved without a check · not sent');
    expect(shortRow(approved)).toBe('');
  });

  it('say a deletion and an approved deletion', () => {
    const gone = item({ gone: true, hash: 'gone', last: 'approved', marked: false });
    expect(shortRow(gone)).toBe('deleted');
    expect(markOf(gone)).toBe('deleted');
    expect(shortRow({ ...gone, state: 'approved', held: true })).toBe('deleted, approved · not sent');
    expect(shortRow({ ...gone, state: 'approved' })).toBe('deleted, approved');
  });

  it('describe the item in words', () => {
    const d = describe(item({ base: '', baseline: false }));
    expect(d.split('\n').slice(0, 3)).toEqual(['w1:src/a.ts', 'Needs your review', 'new · not checked']);
    expect(d).toContain('Put in review by cc');
    expect(describe(item({ by: '', marked: false }))).toContain("Changed with no agent's mark");
  });
});

group('folder sign', () => {
  it('3 waiting: 3; none waiting and one sent back: ←; all approved: ✓; no file: nothing; 120 waiting: 99', () => {
    expect(folderSign({ waiting: 3, back: 1, approved: 2, total: 6 })).toMatchObject({ badge: '3', color: 'list.warningForeground' });
    expect(folderSign({ waiting: 0, back: 1, approved: 2, total: 3 })).toMatchObject({ badge: '←', color: 'list.errorForeground' });
    expect(folderSign({ waiting: 0, back: 0, approved: 2, total: 2 })).toMatchObject({ badge: '✓', color: 'gitDecoration.addedResourceForeground' });
    expect(folderSign(undefined)).toBeUndefined();
    expect(folderSign({ waiting: 0, back: 0, approved: 1, total: 2 })).toBeUndefined();
    expect(folderSign({ waiting: 120, back: 0, approved: 0, total: 120 })).toMatchObject({ badge: '99', says: '120 files under it wait for your review', description: '120 to review' });
  });

  it('hides a folder count everywhere during rework and keeps the other folder signs', () => {
    expect(folderSign({ waiting: 3, back: 0, approved: 0, total: 3 }, true)).toBeUndefined();
    expect(folderSign({ waiting: 1, back: 1, approved: 0, total: 2 }, true)).toBeUndefined();
    expect(folderSign({ waiting: 0, back: 1, approved: 0, total: 1 }, true)).toMatchObject({ badge: '←', description: 'sent back' });
    expect(folderSign({ waiting: 0, back: 0, approved: 2, total: 2 }, true)).toMatchObject({ badge: '✓', description: 'all approved' });
  });

  it('the legend lists the six file marks and the three folder marks', () => {
    const { files, folders } = legend();
    expect(files).toHaveLength(6);
    expect(files[0]).toBe('●  Needs your review');
    expect(files[1]).toBe('◎  Needs your review; an agent of another type checked it as it is now');
    expect(files[5]).toBe('←  Back with the agent: commented or rejected');
    expect(folders).toHaveLength(3);
    expect(folders.map((f) => f.slice(0, 1))).toEqual(['3', '←', '✓']);
  });
});

group('asText', () => {
  it('shows text as it is, and says what bytes that are no text are', () => {
    expect(asText(Buffer.from('a\nb\n'))).toBe('a\nb\n');
    expect(asText(Buffer.from([1, 0, 2]))).toMatch(/^Binary file, 3 bytes: not shown as text/);
    expect(asText(Buffer.alloc(SHOWN + 1, 97))).toBe(tooLarge(SHOWN + 1));
  });
});

group('the row words of master\'s Send', () => {
  it('say an approval held, its note, the note after the Send, and a reject not sent', () => {
    const approved = item({ state: 'approved', hash: 'b'.repeat(40) });
    expect(shortRow({ ...approved, held: true })).toBe('approved · not sent');
    expect(shortRow({ ...approved, held: true, note: 'merge the loops' })).toBe('approved · not sent · note: merge the loops');
    expect(shortRow({ ...approved, held: false, note: 'merge the loops' })).toBe('approved · note waits for the agent');
    expect(shortRow({ ...approved, held: false, note: 'merge the loops', hash: 'c'.repeat(40) })).toBe('approved · changed as your note asked');
    expect(shortRow({ ...approved, held: false, note: 'merge the loops', note_done: true })).toBe('');
    expect(shortRow({ ...approved, held: false, note: 'merge the loops', note_done: true, hash: 'c'.repeat(40) })).toBe('changed since your approval');
    expect(shortRow(approved)).toBe('');
    expect(shortRow(item({}), { rejected: true, unsent: 2 })).toBe('rejected · not sent · 2 not sent');
    expect(lookOf(item({}), { rejected: true })).toBe(SIGNS.back);
    expect(lookOf(item({}))).toBe(SIGNS.waits);
    expect(describe(item({}), { rejected: true }).split('\n')[2]).toBe('rejected · not sent');
  });
});
