// The away switch in the top bar and Notify's panel (8, 143): `Away` off by default; a press turns
// it on, kept by the hub (`PUT /v1/away`) and followed by every tab; its words open the panel. Not
// ready names the missing setting, never a value. The panel draws Notify's state as the hub answers
// it (`GET /v1/notify`, read again at `notify.changed`): the last message's result, and each message
// that did not leave ("The hub tries again by itself", with the hub's reason) or may not have
// arrived, or that QQ holds for review ("never sent again"), with what it carried: a question, items
// to review, what master sent that its holder has not read. The page has no Send again. The stand-in
// hub sends nothing: each test sets the state the panel draws.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, flat, Hub, open, until, withPage } from '../harness.ts';
import { onPhone, PHONE, tap, tapAt } from '../phone.ts';

/** A moment as the page says it: the clock, with the day before it when it is not today's. */
const CLOCK = String.raw`(?:\d{4}-\d\d-\d\d )?\d\d:\d\d`;
const READY = { channel: 'qq', ready: true, missing: '', why: '', state: 'ready', last: null, failed: [], unsure: [] };
const NOT_READY = { ...READY, ready: false, missing: 'QQBOT_CLIENT_SECRET', state: 'not ready: QQBOT_CLIENT_SECRET is missing' };
const soon = (ms = 0) => new Date(Date.now() + ms).toISOString();
/** One message of Notify's lists, as the hub answers it. */
const message = (id: number, project: string, kinds: string[], more: { tries?: number; reason?: string; again?: string; held?: boolean } = {}) =>
  ({ id, project, kinds, since: soon(), at: soon(), tries: 1, reason: '', again: '', held: false, ...more });

/** A hub of the test's own, with Notify's state as given. */
async function hubWith(notify: Record<string, unknown>): Promise<Hub> {
  const h = await Hub.start();
  h.fake.notify = { ...notify };
  return h;
}
/** Notify's state changes at the hub, which says so on the stream. */
function says(h: Hub, patch: Record<string, unknown>): void {
  h.fake.notify = { ...h.fake.notify, ...patch };
  h.fake.emit('notify.changed');
}

after(async () => { await closeChrome(); });

test('Away is off at first; a press turns it on, kept by the hub and followed by another tab; its words open the panel', async () => {
  const h = await hubWith(READY);
  const other = await open(h);
  try {
    await withPage(h, [] as const, async (o) => {
      const page = o.page, away = page.locator('#away'), sw = page.locator('#awaySwitch'), state = page.locator('#awayState');
      await away.waitFor();
      assert.equal(flat(await away.locator('.away-lbl').textContent()), 'Away');
      assert.equal(await sw.getAttribute('aria-checked'), 'false');
      assert.equal(flat(await state.textContent()), 'off');
      assert.equal(await away.getAttribute('data-tone'), 'off');
      await state.click();
      assert.match(flat(await page.locator('#awayPop .away-says').textContent()), /^Off: nothing is sent\. This page shows what needs you\.$/);
      await page.keyboard.press('Escape');
      await page.locator('#awayPop').waitFor({ state: 'detached' });
      await sw.click();
      await until(async () => (await sw.getAttribute('aria-checked')) === 'true', 'the switch is on');
      await until(async () => flat(await state.textContent()) === 'telling you by QQ', 'it says how master is told');
      assert.equal(await away.getAttribute('data-tone'), 'on');
      assert.equal((await h.http<{ away: boolean; since: string }>('GET', '/v1/away')).away, true, 'the hub keeps it');
      assert.equal(h.fake.away.away, true);
      // another tab follows it without a reload
      await until(async () => (await other.page.locator('#awaySwitch').getAttribute('aria-checked')) === 'true', 'the other tab shows it on');
      await state.click();
      const pop = page.locator('#awayPop');
      assert.match(flat(await pop.locator('.away-says').textContent()), new RegExp(`^On since ${CLOCK}: the hub tells you by QQ what needs you: a question within seconds, the rest after a minute\\.$`));
      assert.equal(flat(await pop.locator('.away-part[data-part="channel"]').textContent()), 'QQSet up. No message was sent yet since the hub started.');
      assert.equal(flat(await pop.locator('.away-foot').textContent()), 'Things done is never sent: it stands in the inbox until you press I know.');
      assert.equal(await pop.locator('button').count(), 0, 'no Send again, nothing to press');
      // after a reload it is still on: it is the hub's, not this browser's
      await page.reload();
      await until(async () => (await page.locator('#awaySwitch').getAttribute('aria-checked')) === 'true', 'on after a reload');
      // turned off elsewhere: both tabs follow
      await h.http('PUT', '/v1/away', { away: false });
      await until(async () => flat(await page.locator('#awayState').textContent()) === 'off', 'off again here');
      await until(async () => (await other.page.locator('#awaySwitch').getAttribute('aria-checked')) === 'false', 'and in the other tab');
    });
    assert.deepEqual(other.trouble, []);
  } finally { await other.close(); await h.stop(); }
});

