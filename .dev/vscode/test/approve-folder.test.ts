// Approve every waiting file of a folder: the plan in the tree's order, what is left
// out and named, the confirmation's words, and the requests of 200 against the stand-in hub.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HubError } from '../src/hub/client.ts';
import type { Item } from '../src/hub/types.ts';
import { confirmationWords, folderApproval, inParts } from '../src/review/approve-folder.ts';
import { findFolder, folderTree } from '../src/review/files.ts';
import { FolderRefused, ReviewModel } from '../src/review/model.ts';
import { blobHash } from '../src/review/text.ts';
import { FakeHub } from './fake-hub.ts';
import { anItem } from './items.ts';
import { makeRepo, type TestRepo } from './repo.ts';

const checked = { by: 'cx', at: '' };
/** A waiting file that another type checked as it is now. */
const item = (rel: string, over: Partial<Item> = {}): Item => anItem({ item: `w1:${rel}`, base: '', hash: `h-${rel}`, check: checked, ...over });
const none = { rejected: () => false, unsent: () => 0 };

describe('the plan of a folder\'s approval', () => {
  const items = [
    item('src/model/loss.py'),
    item('src/model/heads.py'),
    item('src/train.py', { check: null }),
    item('src/model/old_eval.py', { hash: 'gone', gone: true }),
    item('src/model/cache.py', { hash: undefined }),
    item('src/model/config.py', { state: 'approved' }),
    item('src/model/sub/z.py'),
    item('src/model/test_loss.py'),
    item('lib/x.py'),
  ];
  const tree = folderTree(items.map((i) => i.item.slice(3)));

  it('takes the waiting files under the folder, however deep, in the tree\'s order, deletions with the hash gone', () => {
    const plan = folderApproval(findFolder(tree, 'src/model')!, items, none);
    expect(plan.files.map((f) => [f.rel, f.hash, f.gone])).toEqual([
      ['src/model/sub/z.py', 'h-src/model/sub/z.py', false],
      ['src/model/heads.py', 'h-src/model/heads.py', false],
      ['src/model/loss.py', 'h-src/model/loss.py', false],
      ['src/model/old_eval.py', 'gone', true],
      ['src/model/test_loss.py', 'h-src/model/test_loss.py', false],
    ]);
    // no check stands on src/train.py: approved, it is approved without one
    expect(folderApproval(tree, items, none).files.filter((f) => f.unchecked).map((f) => f.rel)).toEqual(['src/train.py']);
    expect(plan.left).toEqual([{ rel: 'src/model/cache.py', why: 'cannot be read now' }]);
    // the whole worktree
    expect(folderApproval(tree, items, none).files.map((f) => f.rel)).toEqual([
      'lib/x.py',
      'src/model/sub/z.py',
      'src/model/heads.py',
      'src/model/loss.py',
      'src/model/old_eval.py',
      'src/model/test_loss.py',
      'src/train.py',
    ]);
  });

  it('leaves out and names a file rejected and not sent, one that cannot be read, and one a key is deciding on', () => {
    const plan = folderApproval(findFolder(tree, 'src/model')!, items, { rejected: (rel) => rel === 'src/model/test_loss.py', unsent: (rel) => (rel === 'src/model/loss.py' ? 2 : 0), deciding: 'src/model/heads.py' });
    expect(plan.files.map((f) => f.rel)).toEqual(['src/model/sub/z.py', 'src/model/loss.py', 'src/model/old_eval.py']);
    expect(plan.files.find((f) => f.rel === 'src/model/loss.py')!.unsent).toBe(2);
    expect(plan.left).toEqual([
      { rel: 'src/model/cache.py', why: 'cannot be read now' },
      { rel: 'src/model/heads.py', why: 'being decided now' },
      { rel: 'src/model/test_loss.py', why: 'rejected, not sent' },
    ]);
  });

  it('words the confirmation: ten paths and "and N more", deletions, no check, comments not sent, and what is not included', () => {
    // (a deletion has no check, and is never approved without one: no checker reads a file that is gone)
    const many = Array.from({ length: 12 }, (_, i) => item(`src/model/f${String(i).padStart(2, '0')}.py`, i < 2 ? { hash: 'gone', gone: true, check: null } : i < 5 ? { check: null } : {}));
    const t = folderTree([...many.map((i) => i.item.slice(3)), 'src/model/cache.py']);
    const all = [...many, item('src/model/cache.py', { hash: undefined })];
    const local = { rejected: () => false, unsent: (rel: string) => (rel === 'src/model/f07.py' ? 1 : 0) };
    const plan = folderApproval(findFolder(t, 'src/model')!, all, local);
    const words = confirmationWords('src/model/', plan);
    expect(words.question).toBe('Approve 12 files in src/model/?');
    expect(words.button).toBe('Approve 12 Files');
    expect(words.detail).toBe(
      [
        Array.from({ length: 10 }, (_, i) => `src/model/f${String(i).padStart(2, '0')}.py`).join('\n') + '\nand 2 more',
        '2 are deletions. 3 have no check: they are approved without a check.',
        'Comments not sent on 1 of them go with your next Send.',
        'Not included: src/model/cache.py (cannot be read now).',
      ].join('\n\n'),
    );
    const one = confirmationWords('lib/', folderApproval(findFolder(tree, 'lib')!, items, none));
    expect([one.question, one.detail, one.button]).toEqual(['Approve 1 file in lib/?', 'lib/x.py', 'Approve 1 File']);
  });

  it('cuts the files into requests of 200', () => {
    expect(inParts(Array.from({ length: 450 }, (_, i) => i)).map((p) => p.length)).toEqual([200, 200, 50]);
    expect(inParts([])).toEqual([]);
  });
});

