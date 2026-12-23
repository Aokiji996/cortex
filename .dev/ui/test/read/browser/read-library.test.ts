// Library (src/read/library.tsx) on the page's stand-in hub and the real papers service with a stand-in for Zotero:
// the papers of Zotero joined with the reads of the library project; the counts, the Collections tree, the search,
// the State and the flags; a read opened as the merged file, read only; a paper's entry; and Read: one line for the
// coordinator through the hub, the paper Asked for in this tab, Being written once its worktree is there, In review from
// its read's item; with no coordinator, or a hub that cannot reach a terminal, the page says so and nothing is asked.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { closeChrome, flat, until, withPage } from '../../harness.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack;
const skip = papersBin() ? false : NO_PAPERS;
const A = 'AAAAAAAA', B = 'BBBBBBBB', C = 'CCCCCCCC', PAGE = 'https://example.org/3dgs-page/';

before(async () => {
  if (skip) return;
  s = await ReadStack.start();
  s.read({ citekey: 'kerbl2023', key: A, title: '3D Gaussian Splatting', components: ['anisotropic Gaussians', 'tile rasterizer'], contents: '### Problem\n\nNovel views in real time.', score: 8, code: 'https://example.org/3dgs', page: PAGE });
  await s.library([{ key: 'COLL0001', name: '3DV' }, { key: 'COLL0002', name: 'Splatting', parent: 'COLL0001' }, { key: 'COLL0003', name: 'Other' }], [
    { key: A, title: '3D Gaussian Splatting for Real-Time Radiance Field Rendering', citekey: 'kerbl2023', authors: ['Bernhard Kerbl'], date: '2023', venue: 'SIGGRAPH', collections: ['COLL0002'], pdf: 'PDFAAAAA', added: '2026-03-01T00:00:00Z' },
    { key: B, title: 'Depth Anything', citekey: 'yang2024', authors: ['Lihe Yang'], date: '2024', venue: 'CVPR', collections: ['COLL0001'], pdf: 'PDFBBBBB', added: '2026-02-01T00:00:00Z' },
    { key: C, title: 'A paper with no PDF', date: '2022', collections: ['COLL0003'], added: '2026-01-01T00:00:00Z' },
  ]);
});
after(async () => { await closeChrome(); await s?.stop(); });

const rows = (page: Page) => page.locator('.read-paper-table tbody tr').evaluateAll((xs) => xs.map((x) => `${x.getAttribute('data-read-row')}:${x.getAttribute('data-state')}`));
const entry = (page: Page, key: string) => page.locator(`section[data-entry="library"][data-paper="${key}"]`);

