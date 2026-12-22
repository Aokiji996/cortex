// The page's places and their addresses, there and back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRoute, parseRoute, projectOf, sameRoute, type Route } from '../../src/route.ts';

test('every place reads back from its address', () => {
  const places: Route[] = [
    { view: 'inbox' }, { view: 'projects' }, { view: 'project', project: 'demo' },
    { view: 'worktree', project: 'demo', worktree: 'add-head' },
    { view: 'item', project: 'demo', item: 'add-head:openspec/changes/add-head/proposal.md' },
    { view: 'item', project: 'demo', item: 'compare-losses:src/train.py' },
    { view: 'item', project: 'demo', item: ':openspec/specs/depth/spec.md' },
    { view: 'item', project: 'demo', item: 'a page: #1 at 50% / now' },
    { view: 'grid', project: 'demo', worktree: 'add-head', folder: 'changes/add-head/figures' },
    { view: 'question', id: 12 },
    { view: 'vault' }, { view: 'vault', path: '05-math/linear algebra/01 #notes.md' },
    { view: 'progress' }, { view: 'progress', project: 'vggt any', page: '26-12-21' },
  ];
  for (const r of places) assert.deepEqual(parseRoute(formatRoute(r)), r, formatRoute(r));
});

test('the address of each place', () => {
  const places: [Route, string][] = [
    [{ view: 'inbox' }, '#/inbox'],
    [{ view: 'projects' }, '#/projects'],
    [{ view: 'project', project: 'vggt_any' }, '#/p/vggt_any'],
    [{ view: 'worktree', project: 'vggt_any', worktree: 'add-head' }, '#/p/vggt_any/w/add-head'],
    [{ view: 'item', project: 'vggt_any', item: 'add-head:src/loss.py' }, '#/p/vggt_any/i/add-head%3Asrc%2Floss.py'],
    [{ view: 'item', project: 'vggt_any', item: ':openspec/specs/depth/spec.md' }, '#/p/vggt_any/i/%3Aopenspec%2Fspecs%2Fdepth%2Fspec.md'],
    [{ view: 'grid', project: 'vggt_any', worktree: 'add-head', folder: 'changes/add-head/figures' }, '#/p/vggt_any/g/add-head%3Achanges%2Fadd-head%2Ffigures'],
    [{ view: 'question', id: 12 }, '#/q/12'],
    [{ view: 'vault' }, '#/vault'],
    [{ view: 'vault', path: '05-math/notes.md' }, '#/vault/05-math%2Fnotes.md'],
    [{ view: 'progress' }, '#/progress'],
    [{ view: 'progress', project: 'vggt_any', page: '26-12-21' }, '#/progress/vggt_any/26-12-21'],
  ];
  for (const [r, address] of places) {
    assert.equal(formatRoute(r), address);
    assert.deepEqual(parseRoute(address), r, address);
  }
});

test('an item is one encoded part of the address, whatever it holds', () => {
  assert.equal(formatRoute({ view: 'item', project: 'demo', item: 'a/b:c #d%' }), '#/p/demo/i/a%2Fb%3Ac%20%23d%25');
});