describe('a folder\'s approval against the stand-in hub', () => {
  let fake: FakeHub;
  let repo: TestRepo;
  let model: ReviewModel;
  let url = '';
  let n = 0;
  const until = (what: () => boolean, timeout = 8000) => vi.waitFor(() => expect(what()).toBe(true), { timeout, interval: 25 });

  beforeAll(async () => {
    fake = new FakeHub();
    url = await fake.start();
  });
  afterAll(async () => {
    await fake?.stop();
  });
  beforeEach(() => {
    repo = makeRepo();
  });
  afterEach(() => {
    model?.dispose();
    repo?.remove();
  });

  const open = async (files: number) => {
    const project = `f${++n}`;
    fake.addProject(project, repo.dir);
    fake.take(project, 'w1', 'cc');
    for (let i = 0; i < files; i++) {
      const rel = `pkg/m${String(i).padStart(3, '0')}.ts`;
      repo.write(rel, `export const m${i} = ${i};\n`, repo.w1);
      fake.mark(project, `w1:${rel}`);
    }
    model = new ReviewModel({ url: () => url, folders: () => [repo.w1], retryMs: 30 });
    model.start();
    await until(() => model.connection === 'connected' && model.items.length === files);
    return project;
  };

  it('approves a folder in one request, all or nothing; a stale hash refuses all and approves none', async () => {
    const project = await open(3);
    const plan = folderApproval(folderTree(model.items.map((i) => i.item.slice(3))), model.items, none);
    // one file changes after the confirmation was shown
    repo.write('pkg/m001.ts', 'export const m1 = 11;\n', repo.w1);
    const err = await model.approveFiles(plan.files).catch((x) => x);
    expect(err).toBeInstanceOf(FolderRefused);
    expect(err).toMatchObject({ approved: 0, rel: 'pkg/m001.ts', reason: 'changed since it was shown: look at it again' });
    expect((await model.client().items(project, 'w1')).every((i) => i.state === 'needs_review')).toBe(true);
    await until(() => model.find('pkg/m001.ts')?.hash === blobHash(Buffer.from('export const m1 = 11;\n')));
    const again = folderApproval(folderTree(model.items.map((i) => i.item.slice(3))), model.items, none);
    const asked = fake.asked.length;
    expect(await model.approveFiles(again.files)).toBe(3);
    expect(fake.asked.slice(asked).filter((a) => a.startsWith('POST '))).toEqual([`POST /v1/projects/${project}/approve`]);
    expect(model.items.every((i) => i.state === 'approved' && i.held)).toBe(true);
  });

  it('approves 250 files in two requests; a refusal in the second leaves the first approved and says how many went', async () => {
    const project = await open(250);
    const plan = folderApproval(folderTree(model.items.map((i) => i.item.slice(3))), model.items, none);
    expect(plan.files).toHaveLength(250);
    const client = model.client();
    const many = vi.spyOn(client, 'approveMany');
    many.mockImplementationOnce((p, items) => client.constructor.prototype.approveMany.call(client, p, items));
    many.mockRejectedValueOnce(new HubError(409, 'changed', 'w1:pkg/m230.ts: changed since it was shown: look at it again'));
    const err = await model.approveFiles(plan.files).catch((x) => x);
    expect(err).toMatchObject({ approved: 200, rel: 'pkg/m230.ts' });
    expect(many.mock.calls.map((c) => c[1].length)).toEqual([200, 50]);
    const states = (await client.items(project, 'w1')).map((i) => i.state);
    expect(states.filter((s) => s === 'approved')).toHaveLength(200);
    expect(states.filter((s) => s === 'needs_review')).toHaveLength(50);
  });

  it('refuses before any request when a file of the plan has a reject not sent', async () => {
    await open(2);
    model.reject('pkg/m000.ts');
    const plan = { files: model.items.map((i) => ({ rel: i.item.slice(3), hash: i.hash!, gone: false, unchecked: false, unsent: 0 })), left: [] };
    const asked = fake.asked.length;
    await expect(model.approveFiles(plan.files)).rejects.toThrow(/is rejected, not sent/);
    expect(fake.asked.length).toBe(asked);
  });
});
