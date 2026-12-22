// The read views' frame (src/read/entries.tsx) on the page's stand-in hub: the side menu's five entries under "Read",
// each view loaded on first use at its address `#/read/<entry>`; `#/read` is the Library; the page's list of keys
// names the keys of the read view that is open; a hub with no papers service says so in the views that need it and is
// asked nothing more; a hub that lists no project `library` says that. With the real papers service: one that is named
// and does not answer is said in the views that need it, and they come back with it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, flat, Hub, until, withPage } from '../../harness.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let bare: Hub;
before(async () => { bare = await Hub.start(); });
after(async () => { await closeChrome(); await bare.stop(); });

const ENTRIES = ['library', 'math', 'candidates', 'console', 'learn'];

test('the side menu holds the five entries; a hub with no papers service and no library project says so', () => withPage(bare, [] as const, async (o) => {
  const page = o.page;
  assert.deepEqual(await page.locator('.side [data-side="read"] ~ .side-entry[data-entry]').evaluateAll((xs) => xs.map((x) => x.getAttribute('data-entry'))), [...ENTRIES]);
  assert.equal(flat(await page.locator('.side [data-side="read"]').textContent()), 'Read');
  o.expect.push(/\/v1\/papers/);
  await page.locator('.side .side-entry[data-entry="library"]').click();
  await page.locator('section[data-entry="library"] .read-problem').getByText('the papers service is off', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/read/library');
  assert.equal(await page.locator('.side .side-entry[data-entry="library"]').getAttribute('aria-current'), 'true');
  for (const [entry, words] of [['math', 'The hub lists no project `library`: its math chapters are not shown.'], ['learn', 'The hub lists no project `library`: its lessons are not shown.']] as const) {
    await page.locator(`.side .side-entry[data-entry="${entry}"]`).click();
    await page.locator(`section[data-entry="${entry}"] .read-status`).getByText(words, { exact: true }).waitFor();
  }
  for (const entry of ['console', 'candidates']) {
    await page.locator(`.side .side-entry[data-entry="${entry}"]`).click();
    await page.locator(`section[data-entry="${entry}"] .read-problem`).getByText('the papers service is off', { exact: true }).waitFor();
  }
  assert.equal(await page.evaluate(() => localStorage.getItem('cortex-ui-papers')), null, 'the papers service was not heard');
}));

test('`#/read` is the Library, an unknown entry the inbox; the list of keys names the open view\'s keys', { skip: papersBin() ? false : NO_PAPERS }, async () => {
  const s = await ReadStack.start();
  try {
    await withPage(s.hub, ['#/read'] as const, async (o) => {
      const page = o.page;
      await page.locator('section[data-entry="library"] .read-layout').waitFor();
      await page.keyboard.press('?');
      await page.locator('.keys .keys-section[data-section="Library, Math and Learn"]').waitFor();
      assert.equal(await page.locator('.keys .keys-section').count(), 1);
      await page.keyboard.press('Escape');
      await page.evaluate(() => { location.hash = '#/read/console'; });
      await page.locator('section[data-entry="console"] .work-cards').waitFor();
      await page.keyboard.press('?');
      await page.locator('.keys .keys-section[data-section="Candidates and Console"]').waitFor();
      await page.keyboard.press('Escape');
      await until(() => page.evaluate(() => localStorage.getItem('cortex-ui-papers') === '1'), 'the papers service was heard');
      await page.evaluate(() => { location.hash = '#/read/nothing'; });
      await page.locator('section[aria-label="Inbox"]').waitFor();
      await page.keyboard.press('?');
      await page.locator('.keys').waitFor();
      assert.equal(await page.locator('.keys .keys-section').count(), 0, 'no read section outside the read views');
    });
  } finally { await s.stop(); }
});

test('a papers service that is named and does not answer: its views say so, Math and Learn stand, and the views come back with it', { skip: papersBin() ? false : NO_PAPERS }, async () => {
  const s = await ReadStack.start();
  try {
    await s.haltService();
    // opened at the inbox, which asks the papers service nothing: the 502s are expected before the first read view asks
    await withPage(s.hub, ['#/inbox'] as const, async (o) => {
      const page = o.page;
      o.expect.push(/\/v1\/papers/);
      for (const entry of ['console', 'library', 'candidates']) {
        await page.evaluate((e) => { location.hash = `#/read/${e}`; }, entry);
        await page.locator(`section.view[data-entry="${entry}"]`).getByText('the papers service does not answer').waitFor();
      }
      await page.evaluate(() => { location.hash = '#/read/math'; });
      await page.locator('section.view[data-entry="math"]').getByText('The library project has no math chapter yet: openspec/math.').waitFor();
      await page.evaluate(() => { location.hash = '#/read/learn'; });
      await page.locator('section.view[data-entry="learn"]').getByText('The library project has no lesson yet: openspec/learn.', { exact: false }).waitFor();
      await page.evaluate(() => { location.hash = '#/inbox'; });
      await page.locator('.empty-box').getByText('Nothing waits for you').waitFor();
      await s.service();
      await page.evaluate(() => { location.hash = '#/read/console'; });
      await page.locator('.work-card').nth(6).waitFor();
    });
  } finally { await s.stop(); }
});