test('the papers with their reads, the tree, the search and the filters; a read opens as the merged file', { skip }, () => withPage(s.hub, ['#/read/library'] as const, async (o) => {
  const page = o.page;
  await page.locator('.read-paper-table tbody tr').nth(2).waitFor();
  assert.deepEqual(await rows(page), [`${A}:read`, `${B}:no_note`, `${C}:no_note`], 'newest added first; a filled read is Has note');
  assert.equal(flat(await page.locator('[data-counts]').textContent()), '3 papers · 0 reading · 0 read · 2 without a note · 1 without a PDF');
  assert.deepEqual(await page.locator('.read-paper-table thead th').evaluateAll((xs) => xs.map((x) => (x.textContent ?? '').trim())), ['Name', 'Press', 'Year', 'Core components', 'AI score', 'Code', 'Note', 'Status']);
  const a = page.locator(`tr[data-read-row="${A}"]`);
  assert.equal(flat(await a.locator('[data-cell="Core components"]').textContent()), 'anisotropic Gaussians · tile rasterizer');
  assert.equal(flat(await a.locator('[data-cell="AI score"]').textContent()), '8');
  assert.equal(await a.locator('[data-cell="Code"] a[data-link="code"]').getAttribute('href'), 'https://example.org/3dgs');
  // the project page's link stands beside the code's, in the same style; a paper with neither has none
  assert.equal(await a.locator('[data-cell="Code"] a[data-link="project"]').getAttribute('href'), PAGE);
  assert.deepEqual(await a.locator('[data-cell="Code"] a').allTextContents(), ['Code', 'Page']);
  assert.equal(await page.locator(`tr[data-read-row="${B}"] [data-cell="Code"] a`).count(), 0);
  assert.equal(await a.locator('.read-paper-name').getAttribute('href'), 'zotero://open-pdf/library/items/PDFAAAAA');
  assert.deepEqual(await page.locator(`tr[data-read-row="${C}"] .read-flags .pill`).allTextContents(), ['No PDF', 'No citekey'], 'that it has no note is its state');
  assert.equal(flat(await page.locator('[data-coordinator]').first().textContent()).startsWith('No coordinator is named: notes cannot be asked from the page until one is.'), true);

  // the Collections tree: folded until unfolded; a collection holds its descendants' papers
  const tree = page.locator('.read-tree[data-tree="library"]');
  assert.equal(flat(await tree.locator('a[data-branch="COLL0001"]').textContent()), '3DV2');
  await tree.locator('a[data-branch="COLL0001"]').click();
  await until(async () => (await rows(page)).length === 2, 'the collection narrows the list');
  assert.equal(new URL(page.url()).hash, '#/read/library?c=COLL0001');
  await tree.locator('a[data-branch=""]').click();
  await until(async () => (await rows(page)).length === 3, 'all papers again');
  await page.getByRole('searchbox', { name: 'Search the papers' }).fill('depth yang');
  await until(async () => (await rows(page)).join() === `${B}:no_note`, 'the search narrows the list');
  assert.equal(flat(await page.locator('[data-counts]').textContent()), '3 papers · 0 reading · 0 read · 2 without a note · 1 without a PDF · 1 shown');
  await page.getByRole('searchbox', { name: 'Search the papers' }).fill('');
  await page.getByRole('combobox', { name: 'Note' }).selectOption('read');
  await until(async () => (await rows(page)).join() === `${A}:read`, 'the state narrows the list');
  assert.equal(new URL(page.url()).hash, '#/read/library?state=read');

  // the read opens as the merged file of the project, read only
  await a.locator('[data-cell="Note"] a[data-link="read"]').click();
  await page.locator('.review').waitFor();
  assert.equal(new URL(page.url()).hash, `#/p/library/i/${encodeURIComponent(':openspec/papers/kerbl2023.md')}`);
  await page.locator('.review .doc-body').getByText('Novel views in real time.').waitFor();
}));

test('the paper\'s page links its project page beside its code, and both fit a phone', { skip }, () => withPage(s.hub, [`#/read/library/${A}`, { width: 375, height: 760 }] as const, async (o) => {
  const page = o.page, e = entry(page, A);
  await e.locator('.read-links a[data-link="project"]').waitFor();
  assert.deepEqual(await e.locator('.read-links a').evaluateAll((xs) => xs.map((x) => `${x.getAttribute('data-link')} ${(x.textContent ?? '').trim()} ${x.getAttribute('href')}`)),
    ['paper Open PDF zotero://open-pdf/library/items/PDFAAAAA', 'code Code https://example.org/3dgs', `project Project page ${PAGE}`]);
  assert.equal(await e.locator('.read-links a[data-link="project"]').getAttribute('target'), '_blank');
  // nothing stands out of the screen's width, on the paper's page and in the list's cards
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(await wide(), 0, 'the page is no wider than the phone');
  const right = await e.locator('.read-links a[data-link="project"]').evaluate((x) => x.getBoundingClientRect().right);
  assert.ok(right <= 375, `the project page's button ends at ${right}`);
  await page.evaluate(() => { location.hash = '#/read/library'; });
  const cell = page.locator(`tr[data-read-row="${A}"] [data-cell="Code"]`);
  await cell.locator('a[data-link="project"]').waitFor();
  assert.equal(await wide(), 0, 'the list is no wider than the phone');
  const [code, project] = await cell.locator('a').evaluateAll((xs) => xs.map((x) => x.getBoundingClientRect().right));
  assert.ok(code! < project! && project! <= 375, `the two links end at ${code} and ${project}`);
  await page.evaluate((k) => { location.hash = `#/read/library/${k}`; }, B);
  await entry(page, B).locator('.read-links a[data-link="paper"]').waitFor();
  assert.equal(await entry(page, B).locator('.read-links a[data-link="project"]').count(), 0, 'a paper with no read has no project page');
}));

