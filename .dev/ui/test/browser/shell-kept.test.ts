// The shell's kept parts (P2: 67, 68, 71, 78, 79, 80): a newer page reloads the tab once at rest and
// is said while a comment is written; a hub that comes back as another version says so; lists that
// cannot be read while the stream stands are said and read again; "New question in demo / plan ·
// Show · Dismiss"; the first Tab shows "Skip to content"; under 1,200 px the side menu is a drawer,
// under 840 px the comments; above 120em the page grows, and the menus over selected words and a
// drawn region stand where they do at 1,440 px (checked at 2,560 px), as do the settings under the
// gear and the list of keys; a seventh tab that cannot connect says how many are open.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub, cc: StandIn;
const PLAN = doc('plan', 'changes/plan/plan.md');
const at = (item: string) => itemAt('demo', item);
const ready = (page: Page, name: string) => page.locator(`.view.review[data-item="${name}"][data-ready]`).waitFor();
/** The page's index as a newer build would serve it: another script's name. */
async function newerIndex(page: Page): Promise<void> {
  await page.route(`${h.url}/`, async (r) => {
    if (r.request().isNavigationRequest()) { await r.continue(); return; }      // the tab loads the build it has
    const res = await r.fetch(), html = await res.text();
    await r.fulfill({ response: res, body: html.replace(/app-[A-Z0-9]+\.js/, 'app-NEWERBUILD.js') });
  });
}
/** Asks the page now whether a newer page is served, as a return to the tab does. */
const lookAgain = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

before(async () => {
  h = await Hub.start({ version: 'hub-1' });
  h.project('demo');
  h.write('demo', PLAN, '# Plan\n\nRun both losses.\n');
  cc = await h.agent('demo', 'plan');
  await cc.review(PLAN);
  h.project('thesis');
});
after(async () => { await closeChrome(); await h.stop(); });

test('a newer page: at rest the tab reloads itself once for that build; while a comment is written it says so and offers Reload', () => withPage(h, [at(PLAN)] as const, async (o) => {
  const page = o.page;
  await ready(page, PLAN);
  let loads = 0;
  page.on('load', () => { loads++; });
  await newerIndex(page);
  await lookAgain(page);
  await until(() => loads === 1, 'the tab reloads itself');
  await ready(page, PLAN);
  await lookAgain(page);
  await page.locator('.line-updated[data-what="newer"]', { hasText: 'A newer page is live.' }).waitFor();
  assert.equal(loads, 1, 'once for that build');
  await page.unroute(`${h.url}/`);
  // a new tab, not at rest: it does not reload, it says so
  const other = await o.context.newPage();
  await other.goto(`${h.url}/${at(PLAN)}`);
  await ready(other, PLAN);
  await other.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await other.locator('.composer textarea').fill('Half written');
  let again = 0;
  other.on('load', () => { again++; });
  await newerIndex(other);
  await lookAgain(other);
  await other.locator('.line-updated[data-what="newer"] button', { hasText: 'Reload' }).waitFor();
  assert.equal(again, 0, 'no reload while a comment is written');
  await other.locator('.composer button', { hasText: 'Cancel' }).click();
}));

test('a hub that comes back as another version: the stream\'s hello names it, and the page says the hub was updated, with Reload', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page;
  assert.equal((await h.http<{ version: string }>('GET', '/v1/health')).version, 'hub-1');
  assert.equal(await page.locator('.line-updated').count(), 0, 'the version of the first hello is the tab\'s own');
  o.quiet.on = true;                                     // the hub stops and comes back: the stream breaks meanwhile
  await h.halt();
  await page.locator('.line-lost:not([data-what])', { hasText: 'The hub does not answer. Trying again.' }).waitFor({ timeout: 15000 });
  h.fake.version = 'hub-2';
  await h.again();
  const line = page.locator('.line-updated:not([data-what])');
  await line.waitFor({ timeout: 15000 });
  assert.equal(flat(await line.textContent()), 'The hub was updated: reload.Reload');
  assert.equal(await page.locator('.app').getAttribute('data-conn'), 'live');
  o.quiet.on = false;
  await line.locator('button', { hasText: 'Reload' }).click();
  await page.locator('.app[data-conn="live"]').waitFor();
  await page.locator('.view[aria-label="Inbox"] .row[data-type="item"]').waitFor();
  assert.equal(await page.locator('.line-updated').count(), 0, 'the reloaded tab runs with the hub as it is');
}));

