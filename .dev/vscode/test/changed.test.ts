// A worktree's code review in VS Code, as master meets it, against the stand-in hub: the window
// finds its worktree by asking the hub, wherever the worktree's folder lies; the view says the
// worktree's holder, what its holder has not read and whether it is settled; every changed file
// waits, marked by an agent or not; an approved file that changes comes back; a deletion is a
// decision; a file never approved is compared with the start of its branch; another type's check;
// the six marks in the view and the Explorer, folder counts, the legend, and the settled line after
// a Send. A main checkout and a foreign folder show a plain sentence and no review.

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import type { Base, Item } from '../src/hub/types.ts';
import { activate } from '../src/extension.ts';
import { ReviewPages } from '../src/ui/content.ts';
import { when } from '../src/review/worktree.ts';
import { FakeHub, LOOKS_WITHIN_MS } from './fake-hub.ts';
import { A_MAIN, A_W1, D_W1, makeRepo, type TestRepo } from './repo.ts';
import { extensionContext, stub, type StubThread } from './vscode-stub.ts';

const until = (what: () => boolean, timeout = 5000) => vi.waitFor(() => expect(what()).toBe(true), { timeout, interval: 25 });
const KEY = { key: true };

describe('what a page compares a file with', () => {
  const page = (item: Pick<Item, 'base' | 'baseline' | 'hash' | 'gone'>, base: Partial<Base> = {}) => {
    const asked: string[] = [];
    const pages = new ReviewPages({
      loaded: Promise.resolve(),
      find: () => item,
      read: async () => ({ bytes: Buffer.alloc(0), hash: 'h1' }),
      base: async (rel) => {
        asked.push(rel);
        return { bytes: Buffer.from('start\n'), hash: 'b1', from: 'baseline', ...base };
      },
      diff: async () => '',
      noteShown() {},
      forget() {},
    });
    return { pages, asked, item };
  };

  it('is nothing for a file that is new, and nothing is asked', async () => {
    const { pages, asked } = page({ base: '', hash: 'h1', baseline: false, gone: false });
    expect(await pages.baseOf('src/a.ts')).toEqual(Buffer.alloc(0));
    expect(asked).toEqual([]);
  });

  it('is the file at the start of the branch for one never approved, asked once while the file stays as it is', async () => {
    const { pages, asked, item } = page({ base: '', hash: 'h1', baseline: true, gone: false });
    expect((await pages.baseOf('src/a.ts')).toString()).toBe('start\n');
    await pages.baseOf('src/a.ts');
    expect(asked).toHaveLength(1);
    item.hash = 'h2'; // the file changed: asked again
    await pages.baseOf('src/a.ts');
    expect(asked).toHaveLength(2);
  });

  it('is what master approved, read once: a blob never changes', async () => {
    const { pages, asked, item } = page({ base: 'b1', hash: 'h1', baseline: true, gone: false }, { from: 'approved' });
    expect((await pages.baseOf('src/a.ts')).toString()).toBe('start\n');
    item.hash = 'h2';
    await pages.baseOf('src/a.ts');
    expect(asked).toHaveLength(1);
  });

  it('is what a deleted file held, also for one that was new', async () => {
    const { pages, asked } = page({ base: '', hash: 'gone', baseline: false, gone: true });
    expect((await pages.baseOf('src/a.ts')).toString()).toBe('start\n');
    expect(asked).toHaveLength(1);
  });
});

