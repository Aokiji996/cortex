// The vault (contract, "Vault"; `GET /v1/vault/tree`, `GET /v1/vault/doc`, `POST /v1/vault/tick`): the
// tree of the vault's folders and notes, every folder folded until master unfolds it (kept in this browser), coming
// back from a note the folders on its way unfolded, and nothing hidden listed; a note
// opened read only, with no comment and no decision; a press on a task-list line's box ticks or
// unticks that line through the hub; a tick of a line that changed meanwhile is refused, said, and
// the note read again; the tree and an open note follow `vault.changed` without a reload; and the
// Folder box names the folder shown, kept in this browser over a reload.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, flat, Hub, until, withPage } from '../harness.ts';

let h: Hub;
const TODAY = 'daily/today.md';
const TASKS = '# Today\n\n- [ ] Read the paper\n- [x] Write the plan\n\nSee [the notes](../notes/depth.md).\n';
const fileOf = (path: string): string => h.fake.vault.get(path)!.bytes.toString('utf8');
const at = (path: string): string => `#/vault/${encodeURIComponent(path)}`;
const rows = (page: Page) => page.locator('.vault-view .vault-tree .ft-row').evaluateAll((els) => els.map((x) => `${x.getAttribute('data-path')}${x.classList.contains('ft-folder') ? '/' : ''}`));
/** Unfolds a folder of the vault's tree, when it is folded. */
const unfold = async (page: Page, folder: string) => {
  const row = page.locator(`.vault-tree .ft-folder[data-path="${folder}"]`);
  if (await row.getAttribute('aria-expanded') === 'false') await row.click();
  await until(async () => await row.getAttribute('aria-expanded') === 'true', `${folder} unfolded`);
};
const expanded = (page: Page) => page.locator('.vault-tree .ft-folder').evaluateAll((els) => els.map((x) => `${x.getAttribute('data-path')}:${x.getAttribute('aria-expanded')}`));
const note = (page: Page, path: string) => page.locator(`.vault-file[data-vault="${path}"][data-ready]`);
/** The boxes of the note shown, in the doc's order: whether each is ticked. */
const boxes = (page: Page) => page.locator('.vault-doc .cbx').evaluateAll((els) => els.map((x) => x.hasAttribute('data-on')));

before(async () => {
  h = await Hub.start();
  h.fake.note('top.md', '# The top\n');
  h.fake.note(TODAY, TASKS);
  h.fake.note('daily/2026/old.md', '# An old day\n');
  h.fake.note('notes/depth.md', '# Depth\n\nWhat is known of depth.\n');
  h.fake.note('notes/list.txt', 'one\ntwo\n');
  h.fake.note('.obsidian/app.md', '# Hidden\n');
});
after(async () => { await closeChrome(); await h.stop(); });

test('the tree of the vault: its notes and folders, every folder folded at first and unfolded at a press; nothing hidden', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  await page.locator('.side .side-entry[data-entry="vault"]').click();
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.equal(new URL(page.url()).hash, '#/vault');
  assert.equal(await page.locator('.side .side-entry[data-entry="vault"]').getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('.vault-view .titlerow .crumb .path').getAttribute('title'), h.fake.vaultDir, 'the head names the vault\'s folder');
  assert.deepEqual(await rows(page), ['top.md', 'daily/', 'notes/'], 'the top folders and files only');
  assert.deepEqual(await expanded(page), ['daily:false', 'notes:false']);
  await unfold(page, 'daily');
  await unfold(page, 'notes');
  assert.deepEqual(await rows(page), ['top.md', 'daily/', TODAY, 'daily/2026/', 'notes/', 'notes/depth.md', 'notes/list.txt']);
  const deeper = page.locator('.vault-tree .ft-folder[data-path="daily/2026"]');
  assert.equal(await deeper.getAttribute('aria-expanded'), 'false');
  await deeper.click();
  await page.locator('.vault-tree .ft-file[data-path="daily/2026/old.md"]').waitFor();
  await page.locator('.vault-tree .ft-folder[data-path="notes"]').click();
  assert.deepEqual(await rows(page), ['top.md', 'daily/', TODAY, 'daily/2026/', 'daily/2026/old.md', 'notes/'], 'a press folds a folder');
  assert.equal(await page.locator(`.vault-tree .ft-file[data-path="${TODAY}"]`).getAttribute('href'), at(TODAY));
  assert.equal(await page.locator('.topbar .send').getAttribute('data-count'), '0', 'nothing of the vault waits to be sent');
}));

