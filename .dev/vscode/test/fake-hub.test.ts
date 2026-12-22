// The stand-in hub (test/fake-hub.ts) against the contract's cases a code review rests on:
// worktrees wherever their folders lie and their holders, Send, every changed file, checks, and
// what a holder has not read. The plugin's tests run against it, so what it answers is pinned here.

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HubClient, HubError } from '../src/hub/client.ts';
import { comparedOf, noteWaiting } from '../src/hub/facts.ts';
import { HubStream } from '../src/hub/stream.ts';
import type { Item, StreamEvent } from '../src/hub/types.ts';
import { blobHash } from '../src/review/text.ts';
import { FakeHub } from './fake-hub.ts';
import { A_MAIN, A_W1, D_W1, makeRepo, type TestRepo } from './repo.ts';

const until = (what: () => Promise<boolean> | boolean, timeout = 8000) => vi.waitFor(async () => expect(await what()).toBe(true), { timeout, interval: 50 });

const refusal = async (p: Promise<unknown>): Promise<HubError> => {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(HubError);
    return err as HubError;
  }
  throw new Error('it was not refused');
};

describe('the stand-in hub', () => {
  let hub: FakeHub;
  let repo: TestRepo;
  let client: HubClient;
  let project = '';
  let n = 0;
  const items = async (worktree = 'w1') => client.items(project, worktree);
  const item = async (name: string): Promise<Item | undefined> => (await items(name.slice(0, name.indexOf(':')))).find((i) => i.item === name);
  const hashOf = async (name: string) => (await client.file(project, name)).hash;
  const w1 = async () => (await client.worktrees(project)).find((w) => w.name === 'w1')!;
  /** Makes the project, held by cc, and has `names` listed: marked by the holder, or changed with no mark. */
  const make = (names: string[], how: 'mark' | 'change' = 'mark') => {
    hub.addProject(project, repo.dir);
    hub.take(project, 'w1', 'cc');
    for (const name of names) how === 'mark' ? hub.mark(project, name) : hub.change(project, name);
  };

  beforeAll(async () => {
    hub = new FakeHub();
    await hub.start();
    client = new HubClient(hub.url);
  });
  afterAll(async () => {
    await hub?.stop();
  });
  beforeEach(() => {
    repo = makeRepo();
    project = `s${++n}`;
  });
  afterEach(() => repo?.remove());

  // ---- worktrees and holders ------------------------------------------------------------------

  it('lists the linked worktrees git names, wherever their folders lie, by name; the main checkout is none', async () => {
    hub.addProject(project, repo.dir);
    expect((await client.worktrees(project)).map((w) => [w.name, w.path, w.branch])).toEqual([
      ['w1', repo.w1, 'w1'],
      ['w2', repo.w2, 'w2'],
    ]);
    // one that comes is listed once the hub has seen it: inside the repository's folder, or far from it
    const inner = repo.worktree('w3', path.join(repo.dir, '.worktrees/w3'));
    const far = repo.worktree('add-head', path.join(repo.top, 'elsewhere/add-head'));
    hub.worktreesChanged(project);
    expect((await client.worktrees(project)).map((w) => [w.name, w.path])).toEqual([
      ['add-head', far],
      ['w1', repo.w1],
      ['w2', repo.w2],
      ['w3', inner],
    ]);
    // a worktree whose folder is gone is gone
    fs.rmSync(far, { recursive: true });
    hub.worktreesChanged(project);
    expect((await client.worktrees(project)).map((w) => w.name)).toEqual(['w1', 'w2', 'w3']);
    // an item is of a worktree the hub lists, its path from the worktree's top
    expect(() => hub.change(project, 'nope:src/a.ts')).toThrow(/no worktree "nope" in .*; its worktrees are: w1, w2, w3/);
    expect(() => hub.change(project, '.:src/a.ts')).toThrow(/no worktree "\."/);
  });

  it('has one holder per worktree: a take replaces the one before, and gen counts them', async () => {
    make([]);
    expect((await w1()).holder).toMatchObject({ client: 'cc', terminal: '', gen: 1 });
    hub.take(project, 'w1', 'cx', 'term_9');
    expect((await w1()).holder).toMatchObject({ client: 'cx', terminal: 'term_9', gen: 2 });
    expect(() => hub.take(project, 'w1', 'gpt')).toThrow(/cc, cx or ag/);
    // an item put in review says the type of the holder that did
    expect(hub.mark(project, 'w1:src/a.ts')).toMatchObject({ by: 'cx', worktree: 'w1', marked: true });
    expect((await client.worktrees(project)).find((w) => w.name === 'w2')).toMatchObject({ path: repo.w2, holder: null });
    expect(() => hub.mark(project, 'w2:src/n.ts')).toThrow(/nobody holds w2/);
  });

  it('tells the stream when a worktree comes, its holder changes, or what its holder has not read changes', async () => {
    make(['w1:src/a.ts']);
    const events: StreamEvent[] = [];
    let state = 'down';
    const stream = new HubStream(() => hub.url, { onEvent: (e) => events.push(e), onState: (s) => (state = s), retryMs: 30 });
    stream.start();
    try {
      await until(() => state === 'connected');
      const told = () => events.filter((e) => e.type === 'worktrees.changed').length;
      hub.take(project, 'w1', 'cx');
      await until(() => told() === 1);
      await client.send(project, 'w1', [{ item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts'), comments: [{ text: 'why?' }] }]);
      await until(() => told() === 2);
      hub.read(project, 'w1');
      await until(() => told() === 3);
      expect(events.filter((e) => e.type === 'worktrees.changed').every((e) => e.data.project === project)).toBe(true);
      // an item's change carries the item as the list answers it
      const last = events.filter((e) => e.type === 'items.changed').at(-1)!;
      expect(last.data).toMatchObject({ project, item: 'w1:src/a.ts', review: { worktree: 'w1', state: 'commented', comments: [{ text: 'why?' }] } });
    } finally {
      stream.stop();
    }
  });

  it('counts what master sent as unread until the holder reads it, and keeps it for a worktree nobody holds', async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts']);
    await client.approve(project, { item: 'w1:src/d.ts', hash: await hashOf('w1:src/d.ts') });
    expect(await w1()).toMatchObject({ unread: 0, unread_since: '', held: 1 });
    const wakes = hub.wakes;
    await client.send(project, 'w1', [{ item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts'), comments: [{ text: 'one' }, { text: 'two' }] }]);
    const after = await w1();
    expect([after.unread, after.held]).toEqual([3, 0]); // (two comments and one approval)
    expect(Number.isNaN(new Date(after.unread_since).getTime())).toBe(false);
    expect(hub.wakes).toBe(wakes + 1); // (its holder is woken once)
    hub.read(project, 'w1');
    expect(await w1()).toMatchObject({ unread: 0, unread_since: '' });
    // a worktree nobody holds: nothing is woken, and what was sent waits for the agent that takes it
    hub.change(project, 'w2:src/n.ts');
    await client.send(project, 'w2', [{ item: 'w2:src/n.ts', hash: await hashOf('w2:src/n.ts'), comments: [{ text: 'three' }] }]);
    expect((await client.worktrees(project)).find((w) => w.name === 'w2')).toMatchObject({ holder: null, unread: 1 });
    expect(hub.wakes).toBe(wakes + 1);
  });

  // ---- Send -----------------------------------------------------------------------------------

  it("holds an approval until master's Send, counts it on the project, and a Send of the worktree releases its own alone", async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts']);
    hub.change(project, 'w2:src/n.ts');
    const d = await client.approve(project, { item: 'w1:src/d.ts', hash: await hashOf('w1:src/d.ts') });
    expect(d).toMatchObject({ state: 'approved', held: true });
    await client.approve(project, { item: 'w2:src/n.ts', hash: await hashOf('w2:src/n.ts') });
    expect((await client.projects()).find((p) => p.id === project)?.held).toBe(2);
    // only w1's items are listed for w1
    expect((await items()).map((i) => i.item).sort()).toEqual(['w1:src/a.ts', 'w1:src/d.ts']);
    expect((await items('w2')).map((i) => i.item)).toEqual(['w2:src/n.ts']);
    // a round on another worktree's item is no part of w1's Send
    const stray = await refusal(client.send(project, 'w1', [{ item: 'w2:src/n.ts', hash: await hashOf('w2:src/n.ts'), comments: [{ text: 'x' }] }]));
    expect([stray.status, stray.message]).toEqual([400, 'w2:src/n.ts: is no item of worktree w1, whose Send this is']);
    // Send of w1: one round on a.ts, and w1's held approval; w2's stays held
    const sent = await client.send(project, 'w1', [{ item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts'), comments: [{ text: 'why?' }] }]);
    expect([sent.comments, sent.approvals]).toEqual([1, 1]);
    expect(sent.items.map((i) => i.item).sort()).toEqual(['w1:src/a.ts', 'w1:src/d.ts']);
    expect(await item('w1:src/d.ts')).toMatchObject({ state: 'approved', held: false });
    expect(await item('w1:src/a.ts')).toMatchObject({ state: 'commented', comments: [{ text: 'why?', kind: 'comment' }] });
    expect(await item('w2:src/n.ts')).toMatchObject({ held: true });
    expect((await client.projects()).find((p) => p.id === project)?.held).toBe(1);
    // nothing left of w1: a Send is refused; so is one of a worktree that is not there
    const none = await refusal(client.send(project, 'w1', []));
    expect([none.status, none.message]).toEqual([400, `nothing of worktree w1 waits to be sent in ${project}`]);
    expect((await refusal(client.send(project, 'w9', []))).status).toBe(404);
    // POST comments is a Send of the whole project: w2's held approval goes with it
    // (asked by hand: the plugin never asks it)
    const res = await fetch(`${hub.url}/v1/projects/${project}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item: 'w1:src/a.ts', text: 'and this', hash: await hashOf('w1:src/a.ts') }),
    });
    expect(res.status).toBe(201);
    expect(await item('w2:src/n.ts')).toMatchObject({ held: false });
  });

  it('sends all or nothing, a refusal naming the item', async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts']);
    await client.approve(project, { item: 'w1:src/d.ts', hash: await hashOf('w1:src/d.ts') });
    const err = await refusal(
      client.send(project, 'w1', [
        { item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts'), comments: [{ text: 'one' }] },
        { item: 'w1:src/d.ts', hash: blobHash(Buffer.from('old')), comments: [{ text: 'two' }] },
      ]),
    );
    expect([err.status, err.code]).toEqual([409, 'changed']);
    expect(err.message).toMatch(/^w1:src\/d\.ts: changed since it was shown/);
    expect((await item('w1:src/a.ts'))!.comments).toEqual([]);
    expect(await item('w1:src/d.ts')).toMatchObject({ held: true });
    // a round on an item with no row is refused so
    const gone = await refusal(client.send(project, 'w1', [{ item: 'w1:src/none.ts', hash: 'h', comments: [{ text: 'x' }] }]));
    expect([gone.status, gone.code, gone.message]).toEqual([404, 'not_found', `w1:src/none.ts: is not in review in ${project}`]);
  });

  it('keeps the kinds of comments, with their words when master wrote none, and needs a passage for explain and approve', async () => {
    make(['w1:src/a.ts']);
    const hash = await hashOf('w1:src/a.ts');
    const anchor = { lines: [2, 2] as [number, number], quote: '  const one = 1;' };
    const bad = await refusal(client.send(project, 'w1', [{ item: 'w1:src/a.ts', hash, comments: [{ kind: 'explain', text: '' }] }]));
    expect(bad.status).toBe(400);
    expect(bad.message).toMatch(/explain is on a passage/);
    const kind = await refusal(client.send(project, 'w1', [{ item: 'w1:src/a.ts', hash, comments: [{ kind: 'note' as never, anchor, text: 'x' }] }]));
    expect(kind.message).toMatch(/kind is comment, explain or approve/);
    await client.send(project, 'w1', [
      {
        item: 'w1:src/a.ts',
        hash,
        comments: [
          { kind: 'explain', anchor, text: '' },
          { kind: 'approve', anchor, text: '' },
          { kind: 'comment', anchor, text: 'and why one' },
        ],
      },
    ]);
    expect((await item('w1:src/a.ts'))!.comments.map((c) => [c.kind, c.text])).toEqual([
      ['explain', 'Explain this passage'],
      ['approve', 'Approve'],
      ['comment', 'and why one'],
    ]);
  });

  it('clears the comments of earlier Sends on an approval, keeps those a Send carries for an approved item, and keeps a note', async () => {
    make(['w1:src/a.ts']);
    const hash = await hashOf('w1:src/a.ts');
    await client.send(project, 'w1', [{ item: 'w1:src/a.ts', hash, comments: [{ text: 'first' }] }]);
    const approved = await client.approve(project, { item: 'w1:src/a.ts', hash, note: 'merge the two loops' });
    expect(approved).toMatchObject({ state: 'approved', held: true, note: 'merge the two loops', comments: [] });
    expect(noteWaiting(approved)).toBe('merge the two loops');
    await client.send(project, 'w1', [{ item: 'w1:src/a.ts', hash, comments: [{ text: 'and rename it' }] }]);
    expect(await item('w1:src/a.ts')).toMatchObject({ state: 'approved', held: false, comments: [{ text: 'and rename it' }] });
    expect((await w1()).settled).toBe(false); // (it holds comments)
    const long = await refusal(client.approve(project, { item: 'w1:src/a.ts', hash, note: 'x'.repeat(2001) }));
    expect(long.status).toBe(400);
  });

  it("settles the change master's note asked for: the file as it is becomes the base, once, after the Send", async () => {
    make(['w1:src/a.ts']);
    await client.approve(project, { item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts'), note: 'name the two' });
    expect(() => hub.settle(project, 'w1:src/a.ts')).toThrow(/waits for master's Send/);
    await client.send(project, 'w1', []);
    expect((await w1()).settled).toBe(false); // (its note waits)
    expect(() => hub.settle(project, 'w1:src/a.ts')).toThrow(/nothing to settle/);
    repo.write('src/a.ts', A_W1 + '// named as the note asked\n', repo.w1);
    await until(async () => (await item('w1:src/a.ts'))?.hash === blobHash(fs.readFileSync(path.join(repo.w1, 'src/a.ts'))));
    hub.settle(project, 'w1:src/a.ts');
    const a = (await item('w1:src/a.ts'))!;
    expect(a).toMatchObject({ state: 'approved', note: 'name the two', note_done: true, base: a.hash });
    expect(noteWaiting(a)).toBe('');
    expect((await w1()).settled).toBe(true);
    expect(() => hub.settle(project, 'w1:src/a.ts')).toThrow(/settled already/);
  });

  it('approves several items in one request, in the order sent, all or nothing; the worktree is settled once all are approved and sent', async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts'], 'change');
    expect(await w1()).toMatchObject({ waits: 2, commented: 0, approved: 0, held: 0, settled: false });
    const a = await hashOf('w1:src/a.ts');
    const d = await hashOf('w1:src/d.ts');
    const stale = await refusal(client.approveMany(project, [{ item: 'w1:src/d.ts', hash: d }, { item: 'w1:src/a.ts', hash: blobHash(Buffer.from('old')) }]));
    expect([stale.status, stale.code]).toEqual([409, 'changed']);
    expect(stale.message).toMatch(/^w1:src\/a\.ts: changed since it was shown/);
    expect((await item('w1:src/d.ts'))!.state).toBe('needs_review');
    const twice = await refusal(client.approveMany(project, [{ item: 'w1:src/d.ts', hash: d }, { item: 'w1:src/d.ts', hash: d }]));
    expect(twice.status).toBe(400);
    const done = await client.approveMany(project, [{ item: 'w1:src/d.ts', hash: d }, { item: 'w1:src/a.ts', hash: a }]);
    expect(done.map((i) => [i.item, i.state, i.held])).toEqual([
      ['w1:src/d.ts', 'approved', true],
      ['w1:src/a.ts', 'approved', true],
    ]);
    expect(await w1()).toMatchObject({ waits: 0, approved: 2, held: 2, settled: false }); // (held: not sent yet)
    await client.send(project, 'w1', []);
    expect(await w1()).toMatchObject({ waits: 0, approved: 2, held: 0, settled: true });
  });

  // ---- every changed file ---------------------------------------------------------------------

  it('lists a changed file no agent marked, compares a file never approved with the file at the merge base, and says a new one is new', async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts'], 'change');
    const a = (await item('w1:src/a.ts'))!;
    expect(a).toMatchObject({ state: 'needs_review', by: '', marked: false, baseline: true });
    expect(comparedOf(a)).toBe('baseline');
    const base = await client.base(project, 'w1:src/a.ts');
    expect([base.from, base.bytes.toString()]).toEqual(['baseline', A_MAIN]);
    expect(comparedOf((await item('w1:src/d.ts'))!)).toBe('new');
    const none = await refusal(client.base(project, 'w1:src/d.ts'));
    expect(none.status).toBe(404);
    // approved: compared with what master approved
    const approved = await client.approve(project, { item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts') });
    expect(comparedOf(approved)).toBe('approved');
    const now = await client.base(project, 'w1:src/a.ts');
    expect([now.from, now.bytes.toString()]).toEqual(['approved', A_W1]);
    // a document under openspec is no code item, and a path that starts with a dot is never watched
    expect(() => hub.change(project, 'w1:openspec/project.md')).toThrow(/lies under openspec/);
    expect(() => hub.change(project, 'w1:.vscode/settings.json')).toThrow(/starts with a dot/);
  });

  it('says a file is marked while it is as the holder marked it, and no longer once it changed, while it still waits', async () => {
    make(['w1:src/a.ts']);
    expect(await item('w1:src/a.ts')).toMatchObject({ state: 'needs_review', marked: true, by: 'cc' });
    repo.write('src/a.ts', A_W1 + 'export const z = 1;\n', repo.w1);
    await until(async () => (await item('w1:src/a.ts'))?.marked === false);
    expect(await item('w1:src/a.ts')).toMatchObject({ state: 'needs_review', marked: false, by: 'cc' });
  });

  it("brings a decided file that changes back to review, saying how master decided, save while master's note stands", async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts']);
    await client.approve(project, { item: 'w1:src/d.ts', hash: await hashOf('w1:src/d.ts') });
    await client.approve(project, { item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts'), note: 'name the two' });
    repo.write('src/d.ts', D_W1 + 'export const e = 5;\n', repo.w1);
    repo.write('src/a.ts', A_W1 + '// as the note asked\n', repo.w1);
    await until(async () => (await item('w1:src/d.ts'))?.state === 'needs_review');
    expect(await item('w1:src/d.ts')).toMatchObject({ last: 'approved', held: false, marked: false });
    expect(await item('w1:src/a.ts')).toMatchObject({ state: 'approved' });
  });

  it('makes a deleted file a deletion master decides: gone, and what it held from base', async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts']);
    await client.approve(project, { item: 'w1:src/d.ts', hash: await hashOf('w1:src/d.ts') });
    fs.rmSync(path.join(repo.w1, 'src/d.ts'));
    fs.rmSync(path.join(repo.w1, 'src/a.ts'));
    await until(async () => !!(await item('w1:src/d.ts'))?.gone && !!(await item('w1:src/a.ts'))?.gone);
    const d = (await item('w1:src/d.ts'))!;
    expect(d).toMatchObject({ state: 'needs_review', hash: 'gone', gone: true, last: 'approved' });
    expect(await client.file(project, 'w1:src/d.ts')).toMatchObject({ gone: true, hash: 'gone' });
    expect((await client.base(project, 'w1:src/d.ts')).bytes.toString()).toBe(D_W1);
    // a file never approved that stands at the merge base is a deletion too: what it held is the file there
    expect((await client.base(project, 'w1:src/a.ts')).bytes.toString()).toBe(A_MAIN);
    // (the approval of a deletion is never unchecked: no checker reads a file that is gone)
    expect(await client.approve(project, { item: 'w1:src/d.ts', hash: 'gone' })).toMatchObject({ state: 'approved', gone: true, hash: 'gone', unchecked: false });
  });

  it('drops a file that is gone and stood nowhere: it leaves review', async () => {
    make(['w1:src/d.ts'], 'change');
    fs.rmSync(path.join(repo.w1, 'src/d.ts'));
    await until(async () => (await items()).length === 0);
  });

  // ---- checks ---------------------------------------------------------------------------------

  it('says which type checked a file as it is now, and that an approval with none standing was unchecked', async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts'], 'change');
    expect((await item('w1:src/a.ts'))!.check).toBeNull();
    // a check counts only from another type than the holder's
    expect(() => hub.check(project, 'cc', 'w1:src/a.ts')).toThrow('cc holds w1: a check counts only from another type');
    hub.check(project, 'cx', 'w1:src/a.ts');
    const checked = (await item('w1:src/a.ts'))!.check!;
    expect(checked.by).toBe('cx');
    expect(Number.isNaN(new Date(checked.at).getTime())).toBe(false);
    expect(await client.approve(project, { item: 'w1:src/a.ts', hash: await hashOf('w1:src/a.ts') })).toMatchObject({ unchecked: false });
    expect(await client.approve(project, { item: 'w1:src/d.ts', hash: await hashOf('w1:src/d.ts') })).toMatchObject({ unchecked: true });
  });

  it('a check stands while the file is as checked and its maker is of another type than the holder now', async () => {
    make(['w1:src/a.ts', 'w1:src/d.ts'], 'change');
    hub.check(project, 'cx', 'w1:src/a.ts');
    hub.check(project, 'cx', 'w1:src/d.ts');
    // the file changes: the check no longer stands on it as it is now
    repo.write('src/a.ts', A_W1 + '// more\n', repo.w1);
    await until(async () => (await item('w1:src/a.ts'))?.check === null);
    // the worktree goes to an agent of the type that checked: that check no longer counts
    expect((await item('w1:src/d.ts'))!.check).toMatchObject({ by: 'cx' });
    hub.take(project, 'w1', 'cx');
    expect((await item('w1:src/d.ts'))!.check).toBeNull();
    // nobody holds the worktree: no check is taken
    hub.change(project, 'w2:src/n.ts');
    expect(() => hub.check(project, 'cx', 'w2:src/n.ts')).toThrow(/nobody holds w2/);
  });
});
