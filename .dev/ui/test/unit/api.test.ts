// The page's one door to the hub: each request's method, path and body, against a fake fetch; how a
// file of an `openspec` folder is asked for by the page's name of it; no "send again" (Notify's is
// dropped).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as apiModule from '../../src/api.ts';
import { Api, ApiFailure } from '../../src/api.ts';

interface Call { method: string; url: string; body: unknown }
/** An Api on a fake fetch: every call is kept, and answered by `answer` (JSON 200 by default). */
function fake(answer: (c: Call) => Response = () => new Response('{}', { status: 200 })): { api: Api; calls: Call[] } {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const c = { method: init?.method ?? 'GET', url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    assert.equal(init?.cache, 'no-store', `${c.method} ${c.url}: no-store`);
    return answer(c);
  }) as typeof fetch;
  return { api: new Api('http://hub.test/'), calls };
}
const path = (c: Call) => c.url.replace('http://hub.test', '');

const PLAN = 'add-head:openspec/changes/add-head/proposal.md', MERGED = ':openspec/specs/depth/spec.md';

test('the requests: their method, path and body', async () => {
  const { api, calls } = fake();
  await api.health();
  await api.projects();
  await api.setProjectPriority('vggt_any', 5);
  await api.forgetProject('old one');
  await api.inbox();
  await api.items('vggt_any');
  await api.items('vggt_any', 'code');
  await api.worktrees('vggt_any');
  await api.worktree('vggt_any', 'add-head');
  await api.tree('vggt_any');
  await api.tree('vggt_any', 'add-head');
  await api.builds('vggt_any');
  await api.builds('vggt_any', { worktree: 'add-head' });
  await api.builds('vggt_any', { item: 'add-head:openspec/paper/sections/02 method.tex' });
  await api.away();
  await api.setAway(true);
  await api.notify();
  await api.known(7);
  await api.diff('vggt_any', PLAN);
  await api.approve('vggt_any', PLAN, 'h1', undefined, 'merge the discussion');
  await api.approve('vggt_any', 'add-head:render', undefined);
  await api.approveMany('vggt_any', [{ item: PLAN, hash: 'h1' }, { item: 'add-head:openspec/paper/main.tex', hash: 'h2', compiled: 'none' }]);
  await api.send('vggt_any', { rounds: [{ item: PLAN, hash: 'h1', comments: [{ text: 'why?', kind: 'explain' }] }], answers: [{ question: 3, options: ['A'] }] });
  await api.send('vggt_any', { worktree: 'calib' });
  await api.send('vggt_any');
  await api.answer(12, { options: ['B'], text: 'only indoors' });
  await api.vaultTree('05-math/linear algebra');
  await api.vaultTree('');
  await api.vaultTick('02-todo/today.md', 4, '- [ ] read the paper', true);
  assert.deepEqual(calls.map((c) => [c.method, path(c), c.body]), [
    ['GET', '/v1/health', undefined],
    ['GET', '/v1/projects', undefined],
    ['PATCH', '/v1/projects/vggt_any', { priority: 5 }],
    ['DELETE', '/v1/projects/old%20one', undefined],
    ['GET', '/v1/inbox', undefined],
    ['GET', '/v1/projects/vggt_any/items', undefined],
    ['GET', '/v1/projects/vggt_any/items?kind=code', undefined],
    ['GET', '/v1/projects/vggt_any/worktrees', undefined],
    ['GET', '/v1/projects/vggt_any/worktrees/add-head', undefined],
    ['GET', '/v1/projects/vggt_any/tree', undefined],
    ['GET', '/v1/projects/vggt_any/tree?worktree=add-head', undefined],
    ['GET', '/v1/projects/vggt_any/builds', undefined],
    ['GET', '/v1/projects/vggt_any/builds?worktree=add-head', undefined],
    ['GET', '/v1/projects/vggt_any/builds?item=add-head%3Aopenspec%2Fpaper%2Fsections%2F02%20method.tex', undefined],
    ['GET', '/v1/away', undefined],
    ['PUT', '/v1/away', { away: true }],
    ['GET', '/v1/notify', undefined],
    ['POST', '/v1/notices/7/known', {}],
    ['GET', '/v1/projects/vggt_any/diff?item=add-head%3Aopenspec%2Fchanges%2Fadd-head%2Fproposal.md', undefined],
    ['POST', '/v1/projects/vggt_any/approve', { item: PLAN, hash: 'h1', note: 'merge the discussion' }],
    ['POST', '/v1/projects/vggt_any/approve', { item: 'add-head:render' }],
    ['POST', '/v1/projects/vggt_any/approve', { items: [{ item: PLAN, hash: 'h1' }, { item: 'add-head:openspec/paper/main.tex', hash: 'h2', compiled: 'none' }] }],
    ['POST', '/v1/projects/vggt_any/send', { rounds: [{ item: PLAN, hash: 'h1', comments: [{ text: 'why?', kind: 'explain' }] }], answers: [{ question: 3, options: ['A'] }] }],
    ['POST', '/v1/projects/vggt_any/send', { worktree: 'calib' }],
    ['POST', '/v1/projects/vggt_any/send', {}],
    ['POST', '/v1/questions/12/answer', { options: ['B'], text: 'only indoors' }],
    ['GET', '/v1/vault/tree?root=05-math%2Flinear%20algebra', undefined],
    ['GET', '/v1/vault/tree?root=', undefined],
    ['POST', '/v1/vault/tick', { path: '02-todo/today.md', line: 4, was: '- [ ] read the paper', checked: true }],
  ]);
});