test('a note is opened read only: the doc drawn, its task boxes as the file holds them, no comment and no decision', () => withPage(h, ['#/vault'] as const, async (o) => {
  const page = o.page;
  await page.locator('.vault-view .vault-tree').waitFor();
  await unfold(page, 'daily');
  await page.locator(`.vault-tree .ft-file[data-path="${TODAY}"]`).click();
  const view = note(page, TODAY);
  await view.waitFor();
  assert.equal(new URL(page.url()).hash, at(TODAY));
  assert.equal(await view.getAttribute('data-kind'), 'markdown');
  assert.equal(flat(await view.locator('.titlerow .crumb-item').textContent()), TODAY);
  assert.equal(flat(await view.locator('.titlerow .pill.state').textContent()), 'Read only');
  assert.equal(flat(await view.locator('.vault-doc h1').textContent()), 'Today');
  assert.deepEqual(await view.locator('.vault-doc li').evaluateAll((els) => els.map((x) => (x.textContent ?? '').trim())), ['Read the paper', 'Write the plan']);
  assert.deepEqual(await boxes(page), [false, true]);
  assert.equal(await view.locator('.margin, .margin-btn, textarea, .rv-decide').count(), 0, 'no margin of comments, nothing to write');
  assert.deepEqual((await view.locator('button').allTextContents()).filter((t) => /approve|reject|comment|send/i.test(t)), [], 'no decision to give');
  assert.equal(fileOf(TODAY), TASKS, 'reading changed nothing');
  assert.equal((await h.inbox()).length, 0, 'nothing in the vault is an item');
  // a link to another note of the vault opens that note; Vault leads back to the tree
  const link = view.locator('.vault-doc a', { hasText: 'the notes' });
  assert.equal(await link.getAttribute('href'), at('notes/depth.md'));
  await link.click();
  await note(page, 'notes/depth.md').waitFor();
  assert.equal(flat(await page.locator('.vault-doc h1').textContent()), 'Depth');
  await page.locator('.vault-file .titlerow a', { hasText: 'Vault' }).click();
  await page.locator('.vault-view .vault-tree').waitFor();
  // back from a note, the way to it stands unfolded
  // any other text is drawn as it is
  await page.locator('.vault-tree .ft-file[data-path="notes/list.txt"]').click();
  const text = note(page, 'notes/list.txt');
  await text.waitFor();
  await until(async () => (await text.locator('.src-doc pre.plain').textContent()) === 'one\ntwo\n', 'the file\'s own lines, not drawn as a doc');
  assert.equal(await text.locator('.vault-doc, .cbx').count(), 0);
}));

test('a note that is not in the vault says so in the hub\'s words', () => withPage(h, ['#/vault'] as const, async (o) => {
  o.expect.push(/\/v1\/vault\/doc\?path=daily%2Fnone\.md$/);
  await o.page.goto(`${h.url}/${at('daily/none.md')}`);
  const empty = o.page.locator('.vault-file[data-vault="daily/none.md"] .empty-box');
  await empty.waitFor();
  assert.equal(flat(await empty.locator('h1').textContent()), 'It cannot be shown');
  assert.equal(flat(await empty.locator('p').textContent()), 'no file "daily/none.md" in the vault');
}));

