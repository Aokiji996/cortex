// The page in a phone's window (src/ui/phone.tsx, src/styles/phone.css): one view at a time, each as large as the window,
// worked by single taps, as the browser of Orca brings them (test/phone.ts). The wide page's own tests say that nothing
// of it changes where the window is wide.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';
import { ON_ITS_SIDE, onPhone, PHONE, tap, tooSmall } from '../phone.ts';

let h: Hub, cc: StandIn;
const P = 'depth', W = 'add-head-cc', DESIGN = doc(W, 'changes/add-head/design.md'), PLAN = doc(W, 'changes/add-head/proposal.md');
const LONG = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} says what the second head is trained on and why it waits for the depth head to settle.`).join('\n\n');

before(async () => {
  h = await Hub.start();
  h.project(P, { priority: 3 });
  h.project('paper');
  h.project('progress');
  h.write('progress', doc('', 'progress/depth/26-12-20.md'), '# 26-12-20 Depth head\n\nThe gain is clear.\n');
  h.write(P, doc('', 'specs/method/spec.md'), '# Method\n\nOne encoder.\n');
  cc = await h.agent(P, W, 'cc');
  h.write(P, DESIGN, `# Design\n\n${LONG}\n`);
  h.write(P, PLAN, '# Proposal\n\nAdd a second head.\n');
  await cc.review(DESIGN);
  await cc.review(PLAN);
  await cc.ask({ question: 'Which loss first?', options: [{ label: 'L1', detail: 'The table opens with it.' }, { label: 'SI', detail: 'The other way round.' }] });
  h.fake.note('daily/2026-12-20.md', '# A day\n\n- [ ] one\n');
});
after(async () => { await closeChrome(); await h.stop(); });

/** The views that fill the window, by what of them can be seen. */
const shown = (page: Page) => page.evaluate(() => {
  const seen = (sel: string) => { const e = document.querySelector<HTMLElement>(sel); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible'; };
  return { menu: seen('.side'), text: seen('.main .view'), bar: seen('.topbar .menu-btn') };
});
/** An element covers the window, or its whole width with `wide` alone. */
const fills = async (page: Page, sel: string, size = PHONE) => {
  const b = (await page.locator(sel).boundingBox())!;
  return b.x === 0 && b.y === 0 && b.width === size.width && b.height === size.height;
};
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('the menu fills the window and the text is out of sight meanwhile; its first button leads back to the same place of the text; a place chosen in it closes it', () => onPhone(h, itemAt(P, DESIGN), async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  assert.deepEqual(await shown(page), { menu: false, text: true, bar: true });
  const pane = page.locator('.rv-main .pane-scroll');
  await pane.evaluate((el) => { el.scrollTop = 900; });
  await tap(page, '.menu-btn');
  await page.locator('.side[data-open]').waitFor();
  assert.deepEqual(await shown(page), { menu: true, text: false, bar: false });
  assert.ok(await fills(page, '.side'));
  assert.equal(await page.locator('.scrim').count(), 0);
  await tap(page, '.side .ph-back');
  assert.deepEqual(await shown(page), { menu: false, text: true, bar: true });
  assert.equal(await pane.evaluate((el) => el.scrollTop), 900, 'the text stands where it stood');
  await tap(page, '.menu-btn');
  await tap(page, '.side [data-entry="vault"]');
  await page.locator('.view[aria-label="Vault"], .view .vault-root').first().waitFor();
  assert.deepEqual(await shown(page), { menu: false, text: true, bar: true });
}));

test('the place that is shown already, pressed in the menu, closes it too', () => onPhone(h, '#/inbox', async (o) => {
  await tap(o.page, '.menu-btn');
  await tap(o.page, '.side .needs-link');
  assert.deepEqual(await shown(o.page), { menu: false, text: true, bar: true });
}));

