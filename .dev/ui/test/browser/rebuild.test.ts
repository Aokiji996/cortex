// A tab left open while the page is built anew: the parts it loads on first use (pdf.js here) are gone from the folder
// the hub serves. The PDF says it could not load its viewer, and the shell says the page was updated, with Reload,
// which brings the new build and the PDF. Simulated on a copy of the built page (olderBuild, buildAnew).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeChrome, DIST, doc, flat, Hub, withPage } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub, ui = '', oldApp = '', app = '';
const PAPER = doc('paper', 'changes/paper/paper.pdf');

before(async () => {
  ui = mkdtempSync(join(process.env.HUB_TEST_TMP ?? tmpdir(), 'hub-ui-test-dist-'));
  cpSync(DIST, ui, { recursive: true });
  olderBuild();
  h = await Hub.start({ ui });
  h.project('demo');
  h.write('demo', PAPER, pdfOf([['Page one words'], ['Page two words']]));
  await (await h.agent('demo', 'paper')).review(PAPER);
});
after(async () => { if (ui) rmSync(ui, { recursive: true, force: true }); await closeChrome(); await h?.stop(); });

/** The tab first runs an older build: the same script under another name, asking for its parts under other names.
 *  A new build then leaves what the built page is: index.html names the real script, and the older build's parts are gone. */
function olderBuild(): void {
  const index = readFileSync(join(ui, 'index.html'), 'utf8');
  app = /src="(app-[^"]+\.js)"/.exec(index)![1]!;
  oldApp = app.replace(/^app-/, 'app-OLD');
  writeFileSync(join(ui, oldApp), readFileSync(join(ui, app), 'utf8').replaceAll('./chunks/', './chunks/old-'));
  // The parts name one another too: a copy that still named the real ones would run half of each build, and two of what they share.
  const parts = readdirSync(join(ui, 'chunks')), named = new Set(parts);
  const renamed = (text: string) => text.replace(/\.\/([\w.-]+)/g, (all, f: string) => named.has(f) ? './old-' + f : all);
  for (const f of parts) {
    if (/\.m?js$/.test(f)) writeFileSync(join(ui, 'chunks', 'old-' + f), renamed(readFileSync(join(ui, 'chunks', f), 'utf8')));
    else cpSync(join(ui, 'chunks', f), join(ui, 'chunks', 'old-' + f));
  }
  writeFileSync(join(ui, 'index.html'), index.replace(app, oldApp));
}
function buildAnew(): void {
  writeFileSync(join(ui, 'index.html'), readFileSync(join(ui, 'index.html'), 'utf8').replace(oldApp, app));
  const later = Date.now() / 1000 + 5;                    // a real build takes seconds; a file's time is said to the second
  utimesSync(join(ui, 'index.html'), later, later);
  for (const f of readdirSync(join(ui, 'chunks'))) if (f.startsWith('old-')) rmSync(join(ui, 'chunks', f));
  rmSync(join(ui, oldApp));
}

test('a tab left open across a new build says the page was updated, and Reload brings the PDF', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  o.expect.push(/\/chunks\//);
  await page.locator(`.row[data-type="item"][data-item="${PAPER}"]`).waitFor();
  buildAnew();
  await page.locator(`.row[data-type="item"][data-item="${PAPER}"] .row-open`).click();
  await page.locator('.rv-main .refused', { hasText: 'the PDF viewer could not be loaded' }).waitFor();
  await page.locator('.line-updated[data-what="page"]').waitFor();
  assert.match(flat(await page.locator('.line-updated').textContent()), /^The page was updated since this tab was opened: reload\.\s?Reload$/);
  assert.equal(await page.locator('.line-updated').count(), 1, 'one line, not the hub\'s too');
  await page.locator('.line-updated button', { hasText: 'Reload' }).click();
  await page.locator('.pdf-sheet[data-at="0"] canvas').waitFor();
  assert.equal(await page.locator('.line-updated').count(), 0);
  o.trouble.splice(0);                                    // the 404s of the old tab's parts and their console lines were the point
}));
