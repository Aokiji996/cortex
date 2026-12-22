// The shell: the page at the hub's own address, the connection, the settings gear (theme, keys,
// Notify), the frame guard.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, closeChrome, doc, Hub, until, withPage } from '../harness.ts';

let h: Hub;

before(async () => {
  h = await Hub.start();
  h.project('atlas');
  h.project('kiln');
});
after(async () => { await closeChrome(); await h.stop(); });

test('the page opens at the hub\'s own address: live, no error, nothing loaded from elsewhere', () => withPage(h, [] as const, async (o) => {
  assert.equal(await o.page.title(), 'Cortex');
  assert.equal(new URL(o.page.url()).origin, h.url);
  assert.equal(await o.page.locator('.app').getAttribute('data-conn'), 'live');
  assert.equal(await o.page.locator('.topbar .brand').textContent(), 'Cortex');
  await until(async () => (await o.page.locator('.side .proj-item').evaluateAll((els) => els.map((x) => x.getAttribute('data-project')))).join() === 'atlas,kiln', 'both projects in the menu');
  await o.page.locator('.empty-box h1', { hasText: 'Nothing waits for you' }).waitFor();
}));

test('the page\'s own files come with the hub\'s guards: no frame, no stale copy', async () => {
  const res = await fetch(h.url + '/');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
});