test('not ready: the bar says nothing can be sent, and the panel names the missing setting', async () => {
  const h = await hubWith(NOT_READY);
  try {
    await withPage(h, [] as const, async (o) => {
      const page = o.page;
      await page.locator('#awaySwitch').click();
      await until(async () => flat(await page.locator('#awayState').textContent()) === 'nothing can be sent', 'the bar warns');
      assert.equal(await page.locator('#away').getAttribute('data-tone'), 'warn');
      await page.locator('#awayState').click();
      const pop = page.locator('#awayPop');
      assert.match(flat(await pop.locator('.away-says').textContent()), new RegExp(`^On since ${CLOCK}: the hub would tell you by QQ what needs you, but QQ is not ready, so nothing is sent\\.$`));
      assert.equal(flat(await pop.locator('.away-part[data-part="channel"] .cap').textContent()), 'Not ready: QQBOT_CLIENT_SECRET is missing. Nothing can be sent until that is set.');
      assert.equal(await pop.locator('.away-part[data-part="channel"]').getAttribute('data-ready'), null);
      // the setting is set: the hub says so, and the panel follows without a reload
      says(h, READY);
      await until(async () => flat(await page.locator('#awayState').textContent()) === 'telling you by QQ', 'the bar follows');
      assert.equal(flat(await pop.locator('.away-part[data-part="channel"] .cap').textContent()), 'Set up. No message was sent yet since the hub started.');
      assert.equal(await page.locator('#away').getAttribute('data-tone'), 'on');
    });
  } finally { await h.stop(); }
});

test('messages: one taken, one QQ holds for review, one that may not have arrived, two refused; each said as the hub says it', async () => {
  const h = await hubWith(READY);
  try {
    for (const id of ['vggt_any', 'mdq', 'kiln']) h.project(id);
    await h.http('PUT', '/v1/away', { away: true });
    await withPage(h, [] as const, async (o) => {
      const page = o.page, state = page.locator('#awayState'), pop = page.locator('#awayPop');
      await until(async () => flat(await state.textContent()) === 'telling you by QQ', 'on');
      // a message left and QQ took it
      says(h, { last: { at: soon(), result: 'sent' } });
      await state.click();
      await until(async () => new RegExp(`^QQSet up\\. The last message reached QQ at ${CLOCK}\\.$`).test(flat(await pop.locator('.away-part[data-part="channel"]').textContent())), 'the panel says the last message reached QQ');
      assert.equal(await pop.locator('.away-msg').count(), 0);
      // QQ holds the next one for review: it may arrive, and is never sent again
      says(h, { last: { at: soon(), result: 'held' }, unsure: [message(1, 'mdq', ['question'], { reason: 'QQ holds it for review', held: true })] });
      const held = pop.locator('.away-part[data-part="unsure"] .away-msg[data-project="mdq"]');
      await held.waitFor();
      assert.equal(await held.getAttribute('data-state'), 'held');
      assert.equal(flat(await pop.locator('.away-part[data-part="unsure"] > b').textContent()), 'May not have arrived · 1');
      assert.equal(flat(await held.locator('.away-what').textContent()), 'a question');
      assert.match(flat(await held.locator('.away-tried').textContent()), new RegExp(`^Held by QQ for review since ${CLOCK}: it may arrive once the review passes\\. It is never sent again, so that you are never told twice\\.$`));
      await until(async () => flat(await state.textContent()) === '1 message held by QQ', 'the bar says a message is held');
      assert.equal(await page.locator('#away').getAttribute('data-tone'), 'warn');
      assert.match(flat(await pop.locator('.away-part[data-part="channel"] .cap').textContent()), new RegExp(`^Set up\\. The last message, at ${CLOCK}, is held by QQ for review\\.$`));
      // one broke off before QQ answered: it may or may not have arrived, and is never sent again either
      says(h, { last: { at: soon(), result: 'unsure' }, unsure: [...(h.fake.notify.unsure as unknown[]), message(2, 'vggt_any', ['review'], { reason: 'the connection broke off' })] });
      const unsure = pop.locator('.away-part[data-part="unsure"] .away-msg[data-project="vggt_any"]');
      await unsure.waitFor();
      assert.equal(await unsure.getAttribute('data-state'), 'unsure');
      assert.equal(flat(await pop.locator('.away-part[data-part="unsure"] > b').textContent()), 'May not have arrived · 2');
      assert.equal(flat(await unsure.locator('.away-what').textContent()), 'an item to review');
      assert.match(flat(await unsure.locator('.away-tried').textContent()), new RegExp(`^The send broke off before QQ answered, at ${CLOCK}: it may or may not have arrived\\. It is never sent again, so that you are never told twice\\.$`));
      assert.equal(flat(await unsure.locator('.away-reason').textContent()), 'Reason: the connection broke off');
      await until(async () => flat(await state.textContent()) === '2 messages may not have arrived', 'the bar counts both');
      // QQ refuses the next ones: failed, with the hub's reason, tried again by the hub itself
      says(h, { last: { at: soon(), result: 'failed' }, failed: [
        message(3, 'kiln', ['question'], { reason: 'QQ answered 500: the platform is down', again: soon(60_000) }),
        message(4, 'vggt_any', ['question', 'review', 'review', 'not_picked_up'], { tries: 3, reason: 'QQ answered 500: the platform is down' }),
      ] });
      const failed = pop.locator('.away-part[data-part="failed"] .away-msg[data-project="kiln"]'), many = pop.locator('.away-part[data-part="failed"] .away-msg[data-project="vggt_any"]');
      await failed.waitFor();
      assert.equal(flat(await pop.locator('.away-part[data-part="failed"] > b').textContent()), 'Not sent · 2');
      assert.equal(await failed.getAttribute('data-state'), 'failed');
      assert.equal(flat(await failed.locator('.away-where').textContent()), 'kiln');
      assert.equal(flat(await failed.locator('.away-what').textContent()), 'a question');
      assert.match(flat(await failed.locator('.away-tried').textContent()), new RegExp(`^Tried 1 time, last at ${CLOCK}\\. The hub tries again by itself, at ${CLOCK}\\.$`));
      assert.match(flat(await failed.locator('.away-reason').textContent()), /^Reason: .*500/);
      // what a message carried, by Notify's kinds: a question, items to review, what was not picked up
      assert.equal(flat(await many.locator('.away-what').textContent()), 'a question, 2 items to review and what you sent that its holder has not read');
      assert.match(flat(await many.locator('.away-tried').textContent()), new RegExp(`^Tried 3 times, last at ${CLOCK}\\. The hub tries again by itself\\.$`));
      await until(async () => flat(await state.textContent()) === '2 messages not sent', 'the bar says the worst first');
      assert.match(flat(await pop.locator('.away-part[data-part="channel"] .cap').textContent()), new RegExp(`^Set up\\. The last message failed at ${CLOCK}\\.$`));
      assert.equal(await pop.locator('button').count(), 0, 'no Send again');
      // with Away off nothing is tried: the rows say so
      await h.http('PUT', '/v1/away', { away: false });
      await until(async () => new RegExp(`^Tried 1 time, last at ${CLOCK}\\. Nothing is tried while Away is off\\.$`).test(flat(await failed.locator('.away-tried').textContent())), 'the failed row says nothing is tried');
      assert.equal(flat(await state.textContent()), 'off');
      // the row's project is a link to it
      await failed.locator('.away-where').click();
      await page.locator('.view[aria-label="Project kiln"]').waitFor();
      await pop.waitFor({ state: 'detached' });
    });
  } finally { await h.stop(); }
});