test('lists that cannot be read while the stream stands say so, and are read again', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page;
  o.quiet.on = true;
  await page.route(`${h.url}/v1/projects`, (r) => r.abort());
  h.project('later');                                    // the stream says the projects changed: they cannot be read
  await page.locator('.line-lost[data-what="lists"]', { hasText: 'The hub\'s lists cannot be read: trying again' }).waitFor();
  await page.unroute(`${h.url}/v1/projects`);
  await page.locator('.line-lost[data-what="lists"]').waitFor({ state: 'detached', timeout: 10000 });
  await page.locator('.side .proj-item[data-project="later"]').waitFor();
  o.quiet.on = false;
}));

test('a question asked while master reads a review: "New question in demo / plan" with Show and Dismiss; another project\'s names that project', () => withPage(h, [at(PLAN)] as const, async (o) => {
  const page = o.page;
  await ready(page, PLAN);
  await cc.ask({ question: 'Which split?', options: [{ label: 'Indoor', detail: 'Only indoor scenes.' }, { label: 'All', detail: 'Every scene.' }] });
  const notice = page.locator('.need-notice', { hasText: 'New question in demo' });
  await notice.waitFor();
  assert.equal(flat(await notice.textContent()), 'New question in demo / planShow');
  await notice.locator('button', { hasText: 'Show' }).click();
  await page.locator('.view[aria-label="Question"] .qcard').waitFor();
  assert.equal(await page.locator('.need-notice').count(), 0);
  const t1 = await h.agent('thesis', 'figures', 'cx');
  await t1.ask({ question: 'Number the figures by chapter?', options: [{ label: 'Yes', detail: 'Figure 2.1.' }, { label: 'No', detail: 'Figure 7.' }] });
  const other = page.locator('.need-notice', { hasText: 'New question in thesis' });
  await other.waitFor();
  assert.equal(flat(await other.textContent()), 'New question in thesis / figuresShow');
  await other.locator('button[aria-label="Dismiss"]').click();
  await other.waitFor({ state: 'detached' });
}));

test('the first Tab shows Skip to content, which takes the focus to the page\'s content', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page;
  await page.keyboard.press('Tab');
  const skip = page.locator('a.skip');
  assert.equal(await skip.evaluate((el) => el === document.activeElement), true);
  assert.equal(flat(await skip.textContent()), 'Skip to content');
  assert.ok((await skip.boundingBox())!.y >= 0, 'it is in sight');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'main');
  assert.equal(await page.evaluate(() => location.hash), '#/inbox', 'the address stays');
}));

test('under 1,200 px the side menu is a drawer behind the menu button, and the rail stands in its place; under 840 px the comments are a drawer behind "Comments"', () => withPage(h, [at(PLAN), { width: 1000, height: 800 }] as const, async (o) => {
  const page = o.page;
  await ready(page, PLAN);
  assert.equal(await page.locator('.side').isVisible(), false);
  assert.equal(await page.locator('.margin').isVisible(), true, 'at 1,000 px the comments stand beside');
  const main = (await page.locator('.main').boundingBox())!;
  assert.ok(Math.abs(main.x - 72) < 1 && Math.abs(main.width - 928) < 1, `the main column fills the window beside the rail at 1,000 px: ${JSON.stringify(main)}`);
  await page.locator('.menu-btn').click();
  await page.locator('.side .proj-item[data-project="demo"]').waitFor();
  await page.locator('.scrim').click({ position: { x: 900, y: 400 } });
  await page.locator('.side').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 800, height: 800 });
  await page.locator('.margin').waitFor({ state: 'hidden' });
  const review = (await page.locator('.rv-main').boundingBox())!;
  assert.ok(Math.abs(review.x) < 1 && Math.abs(review.width - 800) < 1, `the review fills the window when both drawers are closed: ${JSON.stringify(review)}`);
  await page.locator('.margin-btn', { hasText: 'Comments 0' }).click();
  await page.locator('.margin .margin-head').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.margin').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
}));