test('the gear at the top right opens the settings; the theme set there holds over a reload', () => withPage(h, [] as const, async (o) => {
  const body = o.page.locator('body'), gear = o.page.locator('.topbar-right #settingsBtn');
  assert.equal(await body.getAttribute('data-theme'), 'light');
  const box = await gear.boundingBox(), wide = o.page.viewportSize()!.width;
  assert.ok(box && box.x + box.width > wide - 60, 'the gear stands at the right end of the top bar');
  await gear.click();
  const pop = o.page.locator('#settingsPop');
  assert.deepEqual(await pop.locator('.pop-row .lbl b').allTextContents(), ['Notify', 'Theme', 'Layout', 'Keys']);
  await pop.getByRole('button', { name: 'Dark' }).click();
  assert.equal(await body.getAttribute('data-theme'), 'dark');
  assert.equal(await pop.getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed'), 'true');
  await o.page.keyboard.press('Escape');
  await pop.waitFor({ state: 'detached' });
  await o.page.reload();
  await o.page.locator('.app[data-conn="live"]').waitFor();
  assert.equal(await body.getAttribute('data-theme'), 'dark');
  await gear.click();
  await pop.getByRole('button', { name: 'Light' }).click();
  assert.equal(await body.getAttribute('data-theme'), 'light');
  await o.page.locator('.main').click({ position: { x: 300, y: 300 } });
  await pop.waitFor({ state: 'detached' });
}));

test('Keys in the settings opens the list of keys; ? opens and closes it too', () => withPage(h, [] as const, async (o) => {
  await o.page.locator('#settingsBtn').click();
  await o.page.getByRole('button', { name: 'Keys: the list of every key' }).click();
  const keys = o.page.locator('.keys[role="dialog"]');
  await keys.waitFor();
  assert.ok((await keys.locator('dt kbd').allTextContents()).includes('?'));
  assert.equal(await o.page.locator('#settingsPop').count(), 0, 'the settings gave way to the list');
  await o.page.keyboard.press('Escape');
  await keys.waitFor({ state: 'detached' });
  await o.page.keyboard.press('?');
  await keys.waitFor();
  await o.page.keyboard.press('?');
  await keys.waitFor({ state: 'detached' });
}));

/** A stand-in for the browser's notifications, which a headless browser does not show: each one made is kept in
 *  window.__notes, and the permission is asked once and granted (or refused, with `deny`). */
const notes = (deny = false) => `(() => {
  let permission = 'default';
  window.__notes = [];
  window.__asked = 0;
  class N { constructor(title, o) { this.title = title; this.body = o && o.body; this.tag = o && o.tag; window.__notes.push(this); }
    close() {} static get permission() { return permission; }
    static requestPermission() { window.__asked++; permission = ${deny ? "'denied'" : "'granted'"}; return Promise.resolve(permission); } }
  Object.defineProperty(window, 'Notification', { value: N, configurable: true, writable: true });
})()`;

test('Notify: off by default; the switch asks the browser, and then a file or a question that comes to wait is told once', () => withPage(h, ['', undefined, notes()] as const, async (o) => {
  const EARLY = doc('add-split', 'changes/add-split/early.md'), LATER = doc('add-split', 'changes/add-split/later.md');
  const sw = o.page.locator('#settingsPop [role="switch"]');
  await o.page.locator('#settingsBtn').click();
  assert.equal(await sw.getAttribute('aria-checked'), 'false');
  const cc = await h.agent('atlas', 'add-split');
  h.write('atlas', EARLY, '# Early\n');
  await o.page.locator('.side .needs-link .need').waitFor();
  assert.equal(await o.page.evaluate(() => (window as any).__notes.length), 0, 'nothing is told while Notify is off');
  await sw.click();
  await until(async () => (await sw.getAttribute('aria-checked')) === 'true', 'the switch turns on');
  assert.equal(await o.page.evaluate(() => (window as any).__asked), 1, 'the browser was asked once');
  h.write('atlas', LATER, '# Later\n');
  await cc.ask({ question: 'Which split first?', options: [{ label: 'Indoor', detail: 'The indoor split.' }, { label: 'Outdoor', detail: 'The outdoor split.' }] });
  const told = await until(async () => {
    const t = await o.page.evaluate(() => (window as any).__notes.map((n: any) => `${n.title} | ${n.body}`) as string[]);
    return t.length >= 2 ? t : null;
  }, 'two notifications');
  assert.deepEqual(told.sort(), ['Claude Code asks in atlas | Which split first?', 'Review changes/add-split/later.md | atlas · add-split · no agent marked it']);
  // the holder marks the file it was told of: the same thing waits, and is not told again
  await cc.review(LATER);
  await until(async () => (await h.item('atlas', LATER))?.by === 'cc', 'the hub holds the mark');
  await o.page.locator(`.row[data-item="${LATER}"] .sub`, { hasText: 'by Claude Code' }).waitFor();
  assert.equal(await o.page.evaluate(() => (window as any).__notes.length), 2, 'each once');
  await o.page.reload();
  await o.page.locator('.app[data-conn="live"]').waitFor();
  await o.page.locator('#settingsBtn').click();
  // the stand-in starts again at 'default': the switch is shown off until the browser grants again
  assert.equal(await sw.getAttribute('aria-checked'), 'false');
  h.fake.remove('atlas', EARLY);
  h.fake.remove('atlas', LATER);
}));

test('Notify refused by the browser: the switch stays off and says so', () => withPage(h, ['', undefined, notes(true)] as const, async (o) => {
  await o.page.locator('#settingsBtn').click();
  const sw = o.page.locator('#settingsPop [role="switch"]');
  await sw.click();
  await o.page.locator('#settingsPop', { hasText: 'This browser blocks notifications for this page.' }).waitFor();
  assert.equal(await sw.getAttribute('aria-checked'), 'false');
}));

test('the side menu leads to the projects and back to the inbox', () => withPage(h, [] as const, async (o) => {
  await o.page.locator('.side .proj-item[data-project="kiln"] .proj-open').click();
  await o.page.locator('.view[aria-label="Project kiln"]').waitFor();
  assert.equal(new URL(o.page.url()).hash, '#/p/kiln');
  await o.page.locator('.side .needs-link').click();
  await o.page.locator('.view[aria-label="Inbox"]').waitFor();
  await o.page.goBack();
  await o.page.locator('.view[aria-label="Project kiln"]').waitFor();
}));

test('inside a frame nothing is drawn, even where the hub\'s frame headers were taken away', async () => {
  const context = await (await chrome()).newContext();
  try {
    // the framing page is made up here and never reaches the hub; the page itself is fetched from the hub and
    // handed to the frame without the two headers that would keep the browser from showing it at all
    await context.route(`${h.url}/frame-test.html`, (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><iframe id="f" src="${h.url}/" width="800" height="600"></iframe>` }));
    await context.route(`${h.url}/`, async (r) => {
      const res = await r.fetch();
      const headers = { ...res.headers() };
      delete headers['x-frame-options'];
      delete headers['content-security-policy'];
      await r.fulfill({ response: res, headers });
    });
    const page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', (x) => errors.push(x.message));
    await page.goto(`${h.url}/frame-test.html`);
    const frame = await (await page.locator('#f').elementHandle())!.contentFrame();
    assert.ok(frame);
    await frame.waitForLoadState('load');
    await frame.locator('#root').waitFor({ state: 'attached' });
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(await frame.locator('#root').innerHTML(), '');
    assert.equal(await frame.locator('.app').count(), 0);
    assert.ok(await frame.locator('script[type=module]').count(), 'the page and its script reached the frame');
    assert.deepEqual(errors, ['framed'], 'the script stopped at its first line');
  } finally {
    await context.close();
  }
});
