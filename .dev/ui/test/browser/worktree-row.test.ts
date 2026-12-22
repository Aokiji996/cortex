// A worktree's one code review. Code is reviewed in VS Code, so the page never lists code files one
// by one: in the side menu a worktree's branch ends with its `vscode` row, after its tree, with the
// VS Code icon and how many of its code files wait, and a press opens VS Code on the worktree's
// folder (`vscode://file<path>`); the merged docs have no such row. In the lists (the inbox, the
// project's page, the worktree's page) its code files are one row that counts them and opens the
// same; its card and its page's head open it too. A worktree whose code was sent back with a
// comment shows no count, here or in the inbox, until the commented file is in review again; one
// whose code is approved counts none, and says settled once everything of it is approved and sent.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { callStore, closeChrome, doc, flat, Hub, itemAt, sideTree, unfoldAll, unfoldDirs, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn, cx: StandIn;
const P = 'vggt_any', W = 'depth', SOLO = 'tune-loss';
const side = `.side .proj-branch[data-project="${P}"]`;
const DOCS = [doc(W, 'changes/depth/proposal.md'), doc(W, 'changes/depth/design.md')];
const rowsOf = (page: Page, within: string) => page.locator(`${within} .ft-row`).evaluateAll((els) => els.map((x) => (
  x.classList.contains('ft-wt') ? `wt:${x.getAttribute('data-worktree')}` : x.classList.contains('ft-code') ? `vscode:${x.getAttribute('data-worktree')}`
    : (x.getAttribute('data-path') ?? '') + (x.classList.contains('ft-folder') ? '/' : ''))));
/** The address that opens VS Code on a worktree's folder, by the path the hub answers for it. */
const vscode = async (hub: Hub, project: string, worktree: string) => `vscode://file${(await hub.worktrees(project)).find((w) => w.name === worktree).path}`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  cc = await h.agent(P, W, 'cc');
  for (const item of DOCS) { h.write(P, item, `# ${item}\n`); await cc.review(item); }
  for (const f of ['src/a.py', 'src/b.py']) { h.write(P, `${W}:${f}`, `# ${f}\n`); await cc.review(f); }
  cx = await h.agent(P, SOLO, 'cx');
  h.write(P, `${SOLO}:train.py`, '# train\n');
  await cx.review('train.py');
});
after(async () => { await closeChrome(); await h?.stop(); });

test('a worktree\'s vscode row ends its branch of the side menu, after its tree, and counts its code files that wait; the merged docs have none', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, tree = sideTree(P, W);
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, W);
  // its folders folded: the code row stands after them; a folder counts its documents, the worktree's row the code too
  await page.locator(`${tree} .ft-folder[data-path="changes"]`).waitFor();
  assert.deepEqual(await rowsOf(page, tree), [`wt:${W}`, 'changes/', `vscode:${W}`]);
  assert.equal(flat(await page.locator(`${tree} .ft-folder[data-path="changes"] .wait`).textContent()), '2', 'the two documents: code lies in no folder of the tree');
  assert.equal(flat(await page.locator(`${tree} .ft-wt .wait`).textContent()), '4', '2 documents and 2 code files');
  await unfoldAll(page, tree);
  assert.deepEqual(await rowsOf(page, tree), [`wt:${W}`, 'changes/', 'changes/depth/', 'changes/depth/proposal.md', 'changes/depth/design.md', `vscode:${W}`]);
  const row = page.locator(`${tree} .ft-code[data-worktree="${W}"]`);
  assert.equal(flat(await row.locator('.nm').textContent()), 'vscode');
  assert.equal(await row.locator('img.vscode-icon').count(), 1);
  assert.equal(flat(await row.locator('.wait').textContent()), '2');
  assert.equal(await row.getAttribute('href'), await vscode(h, P, W));
  assert.equal(await row.getAttribute('title'), `Open the code review of the worktree ${W} in VS Code: 2 code files wait for you`);
  // a worktree with code alone: its branch is its row, the word that it holds no docs, and its code row
  await unfoldDirs(page, P, SOLO);
  const solo = page.locator(`${sideTree(P, SOLO)} .ft-code`);
  await page.locator(`${sideTree(P, SOLO)} .side-empty`, { hasText: 'No docs yet.' }).waitFor();
  assert.deepEqual(await rowsOf(page, sideTree(P, SOLO)), [`wt:${SOLO}`, `vscode:${SOLO}`]);
  assert.equal(await solo.getAttribute('href'), await vscode(h, P, SOLO));
  assert.equal(await solo.getAttribute('title'), `Open the code review of the worktree ${SOLO} in VS Code: 1 code file waits for you`);
  assert.equal(flat(await solo.locator('.wait').textContent()), '1');
  // one row per worktree, none for the merged docs
  await unfoldDirs(page, P, '');
  await page.locator(`${sideTree(P, '')} .docs-tree`).waitFor();
  assert.equal(await page.locator(`${sideTree(P, '')} .ft-code`).count(), 0);
  assert.equal(await page.locator(`${side} .ft-code`).count(), 2);
}));