test('an answer is read as JSON; an empty one is null', async () => {
  const { api } = fake((c) => (c.method === 'DELETE' ? new Response(null, { status: 204 }) : new Response('[{"id":"vggt_any"}]', { status: 200 })));
  assert.deepEqual(await api.projects(), [{ id: 'vggt_any' }]);
  assert.equal(await api.forgetProject('old'), null);
});

test('the builds of a project: the hub\'s list as it is; an answer that is no list is empty', async () => {
  const b = { worktree: 'add-head', document: 'openspec/paper/main.tex', pdf: 'openspec/paper/main.pdf', state: 'failed', since: '2026-12-21T10:00:00Z', errors: ['./main.tex:5: Undefined control sequence.'] };
  const { api } = fake((c) => new Response(path(c).includes('item=') ? JSON.stringify([b]) : 'null', { status: 200 }));
  assert.deepEqual(await api.builds('vggt_any', { item: 'add-head:openspec/paper/main.tex' }), [b]);
  assert.deepEqual(await api.builds('vggt_any'), []);
});

test('a worktree\'s page: the hub answers the worktree beside its lists', async () => {
  const w = { name: 'add-head', path: '/orca/add-head', branch: 'add-head', head: 'abc1234', holder: { client: 'cx', terminal: 't1', gen: 2, since: '2026-12-08T10:00:00Z' }, openspec: ['add-head'],
    waits: 1, commented: 0, approved: 2, held: 1, unread: 0, unread_since: '', settled: false };
  const items = [{ item: PLAN }], questions = [{ id: 3 }], notices = [{ id: 7, kind: 'done' }];
  const { api } = fake((c) => new Response(JSON.stringify(path(c).endsWith('/bare') ? { project: 'vggt_any', worktree: { ...w, name: 'bare' }, items: null } : { project: 'vggt_any', worktree: w, items, questions, notices }), { status: 200 }));
  assert.deepEqual(await api.worktree('vggt_any', 'add-head'), { project: 'vggt_any', worktree: w, items, questions, notices });
  assert.deepEqual(await api.worktree('vggt_any', 'bare'), { project: 'vggt_any', worktree: { ...w, name: 'bare' }, items: [], questions: [], notices: [] }, 'a list the hub leaves out or answers as null is empty');
});