test('master marks a paper in the list and on its page: one mark, kept by the service, and a filter of the list', { skip }, () => withPage(s.hub, ['#/read/library'] as const, async (o) => {
  const page = o.page, box = (k: string) => page.locator(`tr[data-read-row="${k}"] [data-cell="Status"] select`);
  await box(A).waitFor();
  assert.deepEqual(await box(A).locator('option').allTextContents(), ['No read', 'Reading', 'Read']);
  assert.equal(await box(A).inputValue(), 'no read');
  await box(A).selectOption('reading');
  await page.locator('[data-counts]').getByText('3 papers · 1 reading · 0 read', { exact: false }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/read/library', 'a press on the mark does not open the paper');

  // the paper's page shows the same mark, and sets it
  await page.evaluate((k) => { location.hash = `#/read/library/${k}`; }, A);
  const button = (name: string) => entry(page, A).locator('.status-buttons').getByRole('button', { name, exact: true });
  await until(async () => await button('Reading').getAttribute('aria-pressed') === 'true', 'the mark of the list');
  await button('Read').click();
  await until(async () => await button('Read').getAttribute('aria-pressed') === 'true', 'the new mark');
  await until(async () => (await (await fetch(`${s.papers}/v1/papers/items/${A}`)).json()).status === 'finished', 'the service keeps it');

  await page.evaluate(() => { location.hash = '#/read/library'; });
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('finished');
  await until(async () => (await rows(page)).join() === `${A}:read`, 'the papers master has read');
  assert.equal(new URL(page.url()).hash, '#/read/library?status=finished');

  // a mark the service refuses is taken back, and the page says so
  await page.evaluate((k) => { location.hash = `#/read/library/${k}`; }, A);
  await page.route('**/v1/papers/items/*/status', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'the marks cannot be read' } }) }));
  o.expect.push(/\/status$/);
  await button('No read').click();
  await page.getByText('is not marked: the marks cannot be read', { exact: false }).first().waitFor();
  await until(async () => await button('Read').getAttribute('aria-pressed') === 'true', 'the mark stands as it was');
}));

/** A paper's note in the vault, as the plugin makes it from the template, cut to what matters here. */
const vaultNote = (key: string, status: string, rate: string, interest: string, more = ''): string => `---\nzotero_item_key: "${key}"\n---\n# A paper\n
%% begin paper_state %%\n\n%%\n> status:: ${status}\n> rate:: ${rate}\n> interesting_rate:: ${interest}\n> ai_score:: 8.6\n> code_url:: None\n%%\n\n%% end paper_state %%\n${more}`;