test('in the lists a worktree\'s code files are one row that counts them and opens VS Code; its card and its page open it too', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, to = await vscode(h, P, W), code = (within: string, wt: string) => page.locator(`${within} .row[data-type="code"][data-project="${P}"][data-worktree="${wt}"]`);
  // the inbox
  const inbox = '.view[aria-label="Inbox"]';
  await code(inbox, W).waitFor();
  assert.equal(flat(await code(inbox, W).locator('.nm').textContent()), `${W} · 2 code files`);
  assert.equal(flat(await code(inbox, SOLO).locator('.nm').textContent()), `${SOLO} · 1 code file`);
  await until(async () => (await code(inbox, W).getAttribute('href')) === to, 'the row opens VS Code on the worktree\'s folder');
  assert.equal(await page.locator(`${inbox} .row[data-type="code"]`).count(), 2, 'one row per worktree');
  assert.equal(await page.locator(`${inbox} .row[data-item^="${W}:src/"]`).count(), 0, 'no code file has a row of its own');
  assert.equal(flat(await page.locator(`${inbox} .inbox-count`).textContent()), '4 things need you', 'two documents and two code rows');
  // the project's page: the same rows among what needs review, and each worktree's card
  await page.goto(`${h.url}/#/p/${P}`);
  const needs = `.view[aria-label="Project ${P}"] [data-group="needs_review"]`;
  await code(needs, W).waitFor();
  assert.equal(flat(await page.locator(`${needs} .list-head`).textContent()), 'Needs review · 4');
  assert.equal(flat(await code(needs, W).locator('.nm').textContent()), `${W} · 2 code files`);
  assert.equal(await code(needs, W).getAttribute('href'), to);
  assert.equal(await page.locator(`.wt-card[data-worktree="${W}"] .wt-vscode`).getAttribute('href'), to);
  assert.equal(flat(await page.locator(`.wt-card[data-worktree="${W}"] .wt-vscode`).textContent()), 'Code in VS Code');
  // the worktree's own page: one row in "Needs you", the head's button, and the code row after its docs
  await page.goto(`${h.url}/#/p/${P}/w/${W}`);
  const view = `.wt-view[data-worktree="${W}"]`;
  await code(`${view} [data-group="needs"]`, W).waitFor();
  assert.equal(flat(await page.locator(`${view} [data-group="needs"] .list-head`).textContent()), 'Needs you · 3');
  assert.equal(flat(await code(`${view} [data-group="needs"]`, W).locator('.nm').textContent()), `${W} · 2 code files`);
  assert.equal(await code(`${view} [data-group="needs"]`, W).getAttribute('href'), to);
  assert.equal(await page.locator(`${view} .wt-head .wt-vscode`).getAttribute('href'), to);
  const own = page.locator(`${view} .wt-tree .ft-code[data-worktree="${W}"]`);
  await own.waitFor();
  assert.equal(await own.getAttribute('href'), to);
  assert.equal(flat(await own.locator('.wait').textContent()), '2');
  assert.deepEqual((await rowsOf(page, `${view} .wt-tree`)).slice(-1), [`vscode:${W}`], 'after its tree');
  // a code file opened by its address is not drawn: it says where code is reviewed
  await page.goto(`${h.url}/${itemAt(P, `${W}:src/a.py`)}`);
  await page.locator('.empty h1', { hasText: 'Code is reviewed in VS Code' }).waitFor();
  assert.equal(await page.locator('.empty a', { hasText: 'Open in VS Code' }).getAttribute('href'), to);
}));