describe("a worktree's code review in VS Code, against the stand-in hub", () => {
  let hub: FakeHub;
  let repo: TestRepo;
  let project = '';
  let n = 0;
  let ctx: ReturnType<typeof extensionContext>;
  let api: ReturnType<typeof activate>;
  const side = (rel: string, s: string) => vscode.Uri.from({ scheme: 'hub-review', path: '/' + rel, query: `project=${project}&worktree=w1&side=${s}` });
  const run = (id: string, ...args: unknown[]) => vscode.commands.executeCommand(id, ...args);
  const item = (rel: string) => api.model.find(rel);
  const roots = () => api.tree.getChildren();
  const files = () => roots().flatMap((n) => (n.type === 'folder' ? api.tree.getChildren(n) : [n]));
  const row = (rel: string) => api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === rel)!);
  const folderRow = (label: string) => api.tree.getTreeItem(roots().find((x) => x.type === 'folder' && x.label === label)!);
  const icon = (rel: string) => (row(rel).iconPath as vscode.ThemeIcon).id;
  const badgeAt = (file: string) => stub.decorations[0].provideFileDecoration(vscode.Uri.file(file));
  const badge = (rel: string) => badgeAt(path.join(repo.w1, rel));
  /** How long the hub takes to see a file changed, or gone, on disk. */
  const looks = () => LOOKS_WITHIN_MS + 1000;
  const view = () => stub.treeViews.get('hubReview.files');
  /** Opens the window on these folders, and waits until it has read the hub's lists. */
  const openOn = async (...folders: string[]) => {
    stub.workspaceFolders = folders.map((f, index) => ({ uri: vscode.Uri.file(f) as never, name: path.basename(f), index }));
    stub.foldersChanged.fire({});
    await api.model.reload();
  };

  beforeAll(async () => {
    hub = new FakeHub();
    await hub.start();
  });
  afterAll(async () => {
    await hub?.stop();
  });
  beforeEach(async () => {
    repo = makeRepo();
    project = `v${++n}`;
    // Every changed file of w1 waits (src/a.ts changed, src/d.ts new); no agent marked any. cc holds it.
    hub.addProject(project, repo.dir);
    hub.take(project, 'w1', 'cc', 'term_1');
    hub.change(project, 'w1:src/a.ts');
    hub.change(project, 'w1:src/d.ts');
    hub.change(project, 'w2:src/n.ts');
    stub.reset();
    stub.workspaceFolders = [{ uri: vscode.Uri.file(repo.w1) as never, name: 'w1', index: 0 }];
    stub.config.set('hubReview.url', hub.url);
    ctx = extensionContext();
    api = activate(ctx as never);
    await until(() => api.model.connection === 'connected' && api.model.items.length === 2, looks());
  });
  afterEach(() => {
    for (const d of ctx?.subscriptions ?? []) d.dispose();
    repo?.remove();
  });

  // ---- where the worktree lies ----------------------------------------------------------------

  it('finds its worktree by asking the hub, though the worktree lies outside the repository, and lists its code alone', async () => {
    expect(path.relative(repo.dir, repo.w1).startsWith('..')).toBe(true);
    expect(api.model.place).toEqual({ project, worktree: 'w1', root: repo.w1, opened: repo.w1, inside: '' });
    expect(view().title).toBe('w1: code review');
    expect(files().map((x) => (x.type === 'file' ? x.rel : ''))).toEqual(['src/a.ts', 'src/d.ts']);
    expect(stub.contexts.get('hubReview.active')).toBe(true);
    // what it asked for: the projects, each one's worktrees, then this worktree's code
    expect(hub.asked).toContain(`GET /v1/projects/${project}/worktrees`);
    expect(hub.asked).toContain(`GET /v1/projects/${project}/items`);
    expect(hub.asked.filter((a) => a.includes('/goals') || a.includes('/agents') || a.includes('/requests'))).toEqual([]);
  });

  it("says the worktree's holder and since when, what its holder has not read, and whether it is settled", async () => {
    const since = () => when(api.model.worktree!.holder!.since);
    expect(view().message).toBe(`Held by cc (Claude Code) since ${since()} · nothing you sent is unread · not settled.`);
    // the worktree goes to another agent: the view follows the hub's stream
    hub.take(project, 'w1', 'cx');
    await until(() => api.model.worktree?.holder?.client === 'cx');
    expect(view().message).toBe(`Held by cx (Codex) since ${since()} · nothing you sent is unread · not settled.`);
    // a Send: one comment and one approval, unread until the holder reads them
    api.model.comment('src/a.ts', undefined, 'why two');
    await run('hubReview.approve', 'src/d.ts');
    await run('hubReview.sendFeedback');
    await until(() => api.model.worktree?.unread === 2);
    expect(view().message).toBe(`Held by cx (Codex) since ${since()} · 2 things you sent are not read yet (since ${when(api.model.worktree!.unread_since)}) · not settled.`);
    expect(stub.said('info').at(-1)).toBe('Sent to the code review of w1: 1 comment on 1 file and 1 approval. Its holder, cx, is told once.');
    hub.read(project, 'w1');
    await until(() => api.model.worktree?.unread === 0);
    expect(view().message).toContain('nothing you sent is unread');
    // the holder puts the file in review again; approved and sent, the worktree is settled
    hub.mark(project, 'w1:src/a.ts');
    await until(() => item('src/a.ts')?.state === 'needs_review');
    await run('hubReview.approve', 'src/a.ts');
    await run('hubReview.sendFeedback');
    expect(view().message).toBe(`Held by cx (Codex) since ${since()} · 1 thing you sent is not read yet (since ${when(api.model.worktree!.unread_since)}) · settled: all approved and sent.`);
  });

  it('says that no agent holds a worktree, and that what master sends waits for the one that takes it', async () => {
    await openOn(repo.w2);
    expect(view().title).toBe('w2: code review');
    expect(view().message).toBe('No agent holds it · nothing you sent is unread · not settled.');
    await run('hubReview.approve', 'src/n.ts');
    await run('hubReview.sendFeedback');
    expect(stub.said('info').slice(-2)).toEqual([
      'Sent to the code review of w2: 1 approval. No agent holds it: what you sent waits for the one that takes it.',
      'w2: all approved and sent: the coordinator merges it.',
    ]);
    expect(view().message).toMatch(/^No agent holds it · 1 thing you sent waits for the agent that takes it \(since .*\) · settled: all approved and sent\.$/);
  });

  it('shows the whole worktree from a folder inside it, and through a link, and marks the files as the window names them', async () => {
    repo.write('lib/e.ts', 'export const e = 5;\n', repo.w1);
    hub.change(project, 'w1:lib/e.ts');
    // a folder inside the worktree: the items are still named from the worktree's top
    const src = path.join(repo.w1, 'src');
    await openOn(src);
    expect(api.model.place).toEqual({ project, worktree: 'w1', root: repo.w1, opened: src, inside: 'src' });
    expect(view().title).toBe('w1: code review');
    expect(files().map((x) => (x.type === 'file' ? x.rel : ''))).toEqual(['lib/e.ts', 'src/a.ts', 'src/d.ts']);
    expect(badgeAt(path.join(src, 'a.ts'))).toMatchObject({ badge: '●' });
    await run('hubReview.openItem', 'src/a.ts');
    expect(await stub.read(side('src/a.ts', 'now'))).toBe(A_W1);
    // the window names the worktree through a link: the same review, and the Explorer's files are the link's
    const link = path.join(repo.top, 'link-to-w1');
    fs.symlinkSync(repo.w1, link);
    await openOn(link);
    expect(api.model.place).toEqual({ project, worktree: 'w1', root: repo.w1, opened: link, inside: '' });
    expect(files()).toHaveLength(3);
    expect(badgeAt(path.join(link, 'src/a.ts'))).toMatchObject({ badge: '●' });
    expect(badgeAt(path.join(link, 'src'))).toMatchObject({ badge: '2' });
    expect(badgeAt(path.join(link, 'lib'))).toMatchObject({ badge: '1' });
    // the files whose marks may have changed are named as the window names them
    const named: string[] = [];
    stub.decorations[0].onDidChangeFileDecorations((uris: vscode.Uri[]) => named.push(...uris.map((u) => u.fsPath)));
    api.marks.refresh();
    expect(named).toContain(path.join(link, 'src/a.ts'));
    // a decision goes to the hub by the item's name from the worktree's top
    await run('hubReview.approve', 'src/a.ts');
    expect(hub.bodies.filter((b) => b.at.endsWith('/approve')).at(-1)!.body).toMatchObject({ item: 'w1:src/a.ts' });
  });

  it('shows no review in the main checkout, and says it is not reviewed', async () => {
    for (const folder of [repo.dir, path.join(repo.dir, 'src')]) {
      await openOn(folder);
      expect(api.model.found).toEqual({ is: 'main', project, folder });
      expect(view().message).toBe(`This window's folder is the main checkout of ${project}: the main checkout is not reviewed; open a worktree.`);
      expect(view().title).toBe('Code Review');
      expect([view().description, view().badge]).toEqual([undefined, undefined]);
      expect(roots()).toEqual([]);
      expect(stub.contexts.get('hubReview.active')).toBe(false);
      expect(badgeAt(path.join(repo.dir, 'src/a.ts'))).toBeUndefined();
    }
    const posts = hub.asked.filter((a) => a.startsWith('POST')).length;
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`This window's folder is the main checkout of ${project}: the main checkout is not reviewed; open a worktree. There is no feedback to send.`);
    expect(hub.asked.filter((a) => a.startsWith('POST')).length).toBe(posts);
  });

  it('shows no review in a foreign folder, and says it is no worktree of any project', async () => {
    for (const folder of [repo.top, path.dirname(repo.w1)]) {
      await openOn(folder);
      expect(api.model.found).toEqual({ is: 'none' });
      expect(view().message).toBe("This window's folder is no worktree of any project.");
      expect(roots()).toEqual([]);
      expect(stub.contexts.get('hubReview.active')).toBe(false);
    }
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe("This window's folder is no worktree of any project. There is no feedback to send.");
    await openOn();
    expect(view().message).toBe('This window has no folder open.');
    // back on the worktree, its review is shown again
    await openOn(repo.w1);
    expect(view().title).toBe('w1: code review');
    expect(files()).toHaveLength(2);
  });

  it('the picker lists every worktree of every project, with where its code stands and who holds it', async () => {
    let offered: Array<{ label: string; description?: string; detail?: string }> = [];
    (api.prompts as { pick: unknown }).pick = async (rows: typeof offered) => {
      offered = rows;
      return undefined;
    };
    await run('hubReview.open');
    expect(offered.filter((r) => r.description?.startsWith(`${project} · `))).toEqual([
      expect.objectContaining({ label: 'w1: code review', description: `${project} · 2 to review · held by cc`, detail: repo.w1 }),
      expect.objectContaining({ label: 'w2: code review', description: `${project} · 1 to review · no agent holds it`, detail: repo.w2 }),
    ]);
  });

  // ---- every changed file ---------------------------------------------------------------------

  it('an unmarked file waits: its row says no agent marked it, j reaches it and a approves it; one an agent marked and then changed says so', async () => {
    expect(view().title).toBe('w1: code review');
    expect(view().description).toBe('2 to review');
    expect(row('src/a.ts').description).toBe('no agent marked it · not checked');
    expect(row('src/d.ts').description).toBe('new · no agent marked it · not checked');
    expect(icon('src/a.ts')).toBe('circle-large-filled');
    await run('hubReview.openItem', 'src/a.ts');
    await run('hubReview.next', KEY);
    expect(api.fileInFront()).toBe('src/d.ts');
    await run('hubReview.approveInFront', KEY);
    await until(() => item('src/d.ts')?.state === 'approved');
    expect(row('src/d.ts').description).toBe('approved without a check · not sent');
    // an agent marks a.ts, then changes it: the mark no longer stands
    hub.mark(project, 'w1:src/a.ts');
    await until(() => item('src/a.ts')?.marked === true, looks());
    expect(item('src/a.ts')!.by).toBe('cc');
    expect(row('src/a.ts').tooltip).toContain('Put in review by cc');
    repo.write('src/a.ts', A_W1 + '// one more line\n', repo.w1);
    await until(() => item('src/a.ts')?.marked === false, looks());
    expect(row('src/a.ts').description).toBe('changed since cc marked it · not checked');
  });

  it('a file never approved opens as a diff against the start of its branch; a new file opens alone, says new, and has no diff', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const diff = stub.executed.filter((x) => x.id === 'vscode.diff').at(-1)!;
    expect(diff.args[2]).toBe('a.ts (start of the branch ↔ now)');
    expect((diff.args[0] as vscode.Uri).query).toContain('side=base');
    expect(await stub.read(diff.args[0] as vscode.Uri)).toBe(A_MAIN);
    expect(stub.contexts.get('hubReview.inFrontHasDiff')).toBe(true);
    await run('hubReview.switchMode');
    expect(stub.said('status').at(-1)).toBe('Cortex Review: src/a.ts: the file as it is now (h: the diff against the start of its branch).');
    await run('hubReview.switchMode');
    await run('hubReview.openItem', 'src/d.ts');
    expect((stub.activeTab!.input as vscode.TabInputText).uri.toString()).toBe(side('src/d.ts', 'now').toString());
    expect(stub.contexts.get('hubReview.inFrontHasDiff')).toBe(false);
    expect(row('src/d.ts').description).toMatch(/^new · /);
    await run('hubReview.switchMode');
    expect(stub.said('status').at(-1)).toBe('Cortex Review: src/d.ts is new: there is only the file as it is now.');
  });

  it('an approved file comes back when it changes: the mark changed since your decision, counted, its diff against the approval', async () => {
    await run('hubReview.approve', 'src/a.ts');
    await run('hubReview.sendFeedback');
    expect(view().description).toBe('1 to review');
    repo.write('src/a.ts', A_W1 + 'export const z = 1;\n', repo.w1);
    await until(() => item('src/a.ts')?.state === 'needs_review', looks());
    expect(item('src/a.ts')).toMatchObject({ last: 'approved' });
    expect(icon('src/a.ts')).toBe('record');
    expect(badge('src/a.ts')).toMatchObject({ badge: '◉' });
    expect(row('src/a.ts').description).toBe('changed since your approval · not checked');
    expect(view().description).toBe('2 to review');
    await run('hubReview.openItem', 'src/d.ts');
    await run('hubReview.next', KEY);
    expect(api.fileInFront()).toBe('src/a.ts');
    const diff = stub.executed.filter((x) => x.id === 'vscode.diff').at(-1)!;
    expect(diff.args[2]).toBe('a.ts (approved ↔ now)');
    expect(await stub.read(diff.args[0] as vscode.Uri)).toBe(A_W1);
  });

  it('a deletion is a decision: its page of what it held, a comment on its line sent with the hash gone, and a approves it with the hash gone', async () => {
    await run('hubReview.approve', 'src/d.ts');
    await run('hubReview.sendFeedback');
    fs.rmSync(path.join(repo.w1, 'src/d.ts'));
    await until(() => item('src/d.ts')?.gone === true, looks());
    expect(item('src/d.ts')).toMatchObject({ state: 'needs_review', hash: 'gone' });
    expect(icon('src/d.ts')).toBe('trash');
    expect(badge('src/d.ts')).toMatchObject({ badge: '✕' });
    expect(row('src/d.ts').description).toBe('deleted');
    expect(view().description).toBe('2 to review');
    // its page is what it held, alone and whole
    await run('hubReview.openItem', 'src/d.ts');
    const held = side('src/d.ts', 'base');
    expect((stub.activeTab!.input as vscode.TabInputText).uri.toString()).toBe(held.toString());
    expect(await stub.read(held)).toBe(D_W1);
    expect(stub.said('status').at(-1)).toBe('Cortex Review: d.ts (deleted: what it held): comment on its lines, or press a to approve the deletion.');
    expect(stub.contexts.get('hubReview.inFrontHasDiff')).toBe(false);
    await run('hubReview.switchMode');
    expect(stub.said('status').at(-1)).toBe('Cortex Review: src/d.ts is deleted: there is only what it held.');
    // master comments on what it held: kept, and sent with the hash gone
    const controller = stub.controllers[0];
    expect(controller.commentingRangeProvider.provideCommentingRanges({ uri: held, lineCount: 2 })).toHaveLength(1);
    expect(controller.commentingRangeProvider.provideCommentingRanges({ uri: side('src/d.ts', 'now'), lineCount: 2 })).toEqual([]);
    const box = controller.createCommentThread(held, new vscode.Range(0, 0, 0, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'keep this constant' });
    expect(api.model.unsentOf('src/d.ts')).toMatchObject([{ hash: 'gone', anchor: { lines: [1, 1], quote: 'export const d = 4;' } }]);
    await until(() => api.threads.shown().some((t) => t.rel === 'src/d.ts'));
    expect(api.threads.shown().find((t) => t.rel === 'src/d.ts')!.thread.uri.toString()).toBe(held.toString());
    await run('hubReview.sendFeedback');
    expect(item('src/d.ts')).toMatchObject({ state: 'commented', comments: [{ text: 'keep this constant', anchor: { lines: [1, 1] } }] });
    expect(hub.bodies.filter((b) => b.at.endsWith('/send')).at(-1)!.body.rounds).toMatchObject([{ item: 'w1:src/d.ts', hash: 'gone' }]);
    // a approves the deletion, bound to the hash gone
    await run('hubReview.openItem', 'src/d.ts');
    await run('hubReview.approveInFront', KEY);
    await until(() => item('src/d.ts')?.state === 'approved');
    expect(hub.bodies.filter((b) => b.at.endsWith('/approve')).at(-1)!.body).toMatchObject({ item: 'w1:src/d.ts', hash: 'gone' });
    expect(row('src/d.ts').description).toBe('deleted, approved · not sent');
    expect(icon('src/d.ts')).toBe('check');
  });

  it('a check by an agent of another type: checked by cx on the row, and an approval with none standing is approved without a check', async () => {
    hub.check(project, 'cx', 'w1:src/a.ts');
    await until(() => !!item('src/a.ts')?.check);
    expect(row('src/a.ts').description).toBe('no agent marked it · checked by cx');
    expect(icon('src/a.ts')).toBe('pass-filled');
    expect(badge('src/a.ts')).toMatchObject({ badge: '◎' });
    expect(row('src/d.ts').description).toBe('new · no agent marked it · not checked');
    await run('hubReview.approve', 'src/a.ts');
    await run('hubReview.approve', 'src/d.ts');
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', unchecked: false });
    expect(row('src/a.ts').description).toBe('approved · not sent');
    expect(row('src/d.ts').description).toBe('approved without a check · not sent');
  });

  it('marks in the Explorer and the view: each file\'s badge, and a folder\'s count, ← or ✓ for every folder above a row', async () => {
    repo.write('lib/deep/e.ts', 'export const e = 5;\n', repo.w1);
    hub.change(project, 'w1:lib/deep/e.ts');
    await until(() => !!item('lib/deep/e.ts'), looks());
    expect(badge('src/a.ts')).toMatchObject({ badge: '●', propagate: false });
    expect(badge('src')).toMatchObject({ badge: '2', propagate: false });
    expect(badge('lib')).toMatchObject({ badge: '1' });
    expect(badge('lib/deep')).toMatchObject({ badge: '1' });
    expect(view().badge).toMatchObject({ value: 3 });
    await run('hubReview.reject', 'lib/deep/e.ts');
    api.marks.refresh();
    expect(badge('lib/deep/e.ts')).toMatchObject({ badge: '←' });
    expect(badge('lib')).toMatchObject({ badge: '←', color: { id: 'list.errorForeground' } });
    await run('hubReview.approve', 'src/a.ts');
    await run('hubReview.approve', 'src/d.ts');
    api.marks.refresh();
    expect(badge('src')).toMatchObject({ badge: '✓', color: { id: 'gitDecoration.addedResourceForeground' } });
    expect(folderRow('src')).toMatchObject({ description: 'all approved', iconPath: { id: 'check' } });
    // a file outside the worktree has none: the main checkout's, another worktree's
    expect(badgeAt(path.join(repo.dir, 'src'))).toBeUndefined();
    expect(badgeAt(path.join(repo.dir, 'src/a.ts'))).toBeUndefined();
    expect(badgeAt(path.join(repo.w2, 'src/n.ts'))).toBeUndefined();
  });

  it('the legend lists the six file marks and the three folder marks, from the view\'s title', async () => {
    await run('hubReview.legend');
    const dialog = stub.dialogs.at(-1)!;
    expect(dialog.text).toBe('What the marks mean');
    const lines = dialog.detail!.split('\n');
    expect(lines.slice(1, 7).map((l) => l.slice(0, 1))).toEqual(['●', '◎', '◉', '✕', '✓', '←']);
    expect(lines.slice(9, 12).map((l) => l.slice(0, 1))).toEqual(['3', '←', '✓']);
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.contributes.menus['view/title']).toContainEqual({ command: 'hubReview.legend', when: 'view == hubReview.files', group: 'navigation@5' });
  });

  it('a Send that leaves the worktree settled says the coordinator merges it', async () => {
    await run('hubReview.approve', 'src/a.ts');
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe('Sent to the code review of w1: 1 approval. Its holder, cc, is told once.');
    expect(api.model.worktree!.settled).toBe(false);
    await run('hubReview.approve', 'src/d.ts');
    await run('hubReview.sendFeedback');
    expect(stub.said('info').slice(-2)).toEqual(['Sent to the code review of w1: 1 approval. Its holder, cc, is told once.', 'w1: all approved and sent: the coordinator merges it.']);
    expect(api.model.worktree!.settled).toBe(true);
  });
});
