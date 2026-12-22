// The smoke test that runs inside a real VS Code (started by test/host/run.ts, by hand only): the
// extension as master meets it, against the fake hub and the scratch worktree w1 the window has
// open. It checks the tree, the diff's two sides, approve, a reject kept until the Send, a comment with its anchor sent with it, and
// the link. The same flows run without VS Code in test/ui.test.ts.
import * as assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Mocha from 'mocha';
import * as vscode from 'vscode';
import type { activate } from '../../src/extension.ts';
import { blobHash } from '../../src/review/text.ts';
import { FakeHub } from '../fake-hub.ts';
import { A_W1, D_W1 } from '../repo.ts';

type Api = ReturnType<typeof activate>;

const until = async (ok: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function define(): void {
  describe('Cortex Review in VS Code', () => {
    const repo = process.env.HUB_REVIEW_REPO!;
    const w1 = process.env.HUB_REVIEW_W1!;
    let hub: FakeHub;
    let api: Api;
    const told: string[] = [];
    const page = (rel: string, side: 'base' | 'now') => vscode.Uri.from({ scheme: 'hub-review', path: '/' + rel, query: `project=demo&worktree=w1&side=${side}` });
    const files = () => api.tree.getChildren().flatMap((n) => (n.type === 'folder' ? api.tree.getChildren(n) : [n]));
    const tab = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input;

    before(async () => {
      hub = new FakeHub();
      hub.addProject('demo', repo);
      await hub.start(Number(process.env.HUB_REVIEW_PORT));
      hub.take('demo', 'w1', 'cc');
      hub.mark('demo', 'w1:src/a.ts');
      hub.mark('demo', 'w1:src/d.ts');
      api = await vscode.extensions.getExtension<Api>('cortex.hub-review')!.activate();
      api.prompts.tell = (m) => void told.push(m);
      api.prompts.warn = (m) => void told.push(m);
      api.prompts.error = (m) => void told.push(m);
      api.model.retryNow();
      await until(() => api.model.connection === 'connected' && api.model.items.length === 2, 'the two marked files');
    });
    after(async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await hub.stop();
    });

    it('lists the marked files of w1 with their state', () => {
      assert.equal(api.view.title, 'w1: code review');
      const rows = files().map((n) => api.tree.getTreeItem(n));
      assert.deepEqual(
        rows.map((r) => r.label),
        ['a.ts', 'd.ts'],
      );
      for (const r of rows) assert.equal((r.iconPath as vscode.ThemeIcon).id, 'circle-large-filled');
      // (no agent of another type has checked either file)
      assert.deepEqual(
        rows.map((r) => r.description),
        ['not checked', 'new · not checked'],
      );
    });

    it('opens a file never approved whole, on a page that takes no writing', async () => {
      await vscode.commands.executeCommand('hubReview.openItem', 'src/d.ts');
      await until(() => tab() instanceof vscode.TabInputText, 'the page in front');
      const uri = (tab() as vscode.TabInputText).uri;
      assert.equal(uri.toString(), page('src/d.ts', 'now').toString());
      assert.equal(vscode.window.activeTextEditor?.document.getText(), D_W1);
      assert.equal(vscode.workspace.fs.isWritableFileSystem('hub-review'), false);
      await assert.rejects(Promise.resolve(vscode.workspace.fs.writeFile(uri, Buffer.from('x'))));
      assert.equal(api.model.hashFor('src/d.ts'), blobHash(fs.readFileSync(path.join(w1, 'src/d.ts'))));
    });

    it('approves the file in front, then shows the approved text on the left of a diff', async () => {
      await vscode.commands.executeCommand('hubReview.approveInFront');
      await until(() => hub.rows.find((r) => r.item === 'w1:src/d.ts')?.state === 'approved', 'the approval at the hub');
      fs.appendFileSync(path.join(w1, 'src/d.ts'), 'export const e = 5;\n');
      await until(() => api.model.find('src/d.ts')?.hash === blobHash(fs.readFileSync(path.join(w1, 'src/d.ts'))), 'the change on disk to reach the list');
      await vscode.commands.executeCommand('hubReview.openItem', 'src/d.ts');
      await until(() => tab() instanceof vscode.TabInputTextDiff, 'the diff in front');
      const diff = tab() as vscode.TabInputTextDiff;
      assert.equal(diff.original.toString(), page('src/d.ts', 'base').toString());
      assert.equal((await vscode.workspace.openTextDocument(diff.original)).getText(), D_W1);
      assert.match((await vscode.workspace.openTextDocument(diff.modified)).getText(), /export const e = 5;/);
    });

    it('rejects a file from its row, kept not sent until the Send', async () => {
      const row = files().find((n) => n.type === 'file' && n.rel === 'src/a.ts');
      await vscode.commands.executeCommand('hubReview.reject', row);
      await until(() => api.model.rejectedUnsent('src/a.ts'), 'the reject kept in the window');
      assert.equal(api.model.find('src/a.ts')?.state, 'needs_review', 'nothing reaches the hub before the Send');
    });

    it('keeps a comment made through the comment box as not sent, and sends it with its anchor on Send Feedback', async () => {
      await vscode.commands.executeCommand('hubReview.openItem', 'src/a.ts');
      await sleep(300);
      const box = api.threads.controller.createCommentThread(page('src/a.ts', 'now'), new vscode.Range(1, 0, 3, 0), []);
      const before = hub.comments.get('demo\nw1:src/a.ts')?.length ?? 0;
      await vscode.commands.executeCommand('hubReview.addComment', { thread: box, text: 'why two constants?' });
      assert.equal(hub.comments.get('demo\nw1:src/a.ts')?.length ?? 0, before, 'nothing is sent before Send Feedback');
      assert.equal(api.model.unsentCount().comments, 1);
      await until(() => api.threads.size === 2, 'the threads of the reject and the comment, not sent');
      await vscode.commands.executeCommand('hubReview.sendFeedback');
      // One Send carries the comment and the reject (last in its file's round).
      const [comment, reject] = hub.comments.get('demo\nw1:src/a.ts')?.slice(-2) ?? [];
      assert.deepEqual(comment?.anchor, { lines: [2, 3], quote: A_W1.split('\n').slice(1, 3).join('\n') });
      assert.equal(comment?.text, 'why two constants?');
      assert.equal(reject?.text, 'rejected');
      assert.ok(!hub.asked.some((a) => a.startsWith('POST ') && a.endsWith('/comments')), 'no request went to POST comments');
      // What was sent is no longer shown: the reject's thread and the comment's are gone, and the hub holds both.
      await until(() => api.threads.size === 0, 'no thread is left of the reject and the comment that were sent');
    });

    it('takes the link to its own worktree by showing the view', async () => {
      await api.handleUri(vscode.Uri.parse('vscode://cortex.hub-review/review?project=demo&worktree=w1'));
      assert.deepEqual(told, []);
      assert.equal(api.view.visible, true);
    });
  });
}

export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', timeout: 30000, color: true, reporter: 'spec' });
  mocha.suite.emit('pre-require', globalThis, '', mocha);
  define();
  await new Promise<void>((resolve, reject) => mocha.run((failures) => (failures ? reject(new Error(`${failures} failed`)) : resolve())));
}