test('a press on a task\'s box ticks it through the hub, and a press on a ticked one unticks it: the file changes, the note is read again', () => withPage(h, [at(TODAY)] as const, async (o) => {
  const page = o.page;
  await note(page, TODAY).waitFor();
  const ticks: unknown[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/v1/vault/tick')) ticks.push(r.postDataJSON()); });
  await page.locator('.vault-doc .cbx').nth(0).click();
  await until(async () => JSON.stringify(await boxes(page)) === '[true,true]', 'the first box is ticked on the page');
  assert.equal(fileOf(TODAY), TASKS.replace('- [ ] Read the paper', '- [x] Read the paper'), 'the hub ticked that line of the file, and no other');
  assert.deepEqual(ticks, [{ path: TODAY, line: 3, was: '- [ ] Read the paper', checked: true }], 'the page names the line it showed');
  await page.locator('.vault-doc .cbx').nth(1).click();
  await until(async () => JSON.stringify(await boxes(page)) === '[true,false]', 'the second box is unticked on the page');
  assert.equal(fileOf(TODAY), '# Today\n\n- [x] Read the paper\n- [ ] Write the plan\n\nSee [the notes](../notes/depth.md).\n');
  assert.deepEqual(ticks[1], { path: TODAY, line: 4, was: '- [x] Write the plan', checked: false });
  assert.equal(await page.locator('.toast').count(), 0, 'a tick that went through says nothing');
}));

test('a tick of a line that changed since it was shown is refused: the page says so and reads the note again', () => withPage(h, [at(TODAY)] as const, async (o) => {
  const page = o.page;
  await note(page, TODAY).waitFor();
  assert.deepEqual(await boxes(page), [true, false]);
  // the file changes behind the page's back: a line is added above, so line 3 is no longer the line shown. It changes as
  // the tick is on its way: the page reads a note again once the vault's tree lists it, and changed before that the note
  // would be shown as it is now, and the tick taken
  const changed = '# Today\n\n- [ ] Call the lab\n- [x] Read the paper\n- [ ] Write the plan\n';
  await page.route('**/v1/vault/tick', async (r) => {
    h.fake.vault.set(TODAY, { bytes: Buffer.from(changed, 'utf8'), at: h.fake.now() });
    await r.continue();
  }, { times: 1 });
  o.expect.push(/\/v1\/vault\/tick$/);
  await page.locator('.vault-doc .cbx').nth(0).click();
  const toast = page.locator('.toast');
  await toast.waitFor();
  assert.equal(flat(await toast.textContent()), `The line changed since it was shown: line 3 of ${TODAY} is not the line that was shown`);
  assert.equal(fileOf(TODAY), changed, 'the hub ticked nothing');
  await until(async () => JSON.stringify(await boxes(page)) === '[false,true,false]', 'the note is read again: its three lines as the file holds them');
  assert.deepEqual(await page.locator('.vault-doc li').evaluateAll((els) => els.map((x) => (x.textContent ?? '').trim())), ['Call the lab', 'Read the paper', 'Write the plan']);
  // the line now shown is ticked like any other
  await page.locator('.vault-doc .cbx').nth(0).click();
  await until(async () => JSON.stringify(await boxes(page)) === '[true,true,false]', 'the new first line is ticked');
  assert.equal(fileOf(TODAY), changed.replace('- [ ] Call the lab', '- [x] Call the lab'));
}));

test('the tree and an open note follow the vault without a reload', () => withPage(h, ['#/vault'] as const, async (o) => {
  const page = o.page;
  await page.locator('.vault-view .vault-tree').waitFor();
  await unfold(page, 'daily');
  assert.equal(await page.locator('.vault-tree .ft-file[data-path="daily/tomorrow.md"]').count(), 0);
  h.fake.note('daily/tomorrow.md', '# Tomorrow\n\n- [ ] Sleep\n');
  await page.locator('.vault-tree .ft-file[data-path="daily/tomorrow.md"]').waitFor();
  await page.locator('.vault-tree .ft-file[data-path="daily/tomorrow.md"]').click();
  await note(page, 'daily/tomorrow.md').waitFor();
  assert.deepEqual(await boxes(page), [false]);
  // the note changes on disk, as when master ticks it in another program: the page shows it as it is now
  h.fake.note('daily/tomorrow.md', '# Tomorrow\n\n- [x] Sleep\n- [ ] Wake\n');
  await until(async () => JSON.stringify(await boxes(page)) === '[true,false]', 'the open note is read again');
  assert.deepEqual(await page.locator('.vault-doc li').evaluateAll((els) => els.map((x) => (x.textContent ?? '').trim())), ['Sleep', 'Wake']);
}));

test('an open note outside the folder shown, which the tree does not list, follows the vault too', () => withPage(h, [at('notes/depth.md'), undefined, 'localStorage.setItem("hub-ui-vault", "daily")'] as const, async (o) => {
  const page = o.page;
  await note(page, 'notes/depth.md').waitFor();
  assert.equal(await page.locator('.vault-doc .cbx').count(), 0);
  h.fake.note('notes/depth.md', '# Depth\n\n- [x] Known\n');
  await until(async () => JSON.stringify(await boxes(page)) === '[true]', 'the note is read again');
  await page.locator('.vault-file .titlerow a', { hasText: 'Vault' }).click();
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.equal(await page.locator('#vaultRoot').inputValue(), 'daily');
  assert.ok(!(await rows(page)).some((p) => p.startsWith('notes/')), 'the folder shown does not hold the note');
}));

test('the Folder box names the folder shown, kept over a reload; a folder that is not there, and one the hub refuses, say so', () => withPage(h, ['#/vault'] as const, async (o) => {
  const page = o.page, box = page.locator('#vaultRoot');
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.equal(await box.inputValue(), '', 'the vault\'s top at first');
  const asked: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname === '/v1/vault/tree') asked.push(u.searchParams.get('root') ?? ''); });
  await box.fill('/daily/');
  await box.press('Enter');
  await until(async () => JSON.stringify(await rows(page)) === JSON.stringify(['daily/']), 'the folder daily alone, named from the vault\'s top');
  await unfold(page, 'daily');
  assert.deepEqual(await rows(page), ['daily/', TODAY, 'daily/tomorrow.md', 'daily/2026/']);
  assert.equal(await box.inputValue(), 'daily', 'named without the slashes around it');
  assert.equal(asked.at(-1), 'daily');
  assert.equal(await page.evaluate(() => localStorage.getItem('hub-ui-vault')), 'daily');
  await page.reload();
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.equal(await page.locator('#vaultRoot').inputValue(), 'daily', 'kept over a reload');
  assert.deepEqual(await rows(page), ['daily/', TODAY, 'daily/tomorrow.md', 'daily/2026/']);
  // the folder shown still follows the vault
  h.fake.note('daily/late.md', '# Late\n');
  await page.locator('.vault-tree .ft-file[data-path="daily/late.md"]').waitFor();
  // a folder that is not there
  await box.fill('nowhere');
  await page.locator('.vault-root button', { hasText: 'Show' }).click();
  await page.locator('.vault-view .empty-note', { hasText: 'The vault has no folder nowhere.' }).waitFor();
  // a folder the hub refuses: its words stand
  o.expect.push(/\/v1\/vault\/tree\?root=\.obsidian$/);
  await box.fill('.obsidian');
  await box.press('Enter');
  const failed = page.locator('.vault-view .side-failed');
  await failed.waitFor();
  assert.match(flat(await failed.textContent()), /^The vault could not be read: a vault folder is named from the vault's top, with no hidden or empty part/);
  // the box emptied: the vault's top again
  await box.fill('');
  await box.press('Enter');
  await page.locator('.vault-tree .ft-file[data-path="top.md"]').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('hub-ui-vault')), '');
}));