test('a phone\'s window: the bar holds no switch; it is the first row of the settings, in the menu, and its words open the panel over the whole window', async () => {
  const h = await hubWith(NOT_READY);
  try {
    // a wide window keeps the switch in the bar, and the settings show no row for it
    await withPage(h, ['#/inbox'] as const, async (o) => {
      await o.page.locator('#awaySwitch').waitFor();
      await o.page.locator('#settingsBtn').click();
      await o.page.locator('#settingsPop').waitFor();
      assert.equal(await o.page.locator('#settingsPop .away-row').count(), 0);
    });
    await onPhone(h, '#/inbox', async (o) => {
      const page = o.page;
      await tap(page, '.menu-btn');
      const row = page.locator('.side #settingsPop .pop-row.away-row');
      await row.waitFor();
      assert.equal(await page.locator('#awaySwitch, #awayState').count(), 0, 'no switch in the bar, nor its words');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no page-wide side scroll');
      assert.deepEqual(await page.locator('#settingsPop .pop-row .lbl b').allTextContents(), ['Away', 'Notify', 'Theme'], 'the first row');
      assert.equal(flat(await row.locator('.away-row-state').textContent()), 'off');
      const sw = row.locator('[role="switch"]');
      assert.equal(await sw.getAttribute('aria-checked'), 'false');
      await tap(page, '.away-row [role="switch"]');
      await until(async () => (await sw.getAttribute('aria-checked')) === 'true', 'the switch is on');
      assert.equal((await h.http<{ away: boolean }>('GET', '/v1/away')).away, true, 'the hub keeps it');
      await until(async () => flat(await row.locator('.away-row-state').textContent()) === 'nothing can be sent', 'its words say how it goes');
      assert.equal(await row.getAttribute('data-tone'), 'warn');
      assert.equal(await page.locator('.menu-btn').getAttribute('data-warn'), '', 'the menu\'s button carries a mark of it');
      // its words open the same panel, over the whole window, and its button leads back to the menu
      await tap(page, '.away-row-state');
      const pop = page.locator('#awayPop');
      await pop.waitFor();
      assert.match(flat(await pop.locator('.away-says').textContent()), new RegExp(`^On since ${CLOCK}: the hub would tell you by QQ what needs you, but QQ is not ready, so nothing is sent\\.$`));
      const box = (await pop.boundingBox())!;
      assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, PHONE.width, PHONE.height], 'the panel fills the window');
      await tapAt(page, 200, 500);
      assert.equal(await pop.count(), 1, 'a tap on its words leaves it open');
      await tap(page, '#awayPop .ph-back');
      await pop.waitFor({ state: 'detached' });
      assert.equal(await row.isVisible(), true, 'the menu stands where it stood');
    });
  } finally { await h.stop(); }
});
