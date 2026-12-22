// The gear's Notify, this browser's own notifications, tells what comes to wait for master, once
// each: a question ("Claude Code asks in vggt_any"), a file to review ("Review changes/…"), a
// worktree's code ("Code to review in vggt_any") and things done ("mdq: things done"). A click on
// one opens where it stands: the question, the file's review, the worktree's page, the inbox with
// its notice. What stood when the page was opened is not told. This is not the away switch, which
// is the hub's and tells by QQ.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, Hub, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn, cx: StandIn;
const LATE = doc('add-head', 'changes/add-head/late.md');
const yesNo = [{ label: 'Yes', detail: 'Do it.' }, { label: 'No', detail: 'Leave it.' }];

/** A stand-in for the browser's notifications, which a headless browser does not show: each one made is kept in
 *  window.__notes, and the permission is asked once and granted. */
const notes = `(() => {
  let permission = 'default';
  window.__notes = [];
  class N { constructor(title, o) { this.title = title; this.body = o && o.body; this.tag = o && o.tag; window.__notes.push(this); }
    close() {} static get permission() { return permission; }
    static requestPermission() { permission = 'granted'; return Promise.resolve(permission); } }
  Object.defineProperty(window, 'Notification', { value: N, configurable: true, writable: true });
})()`;
type Note = { title: string; body: string; tag: string; onclick?: () => void };

before(async () => {
  h = await Hub.start();
  h.project('vggt_any');
  h.project('mdq');
  cc = await h.agent('vggt_any', 'add-head', 'cc');
  cx = await h.agent('mdq', 'notes', 'cx');
});
after(async () => { await closeChrome(); await h.stop(); });

test('a question, things done, a file and a worktree\'s code are each notified once; a click opens where each stands', () => withPage(h, ['', undefined, notes] as const, async (o) => {
  const page = o.page;
  const told = () => page.evaluate(() => (window as unknown as { __notes: Note[] }).__notes.map((n) => `${n.title} | ${n.body}`));
  const click = (n: number) => page.evaluate((i) => (window as unknown as { __notes: Note[] }).__notes[i]!.onclick?.(), n);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsPop [role="switch"]').click();
  await until(async () => (await page.locator('#settingsPop [role="switch"]').getAttribute('aria-checked')) === 'true', 'Notify is on');
  await page.keyboard.press('Escape');
  // the page has read the inbox once: what stands at that first read is never told, so the question must come after it
  await until(async () => /need/.test((await page.locator('.view[aria-label="Inbox"] .inbox-count').textContent()) ?? ''), 'the inbox was read');
  const q = await cc.ask({ question: 'Which loss do we report first?', options: yesNo });
  await until(async () => (await told()).length === 1, 'the question is told');
  assert.deepEqual(await told(), ['Claude Code asks in vggt_any | Which loss do we report first?']);
  await cx.done('The second chapter is written.');
  await until(async () => (await told()).length === 2, 'things done is told');
  assert.equal((await told())[1], 'mdq: things done | The second chapter is written.');
  // a changed file of a worktree waits at once, and is told
  h.write('vggt_any', LATE, '# Late\n');
  await until(async () => (await told()).length === 3, 'the new file is told');
  assert.equal((await told())[2], 'Review changes/add-head/late.md | vggt_any · add-head · no agent marked it');
  // a worktree's code is told once for the worktree, not per file
  h.write('vggt_any', 'add-head:src/train.py', 'print(1)\n');
  await until(async () => (await told()).length === 4, 'the worktree\'s code is told');
  assert.equal((await told())[3], 'Code to review in vggt_any | add-head · 1 code file, in VS Code');
  h.write('vggt_any', 'add-head:src/loss.py', 'print(2)\n');
  await page.locator('.view[aria-label="Inbox"] .row[data-type="code"] .nm', { hasText: 'add-head · 2 code files' }).waitFor();
  // the holder marks the file it was told of: the inbox is read again, and nothing is told twice
  await cc.review(LATE);
  await page.locator(`.view[aria-label="Inbox"] .row[data-item="${LATE}"] .sub`, { hasText: 'by Claude Code' }).waitFor();
  assert.equal((await told()).length, 4, 'each once');
  // a click on each opens where it stands
  await click(0);
  await page.locator(`.view[aria-label="Question"] .qcard[data-id="${q.id}"]`).waitFor();
  await click(2);
  await page.locator(`.view.review[data-item="${LATE}"][data-ready]`).waitFor();
  await click(3);
  await page.locator('.wt-view[data-worktree="add-head"] .wt-head').waitFor();
  await click(1);
  await page.locator('.view[aria-label="Inbox"] .row.done-notice[data-project="mdq"]').waitFor();
  assert.equal(new URL(page.url()).hash, '#/inbox');
}));

test('what stood when the page was opened is not told', async () => {
  const q = await cc.ask({ question: 'Keep the outdoor split?', options: yesNo });
  await withPage(h, ['', undefined, notes] as const, async (o) => {
    const page = o.page;
    await page.locator(`.view[aria-label="Inbox"] .row-q[data-id="${q.id}"]`).waitFor();
    await page.locator('#settingsBtn').click();
    await page.locator('#settingsPop [role="switch"]').click();
    await until(async () => (await page.locator('#settingsPop [role="switch"]').getAttribute('aria-checked')) === 'true', 'Notify is on');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => (window as unknown as { __notes: Note[] }).__notes.length), 0);
  });
});
