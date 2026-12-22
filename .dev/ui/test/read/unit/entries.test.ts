// The frame of the read views (src/read/): their addresses, the sections of the page's list of keys, and their own rows
// of the inbox. Which views are drawn is the browser's to see (test/read/browser/read-frame.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READ_KEY_SECTIONS, readKeySections } from '../../../src/read/keys-list.ts';
import { addReadRows, readRows } from '../../../src/read/rows.ts';
import { formatRoute, parseRoute, projectOf, sameRoute } from '../../../src/route.ts';
import type { State } from '../../../src/store.ts';

const ENTRIES = ['library', 'math', 'candidates', 'console', 'learn'] as const;

test('the addresses of the read views: `#/read/<entry>`, what follows kept whole for the view', () => {
  for (const entry of ENTRIES) {
    assert.deepEqual(parseRoute(`#/read/${entry}`), { view: 'entry', entry });
    assert.equal(formatRoute({ view: 'entry', entry }), `#/read/${entry}`);
  }
  assert.deepEqual(parseRoute('#/read'), { view: 'entry', entry: 'library' }, 'no entry named: the Library');
  assert.deepEqual(parseRoute('#/read/'), { view: 'entry', entry: 'library' });
  assert.deepEqual(parseRoute('#/read/library/ABCD1234?q=depth%20pro&state=read'), { view: 'entry', entry: 'library', rest: 'ABCD1234', query: 'q=depth%20pro&state=read' });
  assert.deepEqual(parseRoute('#/read/learn/learn/rl%20%26%20control/03-%C3%89lan.md'), { view: 'entry', entry: 'learn', rest: 'learn/rl%20%26%20control/03-%C3%89lan.md' }, 'the rest is not decoded here');
  assert.deepEqual(parseRoute('#/read/math?dir=math%2FA'), { view: 'entry', entry: 'math', query: 'dir=math%2FA' });
  assert.deepEqual(parseRoute('#/read?x=1'), { view: 'entry', entry: 'library' });
  assert.deepEqual(parseRoute('#/read/queue'), { view: 'inbox' }, 'an entry the page has no view for');
  assert.deepEqual(parseRoute('#/reading'), { view: 'inbox' });
  const at = { view: 'entry', entry: 'console', rest: '12', query: 'state=open' } as const;
  assert.equal(formatRoute(at), '#/read/console/12?state=open');
  assert.deepEqual(parseRoute(formatRoute(at)), at);
  assert.equal(sameRoute(at, { ...at }), true);
  assert.equal(projectOf(at), '', 'a read view is a place of no project');
});

test('every read view is in a section of the list of keys, shown only while that view is open', () => {
  assert.deepEqual(READ_KEY_SECTIONS.map((x) => x.title), ['Library, Math and Learn', 'Candidates and Console']);
  const listed = new Set(READ_KEY_SECTIONS.flatMap((x) => x.entries));
  for (const e of ENTRIES) assert.ok(listed.has(e), e);
  const shown = (t: string) => READ_KEY_SECTIONS.find((x) => x.title === t)!.rows.map((r) => r.shown);
  for (const k of ['j / k or ↑ / ↓', 'Enter', '/', 'Esc', 'h / n / p', 'Alt+E']) assert.ok(shown('Library, Math and Learn').includes(k), k);
  for (const k of ['[ / ] or Alt+↑ / Alt+↓', 'Space / Shift+Space', 'x / u / i', 'F2 / Shift+F2', 'Tab']) assert.ok(shown('Candidates and Console').includes(k), k);
  assert.deepEqual(readKeySections('#/read/learn/learn/x').map((x) => x.title), ['Library, Math and Learn']);
  assert.deepEqual(readKeySections('#/read/console/3').map((x) => x.title), ['Candidates and Console']);
  assert.deepEqual(readKeySections('#/inbox'), []);
  assert.deepEqual(readKeySections('#/p/library'), []);
});

test('the read views\' own rows of the inbox come from their sources; a source that fails adds none', () => {
  const off = addReadRows(() => [{ key: 'job_waiting:library:job:7:2', project: 'library', words: 'library · Search for papers waits for your decision', href: '#/read/console/7' }]);
  assert.deepEqual(readRows({} as State).map((r) => r.words), ['library · Search for papers waits for your decision']);
  const bad = addReadRows(() => { throw new Error('a view fails'); });
  assert.equal(readRows({} as State).length, 1, 'a source that fails adds no row and breaks no other');
  bad(); off();
  assert.deepEqual(readRows({} as State), []);
});