for (const width of [1600, 2000]) {
  test(`at ${width} px the review and inbox fill the space beside their menus, the review's text in the middle of it at its measure`, () =>
    withPage(h, [at(PLAN), { width, height: 900 }] as const, async ({ page }) => {
      await ready(page, PLAN);
      const side = (await page.locator('.side').boundingBox())!;
      const margin = (await page.locator('.review .margin').boundingBox())!;
      const body = (await page.locator('.review .rv-main').boundingBox())!;
      const heading = (await page.locator('.review .doc-body h1').boundingBox())!;
      const left = body.x - (side.x + side.width);
      const right = margin.x - (body.x + body.width);
      assert.ok(left >= 0 && left <= 2, `the review's pane starts at the side menu: ${left} px`);
      assert.ok(right >= 0 && right <= 2, `the review's pane ends at the comments: ${right} px`);
      // the text is read in a column of a fixed measure, on its sheet in the middle of that pane (styles/doc.css, "the reading column")
      const before = heading.x - body.x, after = body.x + body.width - (heading.x + heading.width);
      assert.ok(before > 44 && Math.abs(before - after) < 1.5, `the review text stands in the middle: ${before} px before it, ${after} px after`);

      await page.goto(`${h.url}/#/inbox`);
      const rows = page.locator('.view[aria-label="Inbox"] .list [data-sec="review"] .rows');
      await rows.waitFor();
      const list = (await page.locator('.view[aria-label="Inbox"] .list').boundingBox())!;
      const rowGroup = (await rows.boundingBox())!;
      const main = (await page.locator('.main').boundingBox())!;
      assert.ok(Math.abs(list.x - main.x) < 1, `the inbox list starts at the main column: ${list.x} against ${main.x}`);
      const inboxRight = main.x + main.width - (rowGroup.x + rowGroup.width);
      assert.ok(inboxRight >= 20 && inboxRight <= 44, `the inbox rows end at the list's right padding: ${inboxRight} px`);
    }));
}

test('above a window of 120em the page grows by 0.3% of the width beyond it; at 1,440 px it does not', () => withPage(h, ['#/inbox', { width: 2400, height: 900 }] as const, async (o) => {
  const page = o.page;
  const zoom = await page.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--wide')));
  assert.ok(Math.abs(zoom - (1 + 480 * 0.003 / 16)) < 0.001, `the zoom: ${zoom}`);
  const wide = (await page.locator('.topbar .brand').boundingBox())!.height;
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'no sideways scroll');
  await page.setViewportSize({ width: 1440, height: 900 });
  await until(async () => (await page.evaluate(() => document.documentElement.dataset.wide)) === undefined, 'no growth at 1,440 px');
  const plain = (await page.locator('.topbar .brand').boundingBox())!.height;
  assert.ok(wide > plain, `the brand grew: ${wide} against ${plain}`);
}));

test('at 2,560 px the menu over selected words, and the menu of a region drawn on a PDF, stand where they stand at 1,440 px', async () => {
  const FIG = doc('plan', 'changes/plan/wide.pdf');
  h.write('demo', FIG, pdfOf([['Results', 'The scale-invariant loss is lower on every split.']]));
  await cc.review(FIG);
  /** The selection menu's place against the selected words, and the region menu's against where the drawing ended, in the screen's px. */
  const offsets = async (page: Page) => {
    await page.goto(`${h.url}/${at(PLAN)}`);
    await ready(page, PLAN);
    await selectWords(page, '.review .doc-body', 'Run', 'losses.');
    const menu = page.locator('.sel-menu:not([data-region])');
    await menu.waitFor();
    const m = (await menu.boundingBox())!;
    const r = await page.evaluate(() => { const b = getSelection()!.getRangeAt(0).getClientRects()[0]!; return { x: b.left, y: b.top }; });
    await page.goto(`${h.url}/${at(FIG)}`);
    const pg = page.locator('.pdf-sheet[data-at="0"] .pdf-pg');
    await pg.locator('.textLayer').waitFor();
    const b = (await pg.boundingBox())!, end = { x: b.x + 0.6 * b.width, y: b.y + 0.14 * b.height };
    await page.locator('.pdf-mark').click();
    await page.mouse.move(b.x + 0.08 * b.width, b.y + 0.08 * b.height);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.up();
    const region = page.locator('.sel-menu[data-region]');
    await region.waitFor();
    const g = (await region.boundingBox())!;
    const zoom = await page.evaluate(() => Number(getComputedStyle(document.documentElement).getPropertyValue('--wide')) || 1);
    return { zoom, words: { x: m.x - r.x, y: m.y - r.y }, region: { x: g.x - end.x, y: g.y - end.y } };
  };
  await withPage(h, ['#/inbox', { width: 2560, height: 1200 }] as const, async (o) => {
    const wide = await offsets(o.page);
    assert.ok(Math.abs(wide.zoom - (1 + 640 * 0.003 / 16)) < 0.001, `the page is zoomed at 2,560 px: ${wide.zoom}`);
    await o.page.setViewportSize({ width: 1440, height: 1200 });
    await until(async () => (await o.page.evaluate(() => document.documentElement.dataset.wide)) === undefined, 'no zoom at 1,440 px');
    const plain = await offsets(o.page);
    assert.equal(plain.zoom, 1);
    // the menus' own sizes grow with the zoom: their offsets in the screen's px are those at 1,440 px times the zoom
    for (const k of ['words', 'region'] as const) for (const d of ['x', 'y'] as const)
      assert.ok(Math.abs(wide[k][d] / wide.zoom - plain[k][d]) < 3, `${k} menu ${d}: ${wide[k][d]} at zoom ${wide.zoom} against ${plain[k][d]} at 1,440 px`);
    assert.ok(wide.words.y < 0, 'the menu stands above the selected words, not on them');
  });
});