test('every folder of the vault starts folded; what master unfolds or folds is kept over a reload; back from a note, only the folders on its way are unfolded and its row is marked; a project\'s tree keeps its own folds', () => withPage(h, ['#/vault'] as const, async (o) => {
  const page = o.page;
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.deepEqual(await expanded(page), ['daily:false', 'notes:false']);
  await unfold(page, 'notes');
  await page.reload();
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.deepEqual(await expanded(page), ['daily:false', 'notes:true'], 'kept over a reload');
  await page.locator('.vault-tree .ft-folder[data-path="notes"]').click();
  await page.reload();
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.deepEqual(await expanded(page), ['daily:false', 'notes:false'], 'folded again, kept so');
  // a note's own address: back to the tree, its way unfolded, nothing else, and its row marked
  await page.goto(`${h.url}/${at('daily/2026/old.md')}`);
  await note(page, 'daily/2026/old.md').waitFor();
  await page.locator('.vault-file .titlerow a', { hasText: 'Vault' }).click();
  await page.locator('.vault-view .vault-tree').waitFor();
  assert.deepEqual(await expanded(page), ['daily:true', 'daily/2026:true', 'notes:false']);
  assert.deepEqual(await page.locator('.vault-tree .ft-file[aria-current="true"]').evaluateAll((els) => els.map((x) => x.getAttribute('data-path'))), ['daily/2026/old.md']);
  // the way is the place's, not kept: folded at a press, and a reload shows only what master unfolded
  await page.locator('.vault-tree .ft-folder[data-path="daily"]').click();
  assert.deepEqual(await expanded(page), ['daily:false', 'notes:false']);
  const kept = await page.evaluate(() => Object.keys((JSON.parse(localStorage.getItem('hub-ui') ?? '{}') as { dirs?: Record<string, true> }).dirs ?? {}));
  assert.deepEqual(kept.filter((k) => k.includes('vault')), [], 'nothing of the vault is kept unfolded now');
}));