test('an empty address and the inbox\'s own are the inbox', () => {
  assert.deepEqual(parseRoute(''), { view: 'inbox' });
  assert.deepEqual(parseRoute('#'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/inbox'), { view: 'inbox' });
});

test('an address that does not read is the inbox', () => {
  assert.deepEqual(parseRoute('#/p/demo/i/%E0%A4%A'), { view: 'inbox' });       // a part that does not decode
  assert.deepEqual(parseRoute('#/p/demo/x/y'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/p/demo/i/a/b'), { view: 'inbox' });            // an unencoded slash in the item
  assert.deepEqual(parseRoute('#/p/demo/i/'), { view: 'inbox' }, 'an item needs a name');
  assert.deepEqual(parseRoute('#/q/abc'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/q/0'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/q/12/more'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/nowhere'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/p/'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/projects/more'), { view: 'inbox' });
});

test('the addresses the page has no more are the inbox: a space, an entry of one, a goal', () => {
  for (const old of ['#/s/read', '#/s/write/projects', '#/s/read/library?state=read', '#/s/develop', '#/needs', '#/p/vggt_any/goal/depth'])
    assert.deepEqual(parseRoute(old), { view: 'inbox' }, old);
});

test('a worktree\'s page needs its name, and nothing after it', () => {
  assert.deepEqual(parseRoute('#/p/vggt_any/w/add-head'), { view: 'worktree', project: 'vggt_any', worktree: 'add-head' });
  assert.deepEqual(parseRoute('#/p/vggt_any/w/'), { view: 'inbox' }, 'a worktree needs a name');
  assert.deepEqual(parseRoute('#/p/vggt_any/w'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/p/vggt_any/w/add-head/more'), { view: 'inbox' });
});

test('a folder\'s pictures: the worktree before the first colon, none for the merged docs; the folder after it, none for the top', () => {
  const places: [Route, string][] = [
    [{ view: 'grid', project: 'vggt_any', worktree: '', folder: 'specs/depth/figures' }, '#/p/vggt_any/g/%3Aspecs%2Fdepth%2Ffigures'],
    [{ view: 'grid', project: 'vggt_any', worktree: 'add-head', folder: '' }, '#/p/vggt_any/g/add-head%3A'],
    [{ view: 'grid', project: 'vggt_any', worktree: '', folder: '' }, '#/p/vggt_any/g/%3A'],
    [{ view: 'grid', project: 'vggt_any', worktree: 'add-head', folder: 'figures/a:b' }, '#/p/vggt_any/g/add-head%3Afigures%2Fa%3Ab'],
  ];
  for (const [r, address] of places) {
    assert.equal(formatRoute(r), address);
    assert.deepEqual(parseRoute(address), r, address);
  }
  assert.deepEqual(parseRoute('#/p/vggt_any/g/figures'), { view: 'inbox' }, 'no colon: neither a worktree nor the merged docs is named');
  assert.deepEqual(parseRoute('#/p/vggt_any/g/add-head%3Afigures/more'), { view: 'inbox' });
  assert.deepEqual(parseRoute('#/p/vggt_any/g'), { view: 'inbox' });
});

test('the vault: its tree, or one file of it as one encoded part', () => {
  assert.deepEqual(parseRoute('#/vault'), { view: 'vault' });
  assert.deepEqual(parseRoute('#/vault/'), { view: 'vault' }, 'no path: the tree');
  assert.deepEqual(parseRoute('#/vault/05-math%2Fnotes.md'), { view: 'vault', path: '05-math/notes.md' });
  assert.deepEqual(parseRoute('#/vault/05-math/notes.md'), { view: 'inbox' }, 'an unencoded slash in the path');
  assert.equal(formatRoute({ view: 'vault', path: '' }), '#/vault');
});

test('the project a place belongs to, and whether two places are the same', () => {
  const of: [Route, string][] = [
    [{ view: 'inbox' }, ''], [{ view: 'projects' }, ''], [{ view: 'question', id: 3 }, ''], [{ view: 'vault', path: 'a.md' }, ''],
    [{ view: 'project', project: 'demo' }, 'demo'], [{ view: 'worktree', project: 'demo', worktree: 'add-head' }, 'demo'],
    [{ view: 'item', project: 'demo', item: 'add-head:src/loss.py' }, 'demo'], [{ view: 'grid', project: 'demo', worktree: '', folder: '' }, 'demo'],
  ];
  for (const [r, project] of of) assert.equal(projectOf(r), project, formatRoute(r));
  assert.equal(sameRoute({ view: 'worktree', project: 'demo', worktree: 'add-head' }, { view: 'worktree', project: 'demo', worktree: 'add-head' }), true);
  assert.equal(sameRoute({ view: 'worktree', project: 'demo', worktree: 'add-head' }, { view: 'worktree', project: 'demo', worktree: 'add-tail' }), false);
  assert.equal(sameRoute({ view: 'grid', project: 'demo', worktree: 'a', folder: '' }, { view: 'grid', project: 'demo', worktree: '', folder: 'a' }), false);
  assert.equal(sameRoute({ view: 'vault' }, { view: 'vault', path: '' }), true, 'the vault with an empty path is its tree');
});

test('a progress page needs its project and its name, and nothing after them', () => {
  for (const address of ['#/progress/vggt_any', '#/progress/vggt_any/26-12-21/more', '#/progress//26-12-21'])
    assert.deepEqual(parseRoute(address), { view: 'inbox' }, address);
  assert.equal(formatRoute({ view: 'progress', project: 'vggt_any' }), '#/progress', 'a project alone is the list');
});
