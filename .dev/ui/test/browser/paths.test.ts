// A folder of the machine as the page draws it: the home part reads `~` on the Projects page, in a
// project's head, on a worktree's card and page, in the vault's head, and in a line of a docs tree
// that says the folder is not there or why it cannot be read; the whole path stays in the title, and
// in the address that opens VS Code. The stand-in hub's folders lie under /scratch, so the page
// reads the projects, the worktrees and the trees through routes that name the same folders under
// /home; the vault's folder is the stand-in's own to set.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, unfoldDirs, withPage } from '../harness.ts';

let h: Hub;
const HOME = '/home/master';
const REPO = `${HOME}/ws/01-projects/demo`, DOCS = `${REPO}/openspec`, WT = `${HOME}/orca/demo/add-head`, BARE = `${HOME}/orca/demo/bare`;

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', doc('add-head', 'changes/add-head/proposal.md'), '# Add a head\n');
  h.write('demo', 'bare:src/train.py', 'print(1)\n');      // a worktree with no openspec folder
  h.fake.emptyDocs.add('demo\u001fbare');
  h.fake.vaultDir = `${HOME}/ws/00-brain`;
  h.fake.note('daily/today.md', '# Today\n');
});
after(async () => { await closeChrome(); await h.stop(); });

/** The hub's answers with every folder under /scratch named under /home instead. */
const underHome = (v: unknown): unknown =>
  (typeof v === 'string' ? v.replace(/^\/scratch\//, `${HOME}/`)
    : Array.isArray(v) ? v.map(underHome)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, underHome(x)]))
    : v);

/** The hub's projects, demo's worktrees and its trees, with their folders under /home; with `refused`, the tree of
 *  demo's merged docs is refused with words that name a folder. */
async function homeFolders(page: Page, refused = false): Promise<void> {
  await page.route(/\/v1\/projects(\/demo\/(worktrees(\/[^/?]+)?|tree(\?.*)?))?$/, async (r) => {
    if (r.request().method() !== 'GET') { await r.continue(); return; }
    if (refused && r.request().url().endsWith('/demo/tree')) {
      await r.fulfill({ status: 500, json: { error: { code: 'internal', message: `open ${DOCS}/specs: permission denied` } } });
      return;
    }
    const res = await r.fetch();
    await r.fulfill({ response: res, json: underHome(await res.json()) });
  });
}
/** Opens `at` in a new load of the page, so that the routes above answer its first reads. */
async function load(page: Page, at: string): Promise<void> {
  await page.goto(`${h.url}/${at}`);
  await page.reload();
  await page.locator('.app[data-conn="live"]').waitFor();
}
const drawn = async (page: Page): Promise<string> => flat(await page.locator('.view').first().textContent());

test('the Projects page and a project\'s head say ~/ for the home folder, with the whole path in the title', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  await homeFolders(page);
  await load(page, '#/projects');
  const repo = page.locator('.row-p[data-project="demo"] .path');
  await repo.waitFor();
  assert.equal(flat(await repo.textContent()), 'repo ~/ws/01-projects/demo');
  assert.equal(await repo.getAttribute('title'), REPO);
  assert.ok(!(await drawn(page)).includes(HOME), 'no /home/… is drawn');
  await load(page, '#/p/demo');
  const lines = page.locator('.view .pv-side .pv-paths .path');
  await lines.first().waitFor();
  assert.deepEqual((await lines.allTextContents()).map(flat), ['repo ~/ws/01-projects/demo', 'docs ~/ws/01-projects/demo/openspec'], 'each on its own line');
  assert.deepEqual(await lines.evaluateAll((els) => els.map((x) => x.getAttribute('title'))), [REPO, DOCS]);
  // a worktree's card: the button that opens VS Code says the short folder, and opens the whole one
  const code = page.locator('.wt-card[data-worktree="add-head"] .wt-vscode');
  await code.waitFor();
  assert.equal(await code.getAttribute('title'), 'Open VS Code on ~/orca/demo/add-head: the review of its code');
  assert.equal(await code.getAttribute('href'), `vscode://file${WT}`);
  assert.ok(!(await drawn(page)).includes(HOME), 'no /home/… is drawn');
}));

test('a worktree\'s page says ~/ for its folder, and for an openspec folder that is not there', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  await homeFolders(page);
  await load(page, '#/p/demo/w/add-head');
  const folder = page.locator('.wt-view[data-worktree="add-head"] .wt-places .path');
  await folder.waitFor();
  assert.equal(flat(await folder.textContent()), 'folder ~/orca/demo/add-head');
  assert.equal(await folder.getAttribute('title'), WT);
  assert.equal(await page.locator('.wt-view .wt-head .wt-vscode').getAttribute('href'), `vscode://file${WT}`);
  await load(page, '#/p/demo/w/bare');
  const none = page.locator('.wt-view[data-worktree="bare"] .wt-tree .side-empty');
  await none.waitFor();
  assert.equal(flat(await none.textContent()), 'The folder is not there: ~/orca/demo/bare/openspec');
  assert.equal(await page.locator('.wt-view[data-worktree="bare"] .wt-places .path').getAttribute('title'), BARE);
  assert.ok(!(await drawn(page)).includes(HOME), 'no /home/… is drawn');
}));

test('a docs tree that cannot be read says why with ~/ for the home folder', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  o.expect.push(/\/v1\/projects\/demo\/tree$/);          // the refused tree is the case under test
  await homeFolders(page, true);
  await load(page, '#/inbox');
  const fold = page.locator('.side .proj-item[data-project="demo"] .proj-fold');
  await fold.waitFor();
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
  await unfoldDirs(page, 'demo', '');
  const failed = page.locator('.side .docs-branch .side-failed');
  await failed.waitFor();
  assert.equal(flat(await failed.textContent()), 'The merged docs could not be read: open ~/ws/01-projects/demo/openspec/specs: permission denied');
}));

test('the vault\'s head says ~/ for the vault\'s folder, with the whole path in the title', () => withPage(h, ['#/vault'] as const, async (o) => {
  const at = o.page.locator('.vault-view .titlerow .crumb .path');
  await at.waitFor();
  assert.equal(flat(await at.textContent()), '~/ws/00-brain');
  assert.equal(await at.getAttribute('title'), `${HOME}/ws/00-brain`);
}));
