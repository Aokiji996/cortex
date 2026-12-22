import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HubClient, HubError, HubUnreachable, hubAddress, isLocalHub } from '../src/hub/client.ts';
import { blobHash, FakeHub } from './fake-hub.ts';
import { A_MAIN, A_W1, makeRepo, type TestRepo } from './repo.ts';

describe('hubAddress and isLocalHub', () => {
  it('keep an address and nothing more', () => {
    expect(hubAddress(' http://127.0.0.1:46600 ')).toBe('http://127.0.0.1:46600');
    expect(hubAddress('http://localhost:1/')).toBe('http://localhost:1');
    for (const bad of ['', 'nonsense', 'ftp://127.0.0.1:1', 'http://u:p@127.0.0.1:1', 'http://127.0.0.1:1/v1', 'http://127.0.0.1:1/?a=1', 'http://127.0.0.1:1/#x']) {
      expect(() => hubAddress(bad)).toThrow(/is not a hub's address/);
    }
  });
  it('take only this machine', () => {
    expect(isLocalHub('http://127.0.0.1:46600')).toBe(true);
    expect(isLocalHub('http://localhost:46600')).toBe(true);
    expect(isLocalHub('http://[::1]:46600')).toBe(true);
    expect(isLocalHub('http://192.168.1.2:46600')).toBe(false);
    expect(isLocalHub('http://example.com')).toBe(false);
    expect(isLocalHub('http://127.0.0.1:1/v1')).toBe(false);
  });
});

it('a dead port is HubUnreachable', async () => {
  const client = new HubClient('http://127.0.0.1:9');
  await expect(client.projects()).rejects.toBeInstanceOf(HubUnreachable);
});

describe('the client reads the hub\'s shapes', () => {
  /** A hub that answers each request with what the case gives, and keeps what it was sent. */
  const canned = async (answer: (req: http.IncomingMessage, body: string) => { status: number; headers?: Record<string, string>; body: string }) => {
    const sent: Array<{ method?: string; url?: string; body: string }> = [];
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      sent.push({ method: req.method, url: req.url, body });
      const a = answer(req, body);
      res.writeHead(a.status, { 'Content-Type': 'application/json', ...a.headers });
      res.end(a.body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { client: new HubClient(url), sent, stop: () => new Promise<void>((r) => server.close(() => r())) };
  };

  it('base names what the file is compared with, from X-Hub-Base, and its hash from X-Hub-Hash', async () => {
    let from = 'baseline';
    const e = await canned(() => ({ status: 200, headers: { 'X-Hub-Hash': 'abc', 'X-Hub-Base': from }, body: 'old' }));
    try {
      expect(await e.client.base('p', 'w1:a.ts')).toEqual({ bytes: Buffer.from('old'), hash: 'abc', from: 'baseline' });
      from = 'approved';
      expect((await e.client.base('p', 'w1:a.ts')).from).toBe('approved');
      expect(e.sent[0].url).toBe('/v1/projects/p/file?item=w1%3Aa.ts&base=1');
    } finally {
      await e.stop();
    }
  });

  it('asks for one worktree\'s code items, and for a project\'s worktrees; an answer that is no list of worktrees is a refusal', async () => {
    let worktrees: unknown = [{ name: 'w1', path: '/orca/w1', holder: null, unread: 0, unread_since: '', settled: false }];
    const e = await canned((req) => ({ status: 200, body: JSON.stringify(req.url?.includes('/worktrees') ? worktrees : []) }));
    try {
      expect(await e.client.items('p', 'add-head')).toEqual([]);
      expect(e.sent.at(-1)).toMatchObject({ method: 'GET', url: '/v1/projects/p/items?kind=code&worktree=add-head' });
      expect(await e.client.worktrees('p')).toEqual(worktrees);
      expect(e.sent.at(-1)).toMatchObject({ method: 'GET', url: '/v1/projects/p/worktrees' });
      worktrees = { worktrees: [] };
      await expect(e.client.worktrees('p')).rejects.toThrow(/no list of the worktrees of p/);
    } finally {
      await e.stop();
    }
  });

  it('reads a deleted file\'s 404 with the hash gone as gone, and any other 404 as a refusal', async () => {
    let gone = true;
    const e = await canned(() => ({ status: 404, headers: gone ? { 'X-Hub-Hash': 'gone' } : ({} as Record<string, string>), body: JSON.stringify({ error: { code: 'not_found', message: 'w1:a.ts is not in review in p' } }) }));
    try {
      expect(await e.client.file('p', 'w1:a.ts')).toEqual({ bytes: Buffer.alloc(0), hash: 'gone', gone: true });
      gone = false;
      const err = await e.client.file('p', 'w1:a.ts').catch((x) => x);
      expect(err).toBeInstanceOf(HubError);
      expect([err.status, err.code]).toEqual([404, 'not_found']);
    } finally {
      await e.stop();
    }
  });

  it('sends a worktree\'s Send in one request and reads its counts; approves many in one, in the order sent; a note goes with an approval', async () => {
    const item = (name: string) => ({ project: 'p', item: name, worktree: 'w1', kind: 'code', state: 'approved', by: 'cc', base: 'b', at: '', comments: [], held: true });
    const e = await canned((req, body) => {
      const b = JSON.parse(body || '{}');
      if (req.url?.endsWith('/send')) return { status: 200, body: JSON.stringify({ items: [item('w1:a.ts')], questions: [], comments: 2, approvals: 1, answers: 0 }) };
      if (b.items) return { status: 200, body: JSON.stringify({ items: b.items.map((x: { item: string }) => item(x.item)) }) };
      return { status: 200, body: JSON.stringify(item(b.item)) };
    });
    try {
      const rounds = [{ item: 'w1:a.ts', hash: 'h', comments: [{ kind: 'explain' as const, anchor: { lines: [1, 1] as [number, number], quote: 'x' }, text: '' }] }];
      expect(await e.client.send('p', 'w1', rounds)).toEqual({ items: [item('w1:a.ts')], comments: 2, approvals: 1 });
      expect(e.sent.at(-1)).toMatchObject({ method: 'POST', url: '/v1/projects/p/send' });
      expect(JSON.parse(e.sent.at(-1)!.body)).toEqual({ rounds, worktree: 'w1' });
      const many = await e.client.approveMany('p', [
        { item: 'w1:b.ts', hash: 'h2' },
        { item: 'w1:a.ts', hash: 'h1' },
      ]);
      expect(many.map((i) => i.item)).toEqual(['w1:b.ts', 'w1:a.ts']);
      expect(JSON.parse(e.sent.at(-1)!.body)).toEqual({ items: [{ item: 'w1:b.ts', hash: 'h2' }, { item: 'w1:a.ts', hash: 'h1' }] });
      await e.client.approve('p', { item: 'w1:a.ts', hash: 'h1', note: 'merge the two loops' });
      expect(JSON.parse(e.sent.at(-1)!.body)).toEqual({ item: 'w1:a.ts', hash: 'h1', note: 'merge the two loops' });
    } finally {
      await e.stop();
    }
  });

  it('says a refusal of many approvals names the item, as the hub words it', async () => {
    const e = await canned(() => ({ status: 409, body: JSON.stringify({ error: { code: 'changed', message: 'w1:a.ts: changed since it was shown: look at it again' } }) }));
    try {
      const err = await e.client.approveMany('p', [{ item: 'w1:a.ts', hash: 'h' }]).catch((x) => x);
      expect(err).toMatchObject({ status: 409, code: 'changed', message: 'w1:a.ts: changed since it was shown: look at it again' });
    } finally {
      await e.stop();
    }
  });
});

const refusal = async (p: Promise<unknown>): Promise<HubError> => {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(HubError);
    return err as HubError;
  }
  throw new Error('it was not refused');
};

describe('client against the stand-in hub', () => {
  let hub: FakeHub;
  let repo: TestRepo;
  let client: HubClient;
  const onDisk = (rel: string) => fs.readFileSync(path.join(repo.w1, rel));

  beforeAll(async () => {
    hub = new FakeHub();
    await hub.start();
    repo = makeRepo();
    repo.write('src/e.ts', 'export const e = 5;\n', repo.w1);
    hub.addProject('demo', repo.dir);
    hub.take('demo', 'w1', 'cc', 'term_1');
    hub.mark('demo', 'w1:src/a.ts');
    hub.mark('demo', 'w1:src/d.ts');
    hub.change('demo', 'w1:src/e.ts');
    client = new HubClient(hub.url);
  });
  afterAll(async () => {
    await hub?.stop();
    repo?.remove();
  });

  it('lists the projects, each with its repository, whose main checkout holds its openspec folder', async () => {
    expect(await client.projects()).toEqual([{ id: 'demo', repo: repo.dir, docs: path.join(repo.dir, 'openspec'), there: true, priority: 0, held: 0 }]);
  });

  it("lists a project's worktrees, wherever their folders lie, each with its holder, what its holder has not read and whether it is settled", async () => {
    const all = await client.worktrees('demo');
    expect(all.map((w) => [w.name, w.path, w.holder])).toEqual([['w1', repo.w1, all[0].holder], ['w2', repo.w2, null]]);
    expect(all[0]).toMatchObject({ name: 'w1', path: repo.w1, branch: 'w1', holder: { client: 'cc', terminal: 'term_1', gen: 1 }, waits: 3, commented: 0, approved: 0, held: 0, unread: 0, unread_since: '', settled: false });
    expect(all[0].head).toMatch(/^[0-9a-f]{40}$/);
    expect(Number.isNaN(new Date(all[0].holder!.since).getTime())).toBe(false);
    const err = await refusal(client.worktrees('nope'));
    expect(err.status).toBe(404);
  });

  it("lists a worktree's code items with their worktree, hash, facts and comments", async () => {
    const items = await client.items('demo', 'w1');
    expect(items.map((i) => i.item).sort()).toEqual(['w1:src/a.ts', 'w1:src/d.ts', 'w1:src/e.ts']);
    const a = items.find((i) => i.item === 'w1:src/a.ts')!;
    expect(a).toEqual({
      project: 'demo',
      item: 'w1:src/a.ts',
      worktree: 'w1',
      kind: 'code',
      state: 'needs_review',
      by: 'cc',
      base: '',
      at: a.at,
      hash: blobHash(onDisk('src/a.ts')),
      comments: [],
      held: false,
      marked: true,
      last: '',
      gone: false,
      baseline: true,
      check: null,
      unchecked: false,
    });
    // a new file no agent marked: it stands nowhere in what it is compared with, and `by` is empty
    expect(items.find((i) => i.item === 'w1:src/e.ts')).toMatchObject({ by: '', marked: false, baseline: false, base: '' });
    // a worktree that is not there is refused, the project's worktrees named
    const err = await refusal(client.items('demo', 'w9'));
    expect(err.status).toBe(404);
    expect(err.message).toContain('w1');
  });

  it('serves the file with its hash', async () => {
    const f = await client.file('demo', 'w1:src/a.ts');
    expect(f.bytes.toString()).toBe(A_W1);
    expect(f.hash).toBe(blobHash(f.bytes));
  });

  it('compares a file never approved with the file at the merge base, and has nothing for a file that is new', async () => {
    const base = await client.base('demo', 'w1:src/a.ts');
    expect([base.bytes.toString(), base.hash, base.from]).toEqual([A_MAIN, blobHash(Buffer.from(A_MAIN)), 'baseline']);
    const err = await refusal(client.base('demo', 'w1:src/d.ts'));
    expect([err.status, err.code]).toEqual([404, 'not_found']);
  });

  it('takes a comment with its anchor through the worktree\'s Send', async () => {
    const { hash } = await client.file('demo', 'w1:src/a.ts');
    const anchor = { lines: [3, 4] as [number, number], quote: '  const two = 2;\n  return one + two;' };
    const sent = await client.send('demo', 'w1', [{ item: 'w1:src/a.ts', hash, comments: [{ anchor, text: 'Why two?' }] }]);
    expect(sent.comments).toBe(1);
    expect(sent.items[0].state).toBe('commented');
    expect(sent.items[0].comments.at(-1)).toMatchObject({ kind: 'comment', anchor, text: 'Why two?' });
    const listed = (await client.items('demo', 'w1')).find((i) => i.item === 'w1:src/a.ts')!;
    expect(listed.comments.at(-1)!.anchor).toEqual(anchor);
    // what the Send carried is unread until the worktree's holder reads it
    const w1 = (await client.worktrees('demo'))[0];
    expect([w1.unread, w1.commented, w1.waits]).toEqual([1, 1, 2]);
    expect(w1.unread_since).toBe(sent.items[0].comments.at(-1)!.at);
    hub.read('demo', 'w1');
    expect((await client.worktrees('demo'))[0]).toMatchObject({ unread: 0, unread_since: '' });
  });

  it('takes a quick reject as "rejected" with no anchor', async () => {
    const { hash } = await client.file('demo', 'w1:src/e.ts');
    const sent = await client.send('demo', 'w1', [{ item: 'w1:src/e.ts', hash, comments: [{ text: '' }] }]);
    expect(sent.items[0].state).toBe('commented');
    expect(sent.items[0].comments.at(-1)!.text).toBe('rejected');
    expect(sent.items[0].comments.at(-1)!.anchor).toBeUndefined();
  });

  it('takes an Explain and an Approve on lines with no words as the hub words them', async () => {
    const { hash } = await client.file('demo', 'w1:src/a.ts');
    const anchor = { lines: [2, 2] as [number, number], quote: '  const one = 1;' };
    const sent = await client.send('demo', 'w1', [
      {
        item: 'w1:src/a.ts',
        hash,
        comments: [
          { kind: 'explain', anchor, text: '' },
          { kind: 'approve', anchor, text: 'this one stays' },
        ],
      },
    ]);
    expect(sent.items[0].comments.slice(-2)).toMatchObject([
      { kind: 'explain', anchor, text: 'Explain this passage' },
      { kind: 'approve', anchor, text: 'this one stays' },
    ]);
    // an Explain needs lines
    const err = await refusal(client.send('demo', 'w1', [{ item: 'w1:src/a.ts', hash, comments: [{ kind: 'explain', text: '' }] }]));
    expect([err.status, err.code]).toEqual([400, 'invalid']);
  });

  it('sends rounds over several items in one request, all or nothing, a refusal naming the item', async () => {
    const count = async () => Object.fromEntries((await client.items('demo', 'w1')).map((i) => [i.item, i.comments.length]));
    const before = await count();
    const a = (await client.file('demo', 'w1:src/a.ts')).hash;
    const e = (await client.file('demo', 'w1:src/e.ts')).hash;
    const anchor = { lines: [2, 2] as [number, number], quote: '  const one = 1;' };
    // one item changed since it was shown: nothing is written, and the refusal names it
    const err = await refusal(
      client.send('demo', 'w1', [
        { item: 'w1:src/a.ts', hash: a, comments: [{ anchor, text: 'one' }] },
        { item: 'w1:src/e.ts', hash: blobHash(Buffer.from('old')), comments: [{ text: 'two' }] },
      ]),
    );
    expect([err.status, err.code]).toEqual([409, 'changed']);
    expect(err.message).toMatch(/^w1:src\/e\.ts: changed since it was shown/);
    expect(await count()).toEqual(before);
    const err2 = await refusal(client.send('demo', 'w1', [{ item: 'w1:src/a.ts', hash: a, comments: [{ text: 'ok' }, { anchor: [1] as never, text: 'bad' }] }]));
    expect(err2.message).toBe('w1:src/a.ts: comment 2: anchor is a JSON object');
    expect(await count()).toEqual(before);
    // taken: both items, in the order sent
    const sent = await client.send('demo', 'w1', [
      { item: 'w1:src/a.ts', hash: a, comments: [{ anchor, text: 'one' }, { text: 'and the whole' }] },
      { item: 'w1:src/e.ts', hash: e, comments: [{ text: 'two' }] },
    ]);
    expect(sent.comments).toBe(3);
    expect(sent.items.map((i) => [i.item, i.state])).toEqual([
      ['w1:src/a.ts', 'commented'],
      ['w1:src/e.ts', 'commented'],
    ]);
    expect(sent.items[0].comments.slice(-2)).toMatchObject([{ anchor, text: 'one' }, { text: 'and the whole' }]);
    const after = await count();
    expect([after['w1:src/a.ts'] - before['w1:src/a.ts'], after['w1:src/e.ts'] - before['w1:src/e.ts'], after['w1:src/d.ts'] - before['w1:src/d.ts']]).toEqual([2, 1, 0]);
  });

  it('approves: the base is the hash, and its bytes are served', async () => {
    const { hash } = await client.file('demo', 'w1:src/d.ts');
    const it1 = await client.approve('demo', { item: 'w1:src/d.ts', hash });
    expect(it1.state).toBe('approved');
    expect(it1.base).toBe(hash);
    const base = await client.base('demo', 'w1:src/d.ts');
    expect([base.hash, base.from]).toEqual([hash, 'approved']);
    expect(base.bytes.equals(onDisk('src/d.ts'))).toBe(true);
    expect(await client.diff('demo', 'w1:src/d.ts')).toBe('');
  });

  it('refuses a stale hash with 409 changed and decides nothing', async () => {
    const { hash } = await client.file('demo', 'w1:src/d.ts');
    const a = await client.file('demo', 'w1:src/a.ts');
    repo.write('src/a.ts', A_W1 + '// more\n', repo.w1);
    const err = await refusal(client.approve('demo', { item: 'w1:src/a.ts', hash: a.hash }));
    expect([err.status, err.code]).toEqual([409, 'changed']);
    const err2 = await refusal(client.send('demo', 'w1', [{ item: 'w1:src/a.ts', hash: a.hash, comments: [{ text: 'x' }] }]));
    expect(err2.code).toBe('changed');
    expect((await client.items('demo', 'w1')).find((i) => i.item === 'w1:src/a.ts')!.state).not.toBe('approved');
    // the approved file is still compared with what master approved
    repo.write('src/d.ts', 'export const d = 5;\n', repo.w1);
    const diff = await client.diff('demo', 'w1:src/d.ts');
    expect(diff).toContain('-export const d = 4;');
    expect(diff).toContain('+export const d = 5;');
    expect((await client.base('demo', 'w1:src/d.ts')).hash).toBe(hash);
  });

  it('refuses a decision with no hash', async () => {
    const err = await refusal(client.approve('demo', { item: 'w1:src/e.ts', hash: '' }));
    expect([err.status, err.code]).toEqual([400, 'invalid']);
  });

  it('says what is not in review, and which projects there are', async () => {
    const err = await refusal(client.file('demo', 'w1:src/none.ts'));
    expect([err.status, err.code]).toEqual([404, 'not_found']);
    const err2 = await refusal(client.items('nope', 'w1'));
    expect(err2.status).toBe(404);
    expect(err2.message).toContain('demo');
  });

  it('asked nothing of POST comments in the whole suite: every comment went through the Send', () => {
    expect(hub.asked.filter((a) => a.startsWith('POST ') && a.endsWith('/comments'))).toEqual([]);
  });

  it('sends no Origin', async () => {
    await client.projects();
    expect(hub.headers.every((h) => h.origin === undefined)).toBe(true);
  });

  it('answers a foreign Origin and Host with a refusal', async () => {
    const res = await fetch(`${hub.url}/v1/projects`, { headers: { Origin: 'vscode-webview://abc' } });
    expect(res.status).toBe(403);
    const port = new URL(hub.url).port;
    const status = await new Promise<number>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '/v1/projects', headers: { Host: 'evil.example:80' } }, (r) => {
          r.resume();
          resolve(r.statusCode ?? 0);
        })
        .on('error', reject);
    });
    expect(status).toBe(421);
  });
});

describe('the plugin\'s requests', () => {
  it('never name POST comments: the hub takes it as a Send of the whole project', () => {
    const src = path.resolve(import.meta.dirname, '../src');
    const files = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const code = fs
        .readFileSync(path.join(src, f), 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line))
        .join('\n');
      expect(code, f).not.toMatch(/\/comments[`'"]/);
    }
    for (const gone of ['comment', 'round', 'rounds']) expect(Object.getOwnPropertyNames(HubClient.prototype)).not.toContain(gone);
  });
});