test('at 2,560 px the settings and the list of keys stand under the gear and inside the window', () => withPage(h, ['#/inbox', { width: 2560, height: 1200 }] as const, async (o) => {
  const page = o.page;
  await until(async () => (await page.evaluate(() => document.documentElement.dataset.wide)) !== undefined, 'the page is zoomed');
  await page.locator('#settingsBtn').click();
  const gear = (await page.locator('#settingsBtn').boundingBox())!, pop = (await page.locator('#settingsPop').boundingBox())!;
  assert.ok(pop.y >= gear.y + gear.height - 1 && pop.y < gear.y + gear.height + 40, `the settings open under the gear: ${pop.y} against ${gear.y + gear.height}`);
  assert.ok(pop.x + pop.width <= 2560 && pop.x + pop.width >= gear.x + gear.width - 40, `the settings end at the gear, inside the window: ${pop.x + pop.width}`);
  await page.locator('[data-act="keys"]').click();
  const keys = (await page.locator('.keys').boundingBox())!;
  assert.ok(keys.x >= 0 && keys.y >= 0 && keys.x + keys.width <= 2560 && keys.y + keys.height <= 1200 + 1, `the list of keys stands inside the window: ${JSON.stringify(keys)}`);
  assert.ok(Math.abs(keys.x + keys.width / 2 - 1280) < 40, `and in its middle: ${keys.x + keys.width / 2}`);
}));

test('with six tabs of the page open, a tab whose stream cannot connect says how many are open and to close one', () => withPage(h, ['#/inbox'] as const, async (o) => {
  o.quiet.on = true;                                     // the refused stream is the case under test
  await o.page.route(`${h.url}/v1/stream**`, (r) => r.abort());
  await o.page.reload();                                 // this tab holds no stream: the five below hold five of the browser's six connections
  await o.page.locator('.line-lost:not([data-what])', { hasText: 'The hub does not answer' }).waitFor({ timeout: 15000 });
  const others: Page[] = [];
  for (let i = 0; i < 5; i++) {
    const p = await o.context.newPage();
    await p.goto(`${h.url}/#/inbox`);
    await p.locator('.line-connecting').waitFor({ state: 'detached' });
    others.push(p);
  }
  const line = o.page.locator('.line-lost[data-what="tabs"]');
  await line.waitFor({ timeout: 15000 });
  assert.equal(flat(await line.textContent()), 'This browser has 6 Cortex tabs open and cannot connect one more: close one of them.');
  await others.pop()!.close();                           // a tab closed says goodbye: with five open, the hub's own words come back
  await o.page.locator('.line-lost:not([data-what])', { hasText: 'The hub does not answer' }).waitFor({ timeout: 15000 });
  for (const p of others) await p.close();
  await o.page.unroute(`${h.url}/v1/stream**`);
  o.quiet.on = false;
}));