test('what master says of a paper is its note in the vault: read there, one line written by a press, and never over a newer word', { skip }, () => withPage(s.hub, ['#/read/library'] as const, async (o) => {
  const page = o.page, name = '[CVPR - 2024]Depth Anything.md', file = join(s.upkeep, name), text = () => readFileSync(file, 'utf8');
  const box = (k: string) => page.locator(`tr[data-read-row="${k}"] [data-cell="Status"]`);
  await box(B).locator('select').waitFor();
  assert.equal(await box(B).locator('select').inputValue(), 'no read');
  // the note comes into the vault, and the open page shows what it says
  writeFileSync(file, vaultNote(B, 'reading', '0', '7'));
  await until(async () => await box(B).locator('select').inputValue() === 'reading', 'the status of the note');
  assert.equal(flat(await box(B).locator('small').textContent()), 'Interest 7');
  assert.equal(await box(B).locator('.status-box').getAttribute('title'), `Kept in its note in the vault: ${name}`);

  // a press writes its one line, and nothing beside the note is left in the vault
  await box(B).locator('select').selectOption('finished');
  await until(() => text() === vaultNote(B, 'finished', '0', '7'), 'the status line of the note');
  await page.evaluate((k) => { location.hash = `#/read/library/${k}`; }, B);
  const e = entry(page, B), pressed = (n: string) => e.locator('.status-buttons').getByRole('button', { name: n, exact: true }).getAttribute('aria-pressed');
  await until(async () => await pressed('Read') === 'true', 'the same status on its page');
  assert.equal(await e.getByRole('combobox', { name: 'Interest', exact: true }).inputValue(), '7');
  await e.getByRole('combobox', { name: 'Rate', exact: true }).selectOption('9');
  await until(() => text() === vaultNote(B, 'finished', '9', '7'), 'the rate line of the note');
  assert.deepEqual(readdirSync(s.upkeep).filter((f) => f !== 'anchors' && f !== 'library'), [name]);

  // master sets it in Obsidian: the page follows
  writeFileSync(file, vaultNote(B, 'no read', '9', '7'));
  await until(async () => await pressed('No read') === 'true', 'what Obsidian wrote');

  // the note says something else by the time the press arrives: nothing is written over it, and the page says so
  const newer = vaultNote(B, 'finished', '9', '7', '\nA line master just wrote.\n');
  await page.route('**/v1/papers/items/*/status', async (r) => { writeFileSync(file, newer); await r.continue(); }, { times: 1 });
  o.expect.push(/\/status$/);
  await e.locator('.status-buttons').getByRole('button', { name: 'Reading', exact: true }).click();
  await page.getByText('is not marked: its status is finished now, not the no read the page showed', { exact: false }).first().waitFor();
  await until(async () => await pressed('Read') === 'true', 'the newer word');
  assert.equal(text(), newer);

  // a note that is not as the template makes it is said, and stands
  const odd = newer.replace('> rate:: 9\n', '');
  writeFileSync(file, odd);
  await e.locator('.read-status').getByText(`Status, Rate and Interest cannot be set here: its note in the vault, ${name}, has no rate line in its region paper_state.`, { exact: true }).waitFor();
  await e.locator('.status-buttons').getByRole('button', { name: 'Reading', exact: true }).click();
  await page.getByText('is not marked: the note', { exact: false }).first().waitFor();
  assert.equal(text(), odd);
}));

test('a paper with no note keeps its mark in the service, and the mark moves into the note once it is there', { skip }, () => withPage(s.hub, [`#/read/library/${C}`] as const, async (o) => {
  const page = o.page, e = entry(page, C), file = join(s.upkeep, 'No PDF.md');
  const button = (n: string) => e.locator('.status-buttons').getByRole('button', { name: n, exact: true });
  await button('Reading').click();
  await e.getByRole('combobox', { name: 'Rate', exact: true }).selectOption('8');
  await until(async () => { const p = await s.call('GET', `/v1/papers/items/${C}`); return p.status === 'reading' && p.rate === 8 && p.vault_note === null; }, 'the service keeps both');
  assert.match(await e.locator('.status-buttons').getAttribute('title') ?? '', /^It has no note in the vault yet/);
  writeFileSync(file, vaultNote(C, 'no read', '0', '0'));
  const before = new Date(Date.now() - 60_000);
  utimesSync(file, before, before);   // made a minute ago: the plugin is done with it
  await until(() => readFileSync(file, 'utf8') === vaultNote(C, 'reading', '8', '0'), 'the mark in the note');
  await until(async () => (await e.locator('.status-buttons').getAttribute('title')) === 'Kept in its note in the vault: No PDF.md', 'the page knows the note');
  assert.equal(await button('Reading').getAttribute('aria-pressed'), 'true');
}));