test('a file read with base=1 says what it is compared with; its head gives hash and size; a latex item\'s PDF is named', async () => {
  const { api, calls } = fake((c) => new Response(c.method === 'HEAD' ? null : 'bytes', {
    status: 200, headers: { 'X-Hub-Hash': 'h9', 'X-Hub-Base': 'baseline', 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': c.method === 'HEAD' ? '12582912' : '5',
      ...(path(c).includes('compiled=1') ? { 'X-Hub-Compiled': 'openspec/paper/my%20main.pdf', 'X-Hub-Compiled-Stale': '1' } : {}) },
  }));
  const f = await api.fileBytes('vggt_any', PLAN, { base: true });
  assert.equal(f.base, 'baseline');
  assert.equal(f.hash, 'h9');
  assert.equal(f.type, 'text/plain; charset=utf-8');
  assert.equal(f.stale, false);
  assert.equal('compiled' in f, false, 'no PDF is named for a file read as it is');
  assert.equal(new TextDecoder().decode(f.bytes), 'bytes');
  assert.deepEqual(await api.fileHead('vggt_any', 'add-head:logs/big.txt'), { hash: 'h9', size: 12582912 });
  assert.equal(await api.fileHash('vggt_any', PLAN), 'h9');
  const pdf = await api.fileBytes('vggt_any', 'add-head:openspec/paper/sections/02.tex', { compiled: true });
  assert.equal(pdf.compiled, 'openspec/paper/my main.pdf', 'the PDF\'s path from the worktree\'s top, read out of its escapes');
  assert.equal(pdf.stale, true);
  assert.equal(await api.fileHash('vggt_any', 'add-head:openspec/paper/sections/02.tex', { compiled: true }), 'h9');
  await api.fileBytes('vggt_any', 'add-head:openspec/paper/sections/02.tex', { compiled: true, base: true });
  assert.deepEqual(calls.map((c) => [c.method, path(c)]), [
    ['GET', '/v1/projects/vggt_any/file?item=add-head%3Aopenspec%2Fchanges%2Fadd-head%2Fproposal.md&base=1'],
    ['HEAD', '/v1/projects/vggt_any/file?item=add-head%3Alogs%2Fbig.txt'],
    ['HEAD', '/v1/projects/vggt_any/file?item=add-head%3Aopenspec%2Fchanges%2Fadd-head%2Fproposal.md'],
    ['GET', '/v1/projects/vggt_any/file?item=add-head%3Aopenspec%2Fpaper%2Fsections%2F02.tex&compiled=1'],
    ['HEAD', '/v1/projects/vggt_any/file?item=add-head%3Aopenspec%2Fpaper%2Fsections%2F02.tex&compiled=1'],
    ['GET', '/v1/projects/vggt_any/file?item=add-head%3Aopenspec%2Fpaper%2Fsections%2F02.tex&compiled=1&base=1'],
  ]);
  assert.equal(api.fileUrl('vggt_any', 'add-head:openspec/paper/main.pdf'), 'http://hub.test/v1/projects/vggt_any/file?item=add-head%3Aopenspec%2Fpaper%2Fmain.pdf');
  assert.equal(api.compiledUrl('vggt_any', 'add-head:openspec/paper/main.tex'), 'http://hub.test/v1/projects/vggt_any/file?item=add-head%3Aopenspec%2Fpaper%2Fmain.tex&compiled=1');
});

test('a file of an openspec folder is asked of doc by its path there: with its worktree, or with none for the merged docs', async () => {
  const { api, calls } = fake((c) => new Response(c.method === 'HEAD' ? null : '# Plan\n', { status: 200, headers: { 'X-Hub-Hash': 'd4', 'Content-Type': 'text/plain; charset=utf-8' } }));
  const f = await api.docBytes('vggt_any', PLAN);
  assert.deepEqual([new TextDecoder().decode(f.bytes), f.hash, f.type, f.stale, f.base], ['# Plan\n', 'd4', 'text/plain; charset=utf-8', false, '']);
  await api.docBytes('vggt_any', MERGED);
  assert.equal(await api.docHash('vggt_any', 'add-head:openspec/notes/a b.md'), 'd4');
  assert.equal(await api.docHash('vggt_any', MERGED), 'd4');
  assert.deepEqual(calls.map((c) => [c.method, path(c)]), [
    ['GET', '/v1/projects/vggt_any/doc?path=changes%2Fadd-head%2Fproposal.md&worktree=add-head'],
    ['GET', '/v1/projects/vggt_any/doc?path=specs%2Fdepth%2Fspec.md'],
    ['HEAD', '/v1/projects/vggt_any/doc?path=notes%2Fa%20b.md&worktree=add-head'],
    ['HEAD', '/v1/projects/vggt_any/doc?path=specs%2Fdepth%2Fspec.md'],
  ]);
  assert.equal(api.docUrl('vggt_any', 'add-head:openspec/notes/a b.md'), 'http://hub.test/v1/projects/vggt_any/doc?path=notes%2Fa%20b.md&worktree=add-head');
  assert.equal(api.docUrl('vggt_any', MERGED), 'http://hub.test/v1/projects/vggt_any/doc?path=specs%2Fdepth%2Fspec.md');
});