test('the bar: the menu with how many things wait, the view\'s own head, Send with how many wait to be sent; the rest of the wide bar stands in the menu', () => onPhone(h, '#/inbox', async (o) => {
  const page = o.page;
  await until(async () => flat(await page.locator('.menu-need').textContent()) === '3', 'the inbox\'s count');
  assert.equal(await page.locator('.topbar .brand, .topbar .conn, #settingsBtn, #away').count(), 0);
  assert.equal(await page.locator('.send-btn').isDisabled(), true);
  assert.equal(flat(await page.locator('.titlerow .crumb b').textContent()), 'Inbox');
  await tap(page, `.row[data-item="${PLAN}"] .btn-primary`);
  await until(async () => (await page.locator('.send-btn').getAttribute('data-n')) === '1', 'the approval waits for Send');
  const [title, send] = [(await page.locator('.titlerow .crumb').boundingBox())!, (await page.locator('.send-btn').boundingBox())!];
  assert.ok(title.x + title.width <= send.x + 1, 'the title keeps clear of Send');
  await tap(page, '.menu-btn');
  assert.equal(flat(await page.locator('.side .ph-head .ph-title').textContent()), 'CortexLive');
  assert.deepEqual(await page.locator('.side #settingsPop .pop-row .lbl b').allTextContents(), ['Away', 'Notify', 'Theme']);
  await tap(page, '.side .tab:has-text("Dark")');
  assert.equal(await page.evaluate(() => document.body.dataset.theme), 'dark');
  await tap(page, '.side .ph-back');
  await tap(page, '.send-btn');
  await until(async () => (await page.locator('.send-btn').getAttribute('data-n')) === null, 'sent');
  assert.equal((await h.item(P, PLAN)).state, 'approved');
}));

test('a question of the inbox is answered by taps', () => onPhone(h, '#/inbox', async (o) => {
  const page = o.page;
  await tap(page, '.row-q > .row');
  await tap(page, '.qcard .opt >> nth=1');
  assert.equal(await page.locator('.qcard .opt').nth(1).getAttribute('aria-checked'), 'true');
  assert.deepEqual(await tooSmall(page), []);
}));

test('in each list and in the menu, unfolded, everything pressed has the size of a finger and nothing runs past the window, upright and on its side', async () => {
  for (const [size, where] of [[PHONE, 'upright'], [ON_ITS_SIDE, 'on its side']] as const) {
    for (const at of ['#/inbox', '#/projects', `#/p/${P}`, `#/p/${P}/w/${W}`, '#/vault', '#/progress']) await onPhone(h, at, async (o) => {
      await o.page.locator('.view .titlerow').waitFor();
      await until(async () => (await o.page.locator('.main .view .scroll, .main .view .pane-scroll').count()) > 0, 'the view is drawn');
      assert.deepEqual(await tooSmall(o.page), [], `${at} ${where}`);
      assert.ok(await noSideways(o.page), `${at} ${where}: no page-wide side scroll`);
    }, size);
    await onPhone(h, '#/inbox', async (o) => {
      const page = o.page;
      await tap(page, '.menu-btn');
      await tap(page, `.proj-branch[data-project="${P}"] .proj-fold`);
      await tap(page, `.ft-wt[data-worktree="${W}"] .ft-fold`);
      await tap(page, '.wt-branch .ft-folder[data-path="changes"]');
      await tap(page, '.wt-branch .ft-folder[data-path="changes/add-head"]');
      await page.locator('.wt-branch .ft-file').first().waitFor();
      for (const y of [0, 300, 600, 900]) {
        await page.locator('.side').evaluate((el, top) => { el.scrollTop = top; }, y);
        assert.deepEqual(await tooSmall(page), [], `the menu ${where}, at ${y}`);
      }
      assert.ok(await page.locator('.side').evaluate((el) => el.scrollWidth <= el.clientWidth), `the menu ${where}: no side scroll`);
      assert.ok(await fills(page, '.side', size));
    }, size);
  }
});

test('a window that becomes a phone\'s and wide again changes its layout at once, under the text that is read, and gives the menu back its width', () => withPage(h, [itemAt(P, DESIGN)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  await page.locator(`.side .proj-branch[data-project="${P}"] .ft-file[aria-current="true"]`).waitFor();
  const width = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--side-w'));
  const settled = async () => { await page.waitForTimeout(250); return width(); };
  const wide = await settled();
  await page.locator('.doc-body').evaluate((el) => { el.setAttribute('data-kept', ''); });
  await page.setViewportSize(PHONE);
  await page.locator('html[data-phone] .topbar .menu-need').waitFor();
  assert.equal(await page.locator('#settingsBtn').count(), 0);
  await tap(page, '.menu-btn');
  await tap(page, `.proj-branch[data-project="paper"] .proj-fold`);
  await page.waitForTimeout(250);
  await tap(page, `.proj-branch[data-project="paper"] .proj-fold`);
  await tap(page, '.side .ph-back');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('html:not([data-phone]) #settingsBtn').waitFor();
  assert.equal(await page.locator('.doc-body[data-kept]').count(), 1, 'the text was never drawn anew');
  assert.equal(await settled(), wide, 'the phone\'s larger rows are not what the menu\'s width is measured on');
}));