test('Ask for a note sends the coordinator one line; the paper is Asked for, Being written with its worktree, In review with its item', { skip }, () => withPage(s.hub, [`#/read/library/${B}`] as const, async (o) => {
  const page = o.page, e = entry(page, B), button = e.locator('button[data-read]');
  await e.locator('h1').getByText('Depth Anything', { exact: true }).waitFor();
  assert.equal(flat(await e.locator('[data-paper-state]').textContent()), 'No note');
  await e.locator('[data-coordinator="none"]').waitFor();
  assert.equal(await button.isDisabled(), true, 'no coordinator is named: nothing can be asked');
  assert.equal(flat(await button.textContent()), 'Ask for a note');

  s.coordinator('term-7');
  await until(async () => await button.isEnabled(), 'a coordinator is named: a note can be asked for');
  assert.equal(await e.locator('[data-coordinator]').count(), 0, 'who the coordinator is, is not the paper\'s matter');
  // a hub that cannot reach a terminal: the page says so, and the paper is not asked for
  s.hub.fake.orca = false;
  o.expect.push(/coordinator\/line$/);
  await button.click();
  await e.locator('.read-problem').getByText('Not sent: the hub has no command to reach a terminal (--orca): the line is not sent', { exact: true }).waitFor();
  assert.equal(flat(await e.locator('[data-paper-state]').textContent()), 'No note');
  assert.deepEqual(s.lines, []);

  s.hub.fake.orca = true;
  await button.click();
  await e.locator('[data-paper-state="asked"]').waitFor();
  assert.deepEqual(s.lines, ['Read page · read yang2024 (Zotero key BBBBBBBB): Depth Anything']);
  assert.deepEqual(s.hub.fake.lines.map((l) => l.terminal), ['term-7']);
  assert.equal(flat(await button.textContent()), 'Ask again');
  assert.equal(await e.locator('.read-problem').count(), 0);

  // the coordinator starts the reader in a worktree of the paper: Being written; its read in review: In review
  s.hub.fake.worktree('library', 'read-yang2024');
  s.hub.fake.emit('worktrees.changed', { project: 'library' });
  await e.locator('[data-paper-state="reading"]').waitFor();
  assert.equal(await button.count(), 0, 'one open read per paper');
  assert.equal(await e.locator('a[data-link="worktree"]').getAttribute('href'), '#/p/library/w/read-yang2024');
  s.hub.write('library', 'read-yang2024:openspec/papers/yang2024.md', '# Depth Anything\n');
  await e.locator('[data-paper-state="review"]').waitFor();
  assert.equal(await e.locator('a[data-link="review"]').getAttribute('href'), `#/p/library/i/${encodeURIComponent('read-yang2024:openspec/papers/yang2024.md')}`);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('cortex-ui-read-asked')), '{}', 'what was asked shows by itself: the tab forgets it');

  // a paper with a note is asked a new one; what a paper lacks for a note is said, the PDF first
  await page.evaluate((k) => { location.hash = `#/read/library/${k}`; }, A);
  await entry(page, A).locator('button[data-read]').getByText('Ask for a new note', { exact: true }).click();
  await until(() => s.lines.length === 2, 'the second line was carried');
  assert.equal(s.lines[1], 'Read page · read again kerbl2023 (Zotero key AAAAAAAA): 3D Gaussian Splatting for Real-Time Radiance Field Rendering');
  assert.equal(await entry(page, A).locator('a[data-link="read"]').getAttribute('href'), `#/p/library/i/${encodeURIComponent(':openspec/papers/kerbl2023.md')}`);
  await page.evaluate((k) => { location.hash = `#/read/library/${k}`; }, C);
  await entry(page, C).locator('.read-status').getByText('No PDF in Zotero: attach one to have a note written.', { exact: true }).waitFor();
  assert.equal(await entry(page, C).locator('button[data-read]').isDisabled(), true);
  s.coordinator('');
}));