test('a picture a doc links to: an item in review is named whole; any other doc by its path in openspec, with its worktree', () => {
  const { api } = fake();
  assert.equal(api.assetUrl('vggt_any', PLAN, 'figures/loss curve.png', true),
    'http://hub.test/v1/projects/vggt_any/asset?item=add-head%3Aopenspec%2Fchanges%2Fadd-head%2Fproposal.md&path=figures%2Floss%20curve.png');
  assert.equal(api.assetUrl('vggt_any', PLAN, '../figures/a.png', false),
    'http://hub.test/v1/projects/vggt_any/asset?item=changes%2Fadd-head%2Fproposal.md&worktree=add-head&path=..%2Ffigures%2Fa.png');
  assert.equal(api.assetUrl('vggt_any', MERGED, 'net.svg', false), 'http://hub.test/v1/projects/vggt_any/asset?item=specs%2Fdepth%2Fspec.md&path=net.svg');
});

test('the vault: a file by its path from the vault\'s top, with its hash; its address', async () => {
  const { api, calls } = fake(() => new Response('# Today\n', { status: 200, headers: { 'X-Hub-Hash': 'v1', 'Content-Type': 'text/plain; charset=utf-8' } }));
  const f = await api.vaultBytes('02-todo/to day.md');
  assert.deepEqual([new TextDecoder().decode(f.bytes), f.hash, f.type], ['# Today\n', 'v1', 'text/plain; charset=utf-8']);
  assert.deepEqual(calls.map((c) => [c.method, path(c)]), [['GET', '/v1/vault/doc?path=02-todo%2Fto%20day.md']]);
  assert.equal(api.vaultUrl('figures/a.png'), 'http://hub.test/v1/vault/doc?path=figures%2Fa.png');
});

test('a refusal keeps the hub\'s code and words; an answer of another shape is said by its status; a hub that does not answer is unreachable', async () => {
  const { api } = fake((c) => (path(c) === '/v1/notify' ? new Response('404 page not found', { status: 404 })
    : path(c) === '/v1/away' ? new Response('<html>bad gateway</html>', { status: 502 })
    : new Response(JSON.stringify({ error: { code: 'conflict', message: 'question 12: answered already' } }), { status: 409 })));
  await assert.rejects(api.notify(), (e: unknown) => e instanceof ApiFailure && e.status === 404 && e.code === 'not_found' && e.message === 'The hub answered 404.');
  await assert.rejects(api.away(), (e: unknown) => e instanceof ApiFailure && e.status === 502 && e.code === 'internal' && e.message === 'The hub answered 502.');
  await assert.rejects(api.send('vggt_any'), (e: unknown) => e instanceof ApiFailure && e.status === 409 && e.code === 'conflict' && e.message === 'question 12: answered already');
  await assert.rejects(api.docHash('vggt_any', PLAN), (e: unknown) => e instanceof ApiFailure && e.code === 'conflict', 'a HEAD refused is a refusal too');
  globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
  await assert.rejects(api.projects(), (e: unknown) => e instanceof ApiFailure && e.status === 0 && e.code === 'unreachable' && e.message === 'The hub did not answer.');
});

test('there is no "send again" of Notify: the hub tries again by itself', () => {
  assert.equal('sendAgain' in Api.prototype, false);
  assert.equal('sendAgain' in apiModule, false);
  assert.equal(Object.getOwnPropertyNames(Api.prototype).some((n) => /again/i.test(n)), false);
});
