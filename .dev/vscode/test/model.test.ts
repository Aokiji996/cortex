import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HubError } from '../src/hub/client.ts';
import { makeAnchor } from '../src/review/anchor.ts';
import { FeedbackRefused, ReviewModel, type Sent } from '../src/review/model.ts';
import { shortRow } from '../src/review/signs.ts';
import { UNSENT_KEY, type Unsent } from '../src/review/unsent.ts';
import { blobHash } from '../src/review/text.ts';
import { FakeHub, LOOKS_WITHIN_MS } from './fake-hub.ts';
import { A_W1, D_W1, makeRepo, type TestRepo } from './repo.ts';

const until = (what: () => boolean, timeout = 5000) => vi.waitFor(() => expect(what()).toBe(true), { timeout, interval: 25 });

/** What a Send answers, with nothing in it but what a case names. */
const sentOf = (over: Partial<Sent>): Sent => ({ asked: true, comments: 0, files: 0, rejects: 0, explains: 0, approves: 0, approvals: 0, left: [], ...over });
const NOTHING = sentOf({ asked: false });

describe('the review model against the stand-in hub', () => {
  let hub: FakeHub;
  let repo: TestRepo;
  let model: ReviewModel;
  let project = '';
  let n = 0;
  const onW1 = (rel: string) => fs.readFileSync(path.join(repo.w1, rel));

  beforeAll(async () => {
    hub = new FakeHub();
    await hub.start();
  });
  afterAll(async () => {
    await hub?.stop();
  });
  beforeEach(async () => {
    repo = makeRepo();
    project = `p${++n}`;
    hub.addProject(project, repo.dir);
    hub.take(project, 'w1', 'cc');
    hub.take(project, 'w2', 'cx');
    hub.mark(project, 'w1:src/a.ts');
    hub.mark(project, 'w1:src/d.ts');
    hub.mark(project, 'w2:src/n.ts');
    model = new ReviewModel({ url: () => hub.url, folders: () => [repo.w1], retryMs: 50 });
    model.start();
    await until(() => model.connection === 'connected' && model.items.length === 2);
  });
  afterEach(() => {
    model?.dispose();
    repo?.remove();
  });

  it('finds its place from the folder, by the worktrees the hub lists, and lists only its worktree\'s items', () => {
    expect(model.found).toEqual({ is: 'worktree', place: model.place });
    expect(model.place).toEqual({ project, worktree: 'w1', root: repo.w1, opened: repo.w1, inside: '' });
    expect(model.worktree).toMatchObject({ name: 'w1', path: repo.w1, holder: { client: 'cc', gen: 1 }, unread: 0, settled: false });
    expect(hub.asked).toContain(`GET /v1/projects/${project}/worktrees`);
    expect(model.items.map((i) => i.item).sort()).toEqual(['w1:src/a.ts', 'w1:src/d.ts']);
    expect(model.find('src/a.ts')?.hash).toBe(blobHash(onW1('src/a.ts')));
    expect(model.counts()).toEqual({ waiting: 2, commented: 0, approved: 0 });
  });

  it('shows a mark and an unmark as the stream tells them', async () => {
    repo.write('src/e.ts', 'export const e = 5;\n', repo.w1);
    hub.mark(project, 'w1:src/e.ts');
    await until(() => !!model.find('src/e.ts'));
    expect(model.find('src/e.ts')).toMatchObject({ state: 'needs_review', comments: [], hash: blobHash(onW1('src/e.ts')) });
    hub.unmark(project, 'w1:src/e.ts');
    await until(() => !model.find('src/e.ts'));
    // an item of another worktree never shows in this worktree's window
    hub.unmark(project, 'w2:src/n.ts');
    hub.mark(project, 'w2:src/n.ts');
    await new Promise((r) => setTimeout(r, 200));
    expect(model.items.map((i) => i.item).sort()).toEqual(['w1:src/a.ts', 'w1:src/d.ts']);
  });

  it('approves from the list with the list\'s hash, and the base is served', async () => {
    const listed = model.find('src/d.ts')!.hash!;
    const it1 = await model.approve('src/d.ts');
    expect(it1).toMatchObject({ state: 'approved', base: listed });
    expect(model.find('src/d.ts')!.state).toBe('approved');
    const base = await model.base('src/d.ts');
    expect(base.hash).toBe(listed);
    expect(base.bytes.equals(onW1('src/d.ts'))).toBe(true);
    expect(model.order()).toEqual(['src/a.ts']);
    expect(model.counts()).toEqual({ waiting: 1, commented: 0, approved: 1 });
  });

  it('refuses a decision on a file rewritten since it was shown, decides nothing, and then holds the new hash', async () => {
    const shown = await model.read('src/a.ts');
    expect(shown.bytes.toString()).toBe(A_W1);
    model.noteShown('src/a.ts', shown.hash);
    repo.write('src/a.ts', 'export const a = 0;\n', repo.w1);
    const err = await model.approve('src/a.ts').catch((x) => x);
    expect(err).toBeInstanceOf(HubError);
    expect((err as HubError).code).toBe('changed');
    expect(model.find('src/a.ts')!.state).toBe('needs_review');
    expect(model.find('src/a.ts')!.hash).toBe(blobHash(Buffer.from('export const a = 0;\n')));
    // the page is still the old one: a comment written on it is kept, and refused when sent
    model.comment('src/a.ts', undefined, 'x');
    const refused = await model.send().catch((x) => x);
    expect(refused).toBeInstanceOf(FeedbackRefused);
    expect(refused).toMatchObject({ rel: 'src/a.ts', error: { code: 'changed' } });
    expect(refused.reason).toMatch(/^changed since it was shown/);
    expect(model.unsentOf()).toHaveLength(1);
    model.forget('src/a.ts');
    // the page is closed: an approval goes by the list's hash, and carries no comment
    const approved = await model.approve('src/a.ts');
    expect(approved).toMatchObject({ state: 'approved', held: true, comments: [] });
    expect(model.unsentOf()).toHaveLength(1);
    // the comment was still written on the old bytes: the Send refuses it, and nothing goes
    expect(await model.send().catch((x) => x)).toMatchObject({ rel: 'src/a.ts', error: { code: 'changed' } });
    expect(model.find('src/a.ts')).toMatchObject({ state: 'approved', held: true });
    // master looked at it again: the comment is bound to the file as it is, and goes with the approval
    expect(model.lookedAgain('src/a.ts')).toBe(1);
    expect(await model.send()).toEqual(sentOf({ comments: 1, files: 1, approvals: 1 }));
    // comments on an approved item stay on it, and it stays approved: they are no note
    expect(model.find('src/a.ts')).toMatchObject({ state: 'approved', held: false, comments: [{ text: 'x' }] });
    expect(model.unsentOf()).toEqual([]);
  });

  it('sends comments only bound to the bytes they were written on, also when the open page read the file again', async () => {
    const shown = await model.read('src/a.ts');
    model.noteShown('src/a.ts', shown.hash);
    const anchor = makeAnchor(A_W1.split('\n'), 2, 2); // "  const two = 2;"
    model.comment('src/a.ts', anchor, 'why two');
    model.comment('src/d.ts', undefined, 'fine as it is');
    // an agent rewrites the file; the open page reads it again and shows the new bytes
    const B = 'export function a() {\n  return 42;\n}\n';
    repo.write('src/a.ts', B, repo.w1);
    await until(() => model.find('src/a.ts')?.hash === blobHash(Buffer.from(B)), LOOKS_WITHIN_MS + 3000);
    const again = await model.read('src/a.ts');
    model.noteShown('src/a.ts', again.hash);
    const sends = () => hub.asked.filter((a) => a === `POST /v1/projects/${project}/send`).length;
    const before = sends();
    const refused = await model.send().catch((x) => x);
    expect(refused).toBeInstanceOf(FeedbackRefused);
    expect(refused).toMatchObject({ rel: 'src/a.ts', error: { code: 'changed' }, reason: 'changed since it was shown: look at it again' });
    expect(sends()).toBe(before); // refused before any request: nothing reached the hub
    expect(model.find('src/a.ts')!.comments).toEqual([]);
    expect(model.find('src/d.ts')!.comments).toEqual([]);
    expect(model.unsentCount()).toEqual({ comments: 2, rejects: 0, files: 2, approvals: 0 });
    // with the page closed, the list's hash is the new one: still refused
    model.forget('src/a.ts');
    expect(await model.send().catch((x) => x)).toMatchObject({ rel: 'src/a.ts', error: { code: 'changed' } });
    expect(model.find('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
    // master was brought the file and looked again: the next send takes them, bound to the new bytes
    model.noteShown('src/a.ts', again.hash);
    expect(model.lookedAgain('src/a.ts')).toBe(1);
    expect(model.unsentOf('src/a.ts')[0].hash).toBe(again.hash);
    expect(await model.send()).toEqual(sentOf({ comments: 2, files: 2 }));
    expect(model.find('src/a.ts')!.comments.map((c) => c.text)).toEqual(['why two']);
  });

  it('keeps comments still while they are on their way, and loses no words written meanwhile', async () => {
    const one = model.comment('src/a.ts', undefined, 'one');
    const two = model.comment('src/d.ts', undefined, 'two');
    const going = model.send();
    expect(model.busySending).toBe(true);
    expect(() => model.editUnsent(one.id, 'one, better')).toThrow(/being sent/);
    expect(() => model.removeUnsent(two.id)).toThrow(/being sent/);
    expect(() => model.removeUnsentOf('src/d.ts')).toThrow(/being sent/);
    await expect(model.send()).rejects.toThrow(/being sent already/);
    const later = model.comment('src/a.ts', undefined, 'written while it went');
    expect(await going).toEqual(sentOf({ comments: 2, files: 2 }));
    expect(model.find('src/a.ts')!.comments.map((c) => c.text)).toEqual(['one']);
    expect(model.unsentOf()).toEqual([later]);
  });

  it('keeps a refusal that is a sentence about the file whole, and cuts only a name set in front', async () => {
    model.comment('src/a.ts', undefined, 'on a');
    const client = model.client();
    vi.spyOn(client, 'send').mockRejectedValueOnce(new HubError(404, 'not_found', `w1:src/a.ts is not in review in ${project}`));
    const gone = await model.send().catch((x) => x);
    expect(gone).toMatchObject({ rel: 'src/a.ts', reason: `w1:src/a.ts is not in review in ${project}` });
    vi.spyOn(client, 'send').mockRejectedValueOnce(new HubError(400, 'invalid', 'w1:src/a.ts: comment 2: anchor is a JSON object'));
    const bad = await model.send().catch((x) => x);
    expect(bad).toMatchObject({ rel: 'src/a.ts', reason: 'comment 2: anchor is a JSON object' });
    expect(model.unsentOf()).toHaveLength(1);
  });

  it('lets the shown hash win over the list\'s until the page is closed', () => {
    const listed = model.find('src/d.ts')!.hash!;
    model.noteShown('src/d.ts', 'f'.repeat(40));
    expect(model.hashFor('src/d.ts')).toBe('f'.repeat(40));
    model.forget('src/d.ts');
    expect(model.hashFor('src/d.ts')).toBe(listed);
  });

  it('holds an approval until the Send: one request, final at once, told only by the Send', async () => {
    const wakes = hub.wakes;
    const d = await model.approve('src/d.ts');
    expect(d).toMatchObject({ state: 'approved', held: true });
    expect(model.heldCount()).toBe(1);
    expect(model.unsentCount()).toEqual({ comments: 0, rejects: 0, files: 0, approvals: 1 });
    expect((await model.client().projects()).find((p) => p.id === project)?.held).toBe(1);
    expect(hub.asked.filter((a) => a.startsWith(`POST /v1/projects/${project}/`))).toEqual([`POST /v1/projects/${project}/approve`]);
    expect(hub.wakes).toBe(wakes); // the holder is not woken by an approval
    // (master is never gated: an approval no check stood on is recorded as unchecked, and the row says so)
    expect(model.find('src/d.ts')!.unchecked).toBe(true);
    expect(shortRow(model.find('src/d.ts')!)).toBe('approved without a check · not sent');
    // the Send carries it alone
    expect(await model.send()).toEqual(sentOf({ approvals: 1 }));
    expect(model.find('src/d.ts')).toMatchObject({ state: 'approved', held: false });
    expect(model.heldCount()).toBe(0);
    expect(hub.wakes - wakes).toBe(1);
    expect(shortRow(model.find('src/d.ts')!)).toBe('approved without a check');
  });

  it('keeps a reject not sent: no request, the file leaves what waits, and the Send makes it commented', async () => {
    const posts = () => hub.asked.filter((a) => a.startsWith('POST ')).length;
    const before = posts();
    expect(model.reject('src/d.ts')).toBe('kept');
    expect(model.reject('src/d.ts')).toBe('already');
    expect(posts()).toBe(before);
    expect(model.rejectedUnsent('src/d.ts')).toBe(true);
    expect(model.unsentOf()).toMatchObject([{ rel: 'src/d.ts', kind: 'reject', text: '' }]);
    expect(model.find('src/d.ts')!.state).toBe('needs_review'); // the hub has nothing yet
    expect(model.waiting().map((i) => i.item)).toEqual(['w1:src/a.ts']);
    expect(model.order()).toEqual(['src/a.ts']);
    expect(model.counts().waiting).toBe(1);
    expect(model.unsentCount()).toEqual({ comments: 0, rejects: 1, files: 1, approvals: 0 });
    expect(shortRow(model.find('src/d.ts')!, { rejected: true })).toBe('new · rejected · not sent');
    expect(await model.send()).toEqual(sentOf({ comments: 1, files: 1, rejects: 1 }));
    expect(model.find('src/d.ts')).toMatchObject({ state: 'commented', comments: [{ text: 'rejected' }] });
    expect(model.find('src/d.ts')!.comments[0].anchor).toBeUndefined();
    // a reject the hub holds, with nothing after it, is not kept again
    expect(model.reject('src/d.ts')).toBe('already');
    expect(model.unsentOf()).toEqual([]);
  });

  it('removes a reject not sent: the file waits again, and nothing is sent', async () => {
    model.reject('src/a.ts');
    const [r] = model.unsentOf();
    model.removeUnsent(r.id);
    expect(model.rejectedUnsent('src/a.ts')).toBe(false);
    expect(model.order()).toEqual(['src/a.ts', 'src/d.ts']);
    expect(await model.send()).toEqual(NOTHING);
    expect(model.find('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
  });

  it('refuses a on a file rejected and not sent, and r on an approved file, in words, with no request', async () => {
    model.reject('src/a.ts');
    const posts = () => hub.asked.filter((a) => a.startsWith('POST ')).length;
    const before = posts();
    expect(model.refusal('src/a.ts', 'approve')).toBe("src/a.ts is rejected, not sent: remove the reject (its thread's Remove) to approve it.");
    await expect(model.approve('src/a.ts')).rejects.toThrow(/is rejected, not sent: remove the reject/);
    expect(posts()).toBe(before);
    await model.approve('src/d.ts');
    expect(model.refusal('src/d.ts', 'reject')).toBe('src/d.ts is approved, and an approval is final: write a comment on it to ask for more.');
    expect(() => model.reject('src/d.ts')).toThrow(/an approval is final/);
    expect(model.unsentOf().map((u) => [u.rel, u.kind])).toEqual([['src/a.ts', 'reject']]);
  });

  it('approves with a note: the note goes with the approval, and the row follows it to the agent\'s change', async () => {
    const note = 'merge the two loops';
    // (another type's clean check stands on the file: the approval is not one without a check)
    hub.check(project, 'cx', 'w1:src/d.ts');
    await until(() => !!model.find('src/d.ts')?.check);
    const d = await model.approve('src/d.ts', `  ${note} `);
    expect(d).toMatchObject({ state: 'approved', held: true, note });
    expect(hub.bodies.at(-1)!.body).toEqual({ item: 'w1:src/d.ts', hash: model.find('src/d.ts')!.hash, note });
    expect(shortRow(model.find('src/d.ts')!)).toBe(`approved · not sent · note: ${note}`);
    await model.send();
    expect(shortRow(model.find('src/d.ts')!)).toBe(`approved · note waits for the agent`);
    // the agent makes the change: the file waits for no review, and the row says so
    repo.write('src/d.ts', 'export const d = 4; // merged\n', repo.w1);
    await until(() => model.find('src/d.ts')?.hash === blobHash(onW1('src/d.ts')), LOOKS_WITHIN_MS + 3000);
    expect(model.find('src/d.ts')!.state).toBe('approved');
    expect(shortRow(model.find('src/d.ts')!)).toBe(`approved · changed as your note asked`);
    hub.settle(project, 'w1:src/d.ts');
    await until(() => model.find('src/d.ts')?.note_done === true || model.find('src/d.ts')?.base === blobHash(onW1('src/d.ts')), LOOKS_WITHIN_MS + 3000);
    await model.refresh();
    expect(model.find('src/d.ts')).toMatchObject({ state: 'approved', base: blobHash(onW1('src/d.ts')) });
    expect(shortRow(model.find('src/d.ts')!)).toBe('');
  });

  it('refuses a note that is empty or longer than 2,000 characters before any request', async () => {
    const posts = () => hub.asked.filter((a) => a.startsWith('POST ')).length;
    const before = posts();
    await expect(model.approve('src/d.ts', '   ')).rejects.toThrow('A note is 1 to 2,000 characters. Nothing was approved.');
    await expect(model.approve('src/d.ts', 'x'.repeat(2001))).rejects.toThrow('A note is 1 to 2,000 characters: yours has 2,001. Nothing was approved.');
    expect(posts()).toBe(before);
    expect(model.find('src/d.ts')!.state).toBe('needs_review');
    expect(await model.approve('src/d.ts', 'x'.repeat(2000))).toMatchObject({ state: 'approved', note: 'x'.repeat(2000) });
  });

  it('keeps an Explain and an Approve on lines with their kind and no words, sends them with their anchors, and refuses them on a whole file', async () => {
    const anchor = makeAnchor(A_W1.split('\n'), 1, 1);
    const ex = model.comment('src/a.ts', anchor, '', 'explain');
    const ap = model.comment('src/a.ts', anchor, '  keep this ', 'approve');
    expect([ex.kind, ex.text, ap.kind, ap.text]).toEqual(['explain', '', 'approve', 'keep this']);
    expect(() => model.comment('src/a.ts', undefined, '', 'explain')).toThrow('Explain is on lines: select the lines of the file it is about');
    expect(() => model.comment('src/a.ts', undefined, 'x', 'approve')).toThrow('Approve is on lines');
    expect(() => model.comment('src/a.ts', anchor, '', 'comment')).toThrow(/needs words/);
    // an Explain's words may be left empty again; a comment's may not
    model.editUnsent(ex.id, '');
    const c = model.comment('src/a.ts', anchor, 'and a comment');
    expect(() => model.editUnsent(c.id, ' ')).toThrow(/needs words/);
    expect(await model.send()).toEqual(sentOf({ comments: 3, files: 1, explains: 1, approves: 1 }));
    expect(model.find('src/a.ts')!.comments.map((x) => [x.kind, x.text, x.anchor?.lines])).toEqual([
      ['explain', 'Explain this passage', [2, 2]],
      ['approve', 'keep this', [2, 2]],
      ['comment', 'and a comment', [2, 2]],
    ]);
  });

  it('keeps comments as not sent, then sends every file\'s in one request', async () => {
    const sends = () => hub.asked.filter((a) => a === `POST /v1/projects/${project}/send`).length;
    const wakes = hub.wakes;
    const lines = A_W1.split('\n');
    const anchor = makeAnchor(lines, 2, 3);
    expect(anchor).toEqual({ lines: [3, 4], quote: '  const two = 2;\n  return one + two;', prefix: 't function a() { const one = 1; ', suffix: ' } ' });
    model.comment('src/a.ts', anchor, ' Why two? ');
    model.comment('src/a.ts', undefined, 'and name it');
    model.comment('src/d.ts', undefined, 'why four');
    expect(() => model.comment('src/a.ts', undefined, '  ')).toThrow(/needs words/);
    expect(() => model.comment('src/zz.ts', undefined, 'x')).toThrow(/no longer in review/);
    // nothing reached the hub
    expect(model.unsentCount()).toEqual({ comments: 3, rejects: 0, files: 2, approvals: 0 });
    expect(model.unsentOf('src/a.ts').map((u) => u.text)).toEqual(['Why two?', 'and name it']);
    expect(sends()).toBe(0);
    expect(model.counts()).toEqual({ waiting: 2, commented: 0, approved: 0 });
    const sent = await model.send();
    expect(sent).toEqual(sentOf({ comments: 3, files: 2 }));
    expect(model.unsentOf()).toEqual([]);
    expect(model.counts()).toEqual({ waiting: 0, commented: 2, approved: 0 });
    expect(model.find('src/a.ts')!.comments.map((c) => [c.text, c.anchor])).toEqual([
      ['Why two?', anchor],
      ['and name it', undefined],
    ]);
    expect(model.find('src/d.ts')!.comments.map((c) => c.text)).toEqual(['why four']);
    expect(sends()).toBe(1);
    expect(hub.wakes - wakes).toBe(1); // the holder woken once for the whole of it
    // nothing waits: nothing is sent, and nothing asked
    expect(await model.send()).toEqual(NOTHING);
    expect(sends()).toBe(1);
  });

  it('sends comments, rejects and approvals of several files in one Send, and wakes the worktree\'s holder once', async () => {
    for (const name of ['lib/e.ts', 'lib/f.ts', 'lib/g.ts']) {
      repo.write(name, `export const ${name[4]} = 5;\n`, repo.w1);
      hub.mark(project, `w1:${name}`);
    }
    await until(() => ['lib/e.ts', 'lib/f.ts', 'lib/g.ts'].every((r) => !!model.find(r)));
    const wakes = hub.wakes;
    model.comment('src/a.ts', undefined, 'on a');
    model.comment('src/d.ts', makeAnchor(D_W1.split('\n'), 0, 0), '', 'explain');
    model.reject('lib/e.ts');
    await model.approve('lib/f.ts');
    await model.approve('lib/g.ts');
    // unsent comments on an approved file stay comments and go with the Send
    model.comment('lib/g.ts', undefined, 'one more thing');
    const sends = () => hub.asked.filter((a) => a === `POST /v1/projects/${project}/send`).length;
    expect(await model.send()).toEqual(sentOf({ comments: 4, files: 4, rejects: 1, explains: 1, approvals: 2 }));
    expect(sends()).toBe(1);
    expect(hub.wakes - wakes).toBe(1);
    const body = hub.bodies.at(-1)!;
    expect(body.at).toBe(`POST /v1/projects/${project}/send`);
    expect(body.body.worktree).toBe('w1');
    expect(body.body.rounds.find((r: { item: string }) => r.item === 'w1:lib/e.ts').comments).toEqual([{ text: '' }]);
    expect(JSON.stringify(body.body)).not.toContain('note');
    expect(model.find('lib/e.ts')).toMatchObject({ state: 'commented', comments: [{ text: 'rejected' }] });
    expect(model.find('lib/g.ts')).toMatchObject({ state: 'approved', held: false, comments: [{ text: 'one more thing' }] });
    expect(model.find('lib/g.ts')!.note).toBeUndefined();
    expect(model.find('lib/f.ts')).toMatchObject({ state: 'approved', held: false });
    expect(model.find('src/d.ts')!.comments).toMatchObject([{ kind: 'explain', text: 'Explain this passage' }]);
  });

  it('sends only this worktree\'s approvals: those of another worktree stay held', async () => {
    const other = new ReviewModel({ url: () => hub.url, folders: () => [repo.w2], retryMs: 50 });
    other.start();
    try {
      await until(() => other.connection === 'connected' && other.items.length === 1);
      expect(other.place).toMatchObject({ worktree: 'w2', root: repo.w2 });
      await other.approve('src/n.ts');
      await model.approve('src/d.ts');
      expect((await model.client().projects()).find((p) => p.id === project)?.held).toBe(2);
      expect(await model.send()).toEqual(sentOf({ approvals: 1 }));
      await until(() => other.find('src/n.ts')?.held === true && model.find('src/d.ts')?.held === false);
      expect((await model.client().projects()).find((p) => p.id === project)?.held).toBe(1);
      expect(await other.send()).toEqual(sentOf({ approvals: 1 }));
    } finally {
      other.dispose();
    }
  });

  it('sends nothing when the hub refuses: every comment stays unsent and every approval held', async () => {
    model.comment('src/a.ts', undefined, 'on a');
    await model.approve('src/d.ts');
    const client = model.client();
    vi.spyOn(client, 'send').mockRejectedValueOnce(new HubError(409, 'changed', 'w1:src/a.ts: changed since it was shown: look at it again'));
    const refused = await model.send().catch((x) => x);
    expect(refused).toMatchObject({ rel: 'src/a.ts', reason: 'changed since it was shown: look at it again', error: { code: 'changed' } });
    expect(model.unsentCount()).toEqual({ comments: 1, rejects: 0, files: 1, approvals: 1 });
    expect(model.find('src/d.ts')).toMatchObject({ held: true });
    expect((await client.items(project, 'w1')).find((i) => i.item === 'w1:src/d.ts')).toMatchObject({ held: true });
    expect(await model.send()).toEqual(sentOf({ comments: 1, files: 1, approvals: 1 }));
  });

  it('sends nothing when one file was shown other bytes, and names that file', async () => {
    model.comment('src/a.ts', undefined, 'on a');
    model.comment('src/d.ts', undefined, 'on d');
    model.noteShown('src/d.ts', 'f'.repeat(40)); // the page of d showed bytes that are no longer there
    const refused = await model.send().catch((x) => x);
    expect(refused).toBeInstanceOf(FeedbackRefused);
    expect(refused.rel).toBe('src/d.ts');
    expect(refused.error.code).toBe('changed');
    expect(model.unsentCount()).toEqual({ comments: 2, rejects: 0, files: 2, approvals: 0 });
    expect(model.find('src/a.ts')!.comments).toEqual([]);
    expect(model.find('src/d.ts')!.comments).toEqual([]);
    model.forget('src/d.ts');
    model.noteShown('src/d.ts', model.find('src/d.ts')!.hash!); // master looked again
    expect(await model.send()).toMatchObject({ comments: 2, files: 2 });
  });

  it('edits and removes an unsent comment; an approval leaves the file\'s comments not sent, and a reject goes last in its round', async () => {
    const one = model.comment('src/a.ts', undefined, 'first');
    const two = model.comment('src/a.ts', undefined, 'second');
    model.editUnsent(one.id, ' first, better ');
    model.removeUnsent(two.id);
    expect(() => model.removeUnsent(two.id)).toThrow(/no longer waiting/);
    expect(() => model.editUnsent(one.id, ' ')).toThrow(/needs words/);
    expect(model.unsentOf().map((u) => u.text)).toEqual(['first, better']);
    // approve with comments: approved and held at once; the comments stay not sent
    const approved = await model.approve('src/a.ts');
    expect(approved).toMatchObject({ state: 'approved', held: true, comments: [] });
    expect(model.unsentOf().map((u) => u.text)).toEqual(['first, better']);
    // reject with comments: the reject waits beside them, and goes after them
    model.reject('src/d.ts');
    model.comment('src/d.ts', undefined, 'why');
    expect(() => model.editUnsent(model.unsentOf('src/d.ts')[0].id, 'x')).toThrow(/A reject has no words/);
    await model.send();
    expect(model.find('src/a.ts')).toMatchObject({ state: 'approved', comments: [{ text: 'first, better' }] });
    expect(model.find('src/d.ts')!.comments.map((c) => c.text)).toEqual(['why', 'rejected']);
    expect(model.find('src/d.ts')!.state).toBe('commented');
    expect(model.unsentOf()).toEqual([]);
  });

  it('keeps comments on a file no longer in review, and sends the others', async () => {
    model.comment('src/a.ts', undefined, 'on a');
    model.comment('src/d.ts', undefined, 'on d');
    hub.unmark(project, 'w1:src/d.ts');
    await until(() => !model.find('src/d.ts'));
    const sent = await model.send();
    expect(sent).toEqual(sentOf({ comments: 1, files: 1, left: [{ rel: 'src/d.ts', count: 1 }] }));
    expect(model.unsentOf().map((u) => u.text)).toEqual(['on d']);
    expect(model.removeUnsentOf('src/d.ts')).toBe(1);
  });

  it('steps through what waits in the order of the tree', async () => {
    expect(model.order()).toEqual(['src/a.ts', 'src/d.ts']);
    expect(model.next(undefined, 1)).toBe('src/a.ts');
    expect(model.next('src/a.ts', 1)).toBe('src/d.ts');
    expect(model.next('src/d.ts', 1)).toBe('src/a.ts');
    expect(model.next('src/a.ts', -1)).toBe('src/d.ts');
    await model.approve('src/a.ts');
    expect(model.next('src/a.ts', 1)).toBe('src/d.ts');
    await model.approve('src/d.ts');
    expect(model.next('src/a.ts', 1)).toBeUndefined();
  });

  it('sees a file change on disk through the stream, without reading the list again', async () => {
    const refresh = vi.spyOn(model, 'refresh');
    repo.write('src/d.ts', 'export const d = 44;\n', repo.w1);
    const now = blobHash(Buffer.from('export const d = 44;\n'));
    await until(() => model.find('src/d.ts')?.hash === now, LOOKS_WITHIN_MS);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('asked nothing of POST comments in the whole suite: every comment went through the Send', () => {
    expect(hub.asked.filter((a) => a.startsWith('POST ') && a.endsWith('/comments'))).toEqual([]);
  });

  /** A model of a window on `folder`, once it has read the hub's lists. */
  const windowOn = async (folders: string[]) => {
    const m = new ReviewModel({ url: () => hub.url, folders: () => folders, retryMs: 50 });
    m.start();
    await m.loaded;
    await until(() => m.connection === 'connected' && m.projects.some((p) => p.id === project));
    return m;
  };

  it('has no place, and no items, in a foreign folder: one that is no worktree of any project', async () => {
    const elsewhere = await windowOn([repo.top]);
    try {
      expect(elsewhere.found).toEqual({ is: 'none' });
      expect(elsewhere.place).toBeUndefined();
      expect(elsewhere.worktree).toBeUndefined();
      expect(elsewhere.items).toEqual([]);
      await expect(elsewhere.approve('src/a.ts')).rejects.toThrow(/no worktree of any project/);
      await expect(elsewhere.send()).rejects.toThrow(/no worktree of any project/);
    } finally {
      elsewhere.dispose();
    }
  });

  it('has no place in a project\'s main checkout, which is never reviewed, and says which project\'s it is', async () => {
    for (const folder of [repo.dir, path.join(repo.dir, 'src')]) {
      const main = await windowOn([folder]);
      try {
        expect(main.found).toEqual({ is: 'main', project, folder });
        expect(main.place).toBeUndefined();
        expect(main.items).toEqual([]);
        // nothing of the main checkout is asked of the hub
        await expect(main.approve('src/a.ts')).rejects.toThrow(/no worktree of any project/);
      } finally {
        main.dispose();
      }
    }
  });

  it('finds the worktree through a link, and from a folder inside it: the whole worktree is its review', async () => {
    const link = path.join(repo.top, 'link-to-w1');
    fs.symlinkSync(repo.w1, link);
    for (const [folder, inside] of [
      [link, ''],
      [path.join(repo.w1, 'src'), 'src'],
      [path.join(link, 'src'), 'src'],
    ]) {
      const m = await windowOn([folder]);
      try {
        await until(() => m.items.length === 2);
        expect(m.place).toEqual({ project, worktree: 'w1', root: repo.w1, opened: folder, inside });
        // the items are named from the worktree's top, whatever folder of it the window shows
        expect(m.items.map((i) => i.item).sort()).toEqual(['w1:src/a.ts', 'w1:src/d.ts']);
        expect((await m.read('src/a.ts')).bytes.toString()).toBe(A_W1);
      } finally {
        m.dispose();
      }
    }
  });

  it('finds its worktree once the hub lists it: a worktree that comes while the window is open', async () => {
    hub.listedFor = Infinity; // it looks again only when it is told, however long git takes
    const w3 = repo.worktree('w3');
    repo.write('src/q.ts', 'export const q = 1;\n', w3);
    const m = await windowOn([w3]);
    try {
      expect(m.found).toEqual({ is: 'none' }); // (the hub has not seen it yet)
      hub.worktreesChanged(project);
      await until(() => m.place?.worktree === 'w3');
      expect(m.worktree).toMatchObject({ name: 'w3', holder: null });
      hub.change(project, 'w3:src/q.ts');
      await until(() => m.items.length === 1);
      // gone again (its folder removed): the window shows no review
      fs.rmSync(w3, { recursive: true });
      hub.worktreesChanged(project);
      await until(() => m.place === undefined);
      expect(m.found).toEqual({ is: 'none' });
      expect(m.items).toEqual([]);
    } finally {
      hub.listedFor = 250;
      m.dispose();
    }
  });

  it("follows the worktree's entry: its holder, what its holder has not read, and whether it is settled", async () => {
    expect(model.worktree).toMatchObject({ holder: { client: 'cc', gen: 1 }, unread: 0, unread_since: '', settled: false });
    // the worktree goes to another agent
    hub.take(project, 'w1', 'cx', 'term_2');
    await until(() => model.worktree?.holder?.client === 'cx');
    expect(model.worktree!.holder).toMatchObject({ client: 'cx', terminal: 'term_2', gen: 2 });
    // a Send: what it carried is unread until the holder reads it
    model.comment('src/a.ts', undefined, 'why two');
    await model.approve('src/d.ts');
    await model.send();
    await until(() => model.worktree?.unread === 2);
    expect(model.worktree!.unread_since).not.toBe('');
    expect(model.worktree!.settled).toBe(false);
    hub.read(project, 'w1');
    await until(() => model.worktree?.unread === 0);
    // the holder works the comment in and marks the file again; master approves and sends: settled
    hub.mark(project, 'w1:src/a.ts');
    await until(() => model.find('src/a.ts')?.state === 'needs_review');
    await model.approve('src/a.ts');
    await model.send();
    expect(await model.worktreeSettled()).toBe(true);
    expect(model.worktree).toMatchObject({ settled: true, unread: 1, waits: 0, approved: 2, held: 0 });
    // a file changes again: it waits, and the entry, read again once the change is told, is settled no more
    repo.write('src/d.ts', D_W1 + '// more\n', repo.w1);
    await until(() => model.find('src/d.ts')?.state === 'needs_review', LOOKS_WITHIN_MS);
    await until(() => model.worktree?.settled === false && model.worktree?.waits === 1);
  });
});

describe('the review model when the hub goes away', () => {
  let repo: TestRepo;
  const fakes: FakeHub[] = [];
  afterAll(async () => {
    for (const f of fakes) await f.stop();
    repo?.remove();
  });

  it('is down while no hub answers, and reads everything again when one is back elsewhere', async () => {
    repo = makeRepo();
    const one = new FakeHub();
    fakes.push(one);
    let url: string | undefined = await one.start();
    one.addProject('demo', repo.dir);
    one.take('demo', 'w1', 'cc');
    one.mark('demo', 'w1:src/a.ts');
    const model = new ReviewModel({ url: () => url, folders: () => [repo.w1], retryMs: 30 });
    let changes = 0;
    model.onChange(() => changes++);
    model.start();
    try {
      await until(() => model.connection === 'connected' && model.items.length === 1);
      expect(changes).toBeGreaterThan(0);
      await one.stop();
      await until(() => model.connection === 'down');
      url = undefined;
      // (a decision while down fails and says so)
      await expect(model.approve('src/a.ts')).rejects.toThrow(/not reachable/);
      const two = new FakeHub();
      fakes.push(two);
      two.addProject('demo', repo.dir);
      two.take('demo', 'w1', 'cc');
      two.mark('demo', 'w1:src/a.ts');
      two.mark('demo', 'w1:src/d.ts');
      url = await two.start();
      model.retryNow();
      await until(() => model.connection === 'connected' && model.items.length === 2);
      expect(model.problem).toBeUndefined();
    } finally {
      model.dispose();
    }
  });

  it('keeps a failure to read the lists in words', async () => {
    const fake = new FakeHub();
    fakes.push(fake);
    const url = await fake.start();
    fake.failOnce.add('GET /v1/projects');
    const model = new ReviewModel({ url: () => url, folders: () => [], retryMs: 30 });
    model.start();
    try {
      await until(() => model.problem === 'database is locked');
      fake.addProject('later', '/nowhere/repo'); // projects.changed: read again, and it works
      await until(() => model.problem === undefined && model.projects.length === 1);
      // (a project whose folder is not there has no worktrees to ask for)
      expect(model.projects[0]).toMatchObject({ id: 'later', there: false });
      expect(fake.asked.filter((a) => a.endsWith('/worktrees'))).toEqual([]);
    } finally {
      model.dispose();
    }
  });
});

describe('the unsent comments across a reload of the window', () => {
  let repo: TestRepo;
  let fake: FakeHub;
  afterAll(async () => {
    await fake?.stop();
    repo?.remove();
  });

  it('are kept per worktree, and read back by the window opened again', async () => {
    repo = makeRepo();
    fake = new FakeHub();
    const url = await fake.start();
    fake.addProject('demo', repo.dir);
    fake.take('demo', 'w1', 'cc');
    fake.take('demo', 'w2', 'cc');
    fake.mark('demo', 'w1:src/a.ts');
    fake.mark('demo', 'w2:src/n.ts');
    const kept = new Map<string, unknown>();
    const keep = { get: () => kept.get(UNSENT_KEY), set: (v: unknown) => void kept.set(UNSENT_KEY, v) };
    const open = async (folder: string) => {
      const m = new ReviewModel({ url: () => url, folders: () => [folder], retryMs: 30, keep });
      m.start();
      await until(() => m.connection === 'connected' && m.items.length === 1);
      return m;
    };
    const first = await open(repo.w1);
    first.comment('src/a.ts', { lines: [2, 2], quote: '  const one = 1;' }, 'why one');
    first.comment('src/a.ts', { lines: [3, 3] }, '', 'explain');
    first.reject('src/a.ts');
    first.dispose();
    const stored = kept.get(UNSENT_KEY) as Record<string, Unsent[]>;
    expect(Object.keys(stored)).toEqual(['demo\nw1']);
    // the window opened again on w1 has it; a window on another worktree has none of w1's
    const again = await open(repo.w1);
    expect(again.unsentOf()).toMatchObject([
      { rel: 'src/a.ts', kind: 'comment', anchor: { lines: [2, 2] }, text: 'why one' },
      { rel: 'src/a.ts', kind: 'explain', anchor: { lines: [3, 3] }, text: '' },
      { rel: 'src/a.ts', kind: 'reject', text: '' },
    ]);
    expect(again.rejectedUnsent('src/a.ts')).toBe(true);
    expect(again.order()).toEqual([]);
    const elsewhere = await open(repo.w2);
    expect(elsewhere.unsentOf()).toEqual([]);
    elsewhere.comment('src/n.ts', undefined, 'on another worktree');
    expect(Object.keys(kept.get(UNSENT_KEY) as object).sort()).toEqual(['demo\nw1', 'demo\nw2']);
    elsewhere.dispose();
    // what is kept that is no comment is left out; one kept before kinds came is a comment
    kept.set(UNSENT_KEY, {
      'demo\nw1': [
        { id: 'x', rel: 'src/a.ts', text: '', hash: '' },
        7,
        { id: 'y', rel: 'src/a.ts', text: 'ok', hash: 'h', anchor: { lines: [0, 1] } },
        { id: 'z', rel: 'src/a.ts', kind: 'reject', text: 'with words', hash: 'h' },
        { id: 'v', rel: 'src/a.ts', kind: 'explain', text: '', hash: 'h' },
        { id: 'u', rel: 'src/a.ts', kind: 'praise', text: 'ok', hash: 'h' },
        { id: 'old', rel: 'src/a.ts', text: 'from before kinds', hash: 'h', at: 'then' },
      ],
    });
    const odd = await open(repo.w1);
    expect(odd.unsentOf()).toEqual([{ id: 'old', rel: 'src/a.ts', kind: 'comment', text: 'from before kinds', hash: 'h', at: 'then' }]);
    odd.dispose();
    again.dispose();
  });
});
