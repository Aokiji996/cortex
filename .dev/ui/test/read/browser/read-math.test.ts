// Math (src/read/math.tsx) on the page's stand-in hub: the math chapters of the library project's merged docs
// (`openspec/math/<category>/<Chapter>.md`) as a tree of categories and a table; a chapter opens as the merged file;
// the search and the folder stay in the address; a topic with no chapter is asked of the coordinator with one line; a
// chapter merged meanwhile shows without a reload. No papers service is needed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, flat, Hub, until, withPage } from '../../harness.ts';

let h: Hub;
before(async () => {
  h = await Hub.start();
  h.project('library');
  h.write('library', ':openspec/math/rendering/3D Gaussian Splatting.md', '# 3D Gaussian Splatting\n\nA scene as a sum of Gaussians.\n');
  h.write('library', ':openspec/math/rendering/Surface Splatting.md', '# Surface Splatting\n');
  h.write('library', ':openspec/math/analysis/Fourier Series.md', '# Fourier Series\n');
  h.write('library', ':openspec/papers/kerbl2023.md', '# no chapter\n');
});
after(async () => { await closeChrome(); await h.stop(); });

const names = (page: Page) => page.locator('.read-math-table tbody [data-cell="Name"]').allTextContents();

test('the chapters by category; a chapter opens as the merged file; the folder and the search stay in the address', () => withPage(h, ['#/read/math'] as const, async (o) => {
  const page = o.page;
  await page.locator('.read-math-table tbody tr').nth(2).waitFor();
  assert.deepEqual(await names(page), ['Fourier Series', '3D Gaussian Splatting', 'Surface Splatting']);
  assert.deepEqual(await page.locator('.read-math-table tbody [data-cell="Folder"]').allTextContents(), ['analysis', 'rendering', 'rendering']);
  assert.equal(flat(await page.locator('.read-counts').textContent()), '3 of 3 chapters');
  const tree = page.locator('.read-tree[data-tree="math"]');
  assert.deepEqual(await tree.locator('a.tree-item').evaluateAll((xs) => xs.map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim())), ['All chapters3', 'analysis1', 'rendering2']);
  await tree.locator('a[data-branch="math/rendering"]').click();
  await until(async () => (await names(page)).length === 2, 'the folder narrows the list');
  assert.equal(new URL(page.url()).hash, '#/read/math?dir=math%2Frendering');
  assert.equal(flat(await page.locator('.read-counts').textContent()), '2 of 3 chapters in rendering');
  await page.getByRole('searchbox', { name: 'Search the chapters' }).fill('surface');
  await until(async () => (await names(page)).join() === 'Surface Splatting', 'the search narrows the list');
  await page.getByRole('searchbox', { name: 'Search the chapters' }).fill('gaussian');
  await page.locator('.read-math-table a[data-read-open]').getByText('3D Gaussian Splatting', { exact: true }).click();
  await page.locator('.review .doc-body').getByText('A scene as a sum of Gaussians.').waitFor();
  assert.equal(new URL(page.url()).hash, `#/p/library/i/${encodeURIComponent(':openspec/math/rendering/3D Gaussian Splatting.md')}`);
}));

test('a topic with no chapter is asked of the coordinator; its chapter shows once it is merged', () => withPage(h, ['#/read/math?topic=Radiance%20Fields'] as const, async (o) => {
  const page = o.page, topic = page.locator('.read-topic[data-topic="Radiance Fields"]'), button = topic.locator('button[data-ask-chapter]');
  await topic.locator('.read-status').getByText('Radiance Fields has no chapter yet.', { exact: true }).waitFor();
  await topic.locator('[data-coordinator="none"]').waitFor();
  assert.equal(await button.isDisabled(), true);
  h.fake.coordinator('library', 'term-3');
  await topic.locator('[data-coordinator="named"]').waitFor();
  await button.click();
  await topic.locator('.read-status').getByText('Radiance Fields has no chapter yet. The coordinator was asked for it from this tab.', { exact: true }).waitFor();
  assert.deepEqual(h.fake.lines.map((l) => l.line), ['Read page · math chapter Radiance Fields']);
  h.fake.worktree('library', 'math-radiance-fields');
  h.fake.emit('worktrees.changed', { project: 'library' });
  await topic.locator('a[data-link="worktree"]').waitFor();
  assert.equal(await topic.locator('a[data-link="worktree"]').getAttribute('href'), '#/p/library/w/math-radiance-fields');
  assert.equal(await button.count(), 0);
  // the chapter is merged: the list shows it without a reload
  h.write('library', ':openspec/math/rendering/Radiance Fields.md', '# Radiance Fields\n');
  h.fake.emit('items.changed', { project: 'library' });
  await page.locator('.read-math-table a[data-read-open]').getByText('Radiance Fields', { exact: true }).waitFor();
  h.fake.coordinator('library', '');
}));
