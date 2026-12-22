// What the page asks the library project's coordinator for, without a browser (src/read/coordinator.ts, asked.ts,
// api.ts): the one line of each asking, as `/cortex-read` reads them; the words that say whether a coordinator is
// named, and why a line was not sent; what the tab remembers as asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiFailure } from '../../../src/api.ts';
import { LINE_MAX, noCoordinator, papersOff } from '../../../src/read/api.ts';
import { askedNow, ASKED_KEY, forgetAsked, markAsked } from '../../../src/read/asked.ts';
import { askLine, coordinatorWords, lessonLine, mathLine, notSentWords, oneLine, readLine, START_COORDINATOR } from '../../../src/read/coordinator.ts';

test('each asking is one line that starts "Read page · " and names what is asked', () => {
  const p = { key: 'ABCD1234', citekey: 'kerbl2023', title: '3D Gaussian Splatting\nfor Real-Time  Rendering' };
  assert.equal(readLine(p, false), 'Read page · read kerbl2023 (Zotero key ABCD1234): 3D Gaussian Splatting for Real-Time Rendering');
  assert.equal(readLine(p, true), 'Read page · read again kerbl2023 (Zotero key ABCD1234): 3D Gaussian Splatting for Real-Time Rendering');
  assert.equal(readLine({ ...p, title: '' }, false), 'Read page · read kerbl2023 (Zotero key ABCD1234): ABCD1234', 'a paper with no title is named by its key');
  assert.equal(lessonLine('spherical-harmonics', 'the outline'), 'Read page · lesson spherical-harmonics: the outline');
  assert.equal(mathLine('  Surface\tSplatting '), 'Read page · math chapter Surface Splatting');
  assert.equal(askLine('learn/sh/02-bands.md', [12, 13], 'band 1 is "three"\nnumbers', ' Why three? '),
    'Read page · an Ask on openspec/learn/sh/02-bands.md, lines 12-13, on "band 1 is \'three\' numbers": Why three?');
  assert.equal(askLine('learn/sh/02-bands.md', [4, 4], 'x', '  ').endsWith(': Explain this passage'), true, 'an empty question asks to explain');
});

test('a line is one line the hub takes: no control character, at most 2000 characters', () => {
  assert.equal(oneLine(' a\r\nb\u0000c\u2028d\u0085e  f '), 'a b c d e f');
  const long = readLine({ key: 'K', citekey: 'c', title: 'x'.repeat(5000) }, false);
  assert.equal(long.length, LINE_MAX);
  assert.equal(long.endsWith('…'), true);
  const ask = askLine('learn/a.md', [1, 2], 'q'.repeat(5000), 'why');
  assert.equal(ask.length < 420, true, 'the quote is cut, the lines say where it stands');
  assert.equal(ask.endsWith(': why'), true);
  assert.equal(oneLine('short', 3), 'sh…');
});

test('the words of the coordinator: named, none (a task waits, a line from the page does not), and a line not sent', () => {
  assert.equal(coordinatorWords(null), '', 'nothing before it is read');
  assert.equal(coordinatorWords({ terminal: 'term-7' }), 'Coordinator: named, at terminal term-7');
  assert.equal(coordinatorWords({ terminal: '' }), `No coordinator is named: reads cannot be asked from the page until one is. ${START_COORDINATOR}`);
  assert.equal(coordinatorWords({ terminal: '' }, 'lesson levels'), `No coordinator is named: lesson levels cannot be asked from the page until one is. ${START_COORDINATOR}`);
  assert.equal(coordinatorWords({ terminal: '' }, 'tasks'), `No coordinator is named: a task you start waits until one is. ${START_COORDINATOR}`);
  assert.equal(notSentWords(true, 'no coordinator is named for library: the line is not sent'), `Not sent: no coordinator is reached. ${START_COORDINATOR}`);
  assert.equal(notSentWords(false, 'the hub has no command to reach a terminal (--orca): the line is not sent'), 'Not sent: the hub has no command to reach a terminal (--orca): the line is not sent');
  assert.equal(noCoordinator(new ApiFailure(409, 'conflict', 'no coordinator is named for library: the line is not sent')), true);
  assert.equal(noCoordinator(new ApiFailure(502, 'unavailable', 'x')), false);
  assert.equal(noCoordinator(new Error('x')), false);
  assert.equal(papersOff(new ApiFailure(404, 'not_found', 'the papers service is off')), true);
  assert.equal(papersOff(new ApiFailure(404, 'not_found', 'no job 7')), false);
});

test('what the tab asked is remembered by its key for six hours, and forgotten when it shows', () => {
  const kept = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  try {
    const t0 = Date.UTC(2026, 11, 21, 10);
    markAsked('paper:ABCD1234', 'Depth Pro', t0);
    markAsked('lesson:sh/index.md', 'Outline of Spherical Harmonics', t0 + 60_000);
    assert.deepEqual(askedNow(t0 + 120_000), { 'paper:ABCD1234': { title: 'Depth Pro', at: t0 }, 'lesson:sh/index.md': { title: 'Outline of Spherical Harmonics', at: t0 + 60_000 } });
    assert.deepEqual(Object.keys(askedNow(t0 + 6 * 3600_000 + 1)), ['lesson:sh/index.md'], 'what is older than six hours is left out');
    kept.set(ASKED_KEY, JSON.stringify({ a: { title: 1, at: Date.now() }, b: null, c: { title: 'ok', at: Date.now() } }));
    assert.deepEqual(Object.keys(askedNow()), ['c'], 'what does not read is passed over');
    forgetAsked('c', 'never-asked');
    assert.deepEqual(askedNow(), {});
    kept.set(ASKED_KEY, 'not json');
    assert.deepEqual(askedNow(), {});
  } finally { delete (globalThis as { sessionStorage?: unknown }).sessionStorage; }
  assert.deepEqual(askedNow(), {}, 'a tab that keeps nothing remembers nothing, and still asks');
});