test('a worktree whose code is approved counts none; once everything of it is approved and sent it says settled, in the menu, on its card and on its page', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page, tree = sideTree(P, SOLO), item = `${SOLO}:train.py`;
  await unfoldDirs(page, P, SOLO);
  const row = page.locator(`${tree} .ft-code`);
  await row.locator('.wait').waitFor();
  await h.http('POST', `/v1/projects/${P}/approve`, { item, hash: await h.hash(P, item) });
  await row.locator('.wait').waitFor({ state: 'detached' });
  assert.equal(await row.getAttribute('data-settled'), '', 'no code of it waits: its row is dimmed');
  assert.equal(await row.getAttribute('title'), `Open the code review of the worktree ${SOLO} in VS Code`);
  assert.equal(await row.locator('.ft-merged').count(), 0, 'approved, and not sent yet: not settled');
  assert.equal(await page.locator(`.view [data-group="needs_review"] .row[data-type="code"][data-worktree="${SOLO}"]`).count(), 0, 'its code row left what needs review');
  assert.equal(flat(await page.locator(`.view [data-group="approved"] .row[data-type="code"][data-worktree="${SOLO}"] .nm`).textContent()), `${SOLO} · 1 code file`);
  await h.http('POST', `/v1/projects/${P}/send`, { worktree: SOLO });      // as VS Code sends: that worktree alone
  await until(async () => (await h.worktrees(P)).find((w) => w.name === SOLO)?.settled, 'the hub calls it settled');
  await row.locator('.ft-merged').waitFor();
  assert.equal(flat(await row.locator('.ft-merged').textContent()), 'settled');
  assert.equal(await row.getAttribute('data-merged'), '');
  assert.match((await row.getAttribute('title')) ?? '', /in VS Code\. All approved and sent$/);
  assert.equal(await row.locator('.wait').count(), 0);
  assert.equal(await row.getAttribute('href'), await vscode(h, P, SOLO), 'it still opens VS Code');
  assert.equal(flat(await page.locator(`.wt-card[data-worktree="${SOLO}"] .wt-settled`).textContent()), 'settled');
  assert.equal(flat(await page.locator(`.wt-card[data-worktree="${SOLO}"] .wt-counts`).textContent()), '1 approved');
  await page.goto(`${h.url}/#/p/${P}/w/${SOLO}`);
  await page.locator(`.wt-view[data-worktree="${SOLO}"][data-settled] .wt-facts .wt-settled`).waitFor();
  assert.equal(flat(await page.locator(`.wt-view[data-worktree="${SOLO}"] [data-group="needs"] .list-head`).textContent()), 'Needs you · 0');
  // the other worktree's code still waits
  assert.equal(flat(await page.locator(`${sideTree(P, W)} .ft-wt .wait`).textContent()), '4');
}));

test('a VS Code Send hides all waiting code of a worktree until the commented file returns to review', async () => {
  const d = await Hub.start();
  try {
    const project = 'code-feedback', wt = 'calib', D = doc(wt, 'changes/calib/proposal.md');
    const branch = `.side .proj-branch[data-project="${project}"]`, tree = sideTree(project, wt);
    d.project(project);
    const agent = await d.agent(project, wt, 'cc');
    d.write(project, D, '# Calibrate the rig\n');
    await agent.review(D);
    for (const file of ['a.py', 'b.py', 'c.py', 'd.py', 'e.py']) { d.write(project, `${wt}:${file}`, `# ${file}\n`); await agent.review(file); }
    const to = await vscode(d, project, wt);

    await withPage(d, ['#/inbox'], async ({ page }) => {
      const row = page.locator(`${tree} .ft-code[data-worktree="${wt}"]`);
      const inbox = page.locator('.view[aria-label="Inbox"]');
      const code = inbox.locator(`.row[data-type="code"][data-project="${project}"][data-worktree="${wt}"]`);
      const projectNeed = page.locator(`${branch} .proj-row .need`);
      const folderWait = page.locator(`${tree} .ft-folder[data-path="changes/calib"] .wait`);
      const checkCounts = async (n: number) => {
        await until(async () => flat(await inbox.locator('.inbox-count').textContent()) === (n === 1 ? '1 thing needs you' : '2 things need you'), `the inbox counts ${n} rows`);
        assert.equal(flat(await projectNeed.textContent()), String(n));
        assert.equal(flat(await page.locator('.side .needs-link .need').textContent()), String(n));
        assert.equal(await inbox.locator(`.row[data-item="${D}"]`).count(), 1);
        await until(async () => (await page.title()) === `(${n}) Cortex`, `the title counts ${n}`);
      };
      await checkCounts(2);
      await page.locator(`${branch} .proj-fold`).click();
      await unfoldDirs(page, project, wt, 'changes');
      assert.equal(flat(await row.locator('.wait').textContent()), '5');
      assert.equal(flat(await code.locator('.nm').textContent()), 'calib · 5 code files');
      assert.equal(flat(await folderWait.textContent()), '1', 'the folder counts its document');

      const sent = await d.sendCodeComment(project, `${wt}:a.py`, 'Please handle empty inputs.');
      assert.equal(sent.items.find((it) => it.item === `${wt}:a.py`)?.state, 'commented');
      const checkBack = async () => {
        await row.and(page.locator('[data-back]')).waitFor();
        assert.equal(await row.locator('.wait').count(), 0);
        assert.equal(await row.locator('.st-sentback').count(), 1);
        assert.match((await row.getAttribute('title')) ?? '', /its code was sent back, and is with the agent/);
        assert.equal(await row.getAttribute('href'), to);
        assert.equal(flat(await folderWait.textContent()), '1');
        await checkCounts(1);
        assert.equal(await code.count(), 0);
      };
      await checkBack();

      // another file changes during the rework and is marked again: the worktree's code stays with the agent
      d.write(project, `${wt}:b.py`, '# b changed during rework\n');
      await agent.review('b.py');
      await callStore(page, 'read', 'inbox');
      await callStore(page, 'read', `items:${project}`);
      await checkBack();

      await page.goto(`${d.url}/#/p/${project}/w/${wt}`);
      const view = page.locator(`.wt-view[data-worktree="${wt}"]`);
      await view.locator('[data-group="needs"] .row').first().waitFor();
      assert.equal(flat(await view.locator('[data-group="needs"] .list-head').textContent()), 'Needs you · 1');
      assert.equal(await view.locator('[data-group="needs"] .row[data-type="code"]').count(), 0, 'its code is not among what needs master');
      assert.equal(flat(await view.locator('[data-group="commented"] .row[data-type="code"] .nm').textContent()), 'calib · 1 code file', 'the file sent back stands with what waits for the agent');
      assert.equal(await view.locator('.wt-tree .ft-code').getAttribute('data-back'), '');
      await withPage(d, ['#/projects'], async ({ page: fresh }) => {
        const projectsRow = fresh.locator(`.view[aria-label="Projects"] .row-p[data-project="${project}"]`);
        await until(async () => /· 1 waiting$/.test(flat(await projectsRow.locator('.row-main .sub').last().textContent())), 'Projects counts only the doc');
        assert.equal(await fresh.locator(`${branch} .proj-fold`).getAttribute('aria-expanded'), 'false');
      });

      await page.goto(`${d.url}/#/inbox`);
      d.write(project, `${wt}:a.py`, '# a handles empty inputs\n');
      await agent.review('a.py');
      await checkCounts(2);
      await until(async () => (await row.locator('.wait').allTextContents()).join() === '5', 'all five files wait again');
      assert.equal(await row.getAttribute('data-back'), null);
      assert.equal(flat(await code.locator('.nm').textContent()), 'calib · 5 code files');
      assert.equal(flat(await folderWait.textContent()), '1');
    });
  } finally { await d.stop(); }
});
