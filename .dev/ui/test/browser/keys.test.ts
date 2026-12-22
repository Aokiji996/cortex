// The page's keys: j and k through the items of a project that wait, worktree by worktree in each
// tree's order; [ and ] file by file through the tree the file shown lies in; the same keys from a
// project's page and from a worktree's page; a and r decide as the buttons do and open the next item
// waiting; s sends the feedback; the words a key says when it cannot act; the guards (a box, the
// composer, a modifier, a region being drawn, a key held down, a decision on its way, content
// changed since it was shown, master gone elsewhere); a question card's own keys; h, n and p on a
// LaTeX source; + - 0 1 on a PDF; u, up one level; the list of keys; a press an input method hid.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page, Route } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, unfoldDirs, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf, SAMPLE_TEX } from '../sample.ts';

let h: Hub, cc: StandIn;
const WT = 'add-head';
const NOTES = doc(WT, 'changes/add-head/notes.md'), PLAN = doc(WT, 'changes/add-head/plan.md'), PROPOSAL = doc(WT, 'changes/add-head/proposal.md');
const TEX = doc(WT, 'changes/add-head/paper/02-method.tex'), PDF = doc(WT, 'changes/add-head/paper/02-method.pdf');
const DASH = `${WT}:demo-dashboard`;
/** A document's name as the page says it: its path inside the openspec folder. */
const short = (item: string) => item.slice(item.indexOf(':') + 'openspec/'.length + 1);
const at = (project: string, item?: string) => item === undefined ? `#/p/${project}` : itemAt(project, item);
const hashOf = (page: Page) => page.evaluate(() => decodeURIComponent(location.hash));
const onItem = (page: Page, project: string, item: string) => until(async () => (await hashOf(page)) === decodeURIComponent(at(project, item)), `the page shows ${item}`);
const onPlace = (page: Page, place: string) => until(async () => (await hashOf(page)) === place, `the page is at ${place}`);
const ready = (page: Page, item: string) => page.locator(`.view.review[data-item="${item}"][data-ready]`).waitFor();
const toast = (page: Page, text: string) => page.locator('.toast', { hasText: text }).waitFor();
const PAGE_PDF = pdfOf([['Method', 'We train a depth network on the indoor split', 'with the scale-invariant loss [1].', 'The encoder is frozen for the first five epochs.']]);

/** A project of its own with one worktree and `n` docs in review, changes/d/01.md … : for the tests that decide. */
async function many(id: string, n: number): Promise<string[]> {
  h.project(id);
  const a = await h.agent(id, 'w', 'cc'), names: string[] = [];
  for (let i = 1; i <= n; i++) {
    const name = doc('w', `changes/d/${String(i).padStart(2, '0')}.md`);
    h.write(id, name, `# Doc ${i}\n\nThe text of doc ${i}.\n`);
    await a.review(name);
    names.push(name);
  }
  return names;
}

before(async () => {
  h = await Hub.start();
  h.project('depth');
  cc = await h.agent('depth', WT, 'cc');
  h.write('depth', NOTES, '# Notes\n\nApproved last week.\n');
  await cc.review(NOTES);
  await h.http('POST', '/v1/projects/depth/approve', { item: NOTES, hash: await h.hash('depth', NOTES) });
  h.write('depth', PLAN, '# Plan\n\nRun both losses.\n');
  await cc.review(PLAN);
  h.write('depth', PROPOSAL, '# Proposal\n\nTwo losses.\n');
  await cc.review(PROPOSAL);
  h.write('depth', TEX, SAMPLE_TEX);                     // the source first: the PDF beside it is the newer, and never waits by itself
  h.write('depth', PDF, PAGE_PDF);
  await cc.review(TEX);
  await cc.outer('demo-dashboard', 'http://127.0.0.1:1/dash');
  h.write('depth', `${WT}:src/loss.py`, '# loss\n');
  await cc.review('src/loss.py');
});
after(async () => { await closeChrome(); await h.stop(); });

test('j and k go to the next and previous item waiting, in the tree\'s order, around the ends; [ and ] go file by file and stop at the ends', () => withPage(h, [at('depth')] as const, async (o) => {
  const page = o.page;
  await unfoldDirs(page, 'depth', WT, 'changes', 'changes/add-head', 'changes/add-head/paper');      // the worktree's tree is read
  // the tree's order: changes/add-head/{proposal, notes (approved), plan}, paper/{02-method.pdf (not in review), 02-method.tex}, then the outer thing
  const steps: [string, string][] = [['j', PROPOSAL], ['j', PLAN], ['j', TEX], ['j', DASH], ['j', PROPOSAL], ['k', DASH], ['k', TEX]];
  for (const [k, want] of steps) { await page.keyboard.press(k); await onItem(page, 'depth', want); }
  await page.keyboard.press('[');
  await onItem(page, 'depth', PDF);
  await page.locator('.view.review[data-ro]').waitFor();
  await page.keyboard.press(']');
  await onItem(page, 'depth', TEX);
  await page.keyboard.press(']');
  await page.waitForTimeout(250);
  assert.equal(await hashOf(page), decodeURIComponent(at('depth', TEX)), '] stops at the last file');
  for (const want of [PDF, PLAN, NOTES, PROPOSAL]) { await page.keyboard.press('['); await onItem(page, 'depth', want); }
  await page.keyboard.press('[');
  await page.waitForTimeout(250);
  assert.equal(await hashOf(page), decodeURIComponent(at('depth', PROPOSAL)), '[ stops at the first file');
  await page.goto(`${h.url}/${at('depth', DASH)}`);
  await ready(page, DASH);
  await page.keyboard.press(']');
  await onItem(page, 'depth', PROPOSAL);
  assert.equal(await page.locator('.side .ft-code[data-worktree="add-head"]').count(), 1, 'the code row stands in the tree, and no key went to it');
}));

test('with several worktrees: j and k pass from one worktree to the next, [ and ] stay in the tree of the file shown; from a worktree\'s page and a project\'s page; u goes up level by level', async () => {
  const T = 'trees', SPEC = 'specs/data/data.md', MODEL = 'specs/model/model.md';
  const A1 = doc('a-first', 'changes/first/proposal.md'), A2 = doc('a-first', 'changes/first/design.md');
  const B1 = doc('b-second', 'changes/second/proposal.md'), B2 = doc('b-second', 'changes/second/tasks.md'), NOTE = doc('b-second', 'changes/second/findings/note.md');
  h.project(T);
  h.write(T, doc('', SPEC), '# Data\n\nThe splits.\n');
  h.write(T, doc('', MODEL), '# Model\n\nOne head.\n');
  const a = await h.agent(T, 'a-first', 'cc'), b = await h.agent(T, 'b-second', 'cx');
  for (const [holder, name] of [[a, A1], [a, A2], [b, B1], [b, B2]] as const) { h.write(T, name, `# ${short(name)}\n\nWords.\n`); await holder.review(name); }
  h.write(T, NOTE, '# A finding\n\nThe error fell by a third.\n');
  await withPage(h, [at(T)] as const, async (o) => {
    const page = o.page;
    await page.locator('.worktrees .wt-card[data-worktree="b-second"]').waitFor();
    // from the project's page: the first that waits; then worktree by worktree, by name, around the ends
    for (const [k, want] of [['j', A1], ['j', A2], ['j', B1], ['j', B2], ['j', A1], ['k', B2]] as const) { await page.keyboard.press(k); await onItem(page, T, want); }
    // ] walks the files of b-second's own tree, in review or not, and never leaves it
    await ready(page, B2);
    await until(async () => flat(await page.locator('.filenav-at').textContent().catch(() => '')) === '2 / 5', 'the worktree\'s tree is read: tasks.md is its second file of five');
    await page.keyboard.press(']');
    await onItem(page, T, NOTE);
    await ready(page, NOTE);
    assert.equal(flat(await page.locator('.review .pill.fact[data-fact="evidence"]').textContent()), 'Read, not decided on');
    await page.keyboard.press('a');
    await toast(page, `${short(NOTE)} is evidence: you read it and decide nothing on it.`);
    await page.keyboard.press(']');
    await onItem(page, T, doc('b-second', SPEC));
    await page.locator(`.view.review[data-item="${doc('b-second', SPEC)}"][data-ro][data-ready]`).waitFor();
    await page.keyboard.press('a');
    await toast(page, `${SPEC} is not in review: there is nothing to decide on.`);
    await page.keyboard.press(']');
    await onItem(page, T, doc('b-second', MODEL));
    await page.keyboard.press(']');
    await page.waitForTimeout(250);
    assert.equal(await hashOf(page), decodeURIComponent(at(T, doc('b-second', MODEL))), '] stops at the last file of the worktree');
    // u: a file to its worktree's page; there j and k open the worktree's first and last item waiting, ] and [ its first and last file
    const up = `#/p/${T}/w/b-second`;
    for (const [k, want] of [['j', B1], ['k', B2], [']', B1], ['[', doc('b-second', MODEL)]] as const) {
      await page.keyboard.press('u');
      await onPlace(page, up);
      await page.locator('.wt-view[data-worktree="b-second"] .wt-tree .ft-row').first().waitFor();
      await page.keyboard.press(k);
      await onItem(page, T, want);
    }
    // u again: the worktree to its project; there ] and [ open the first and the last file of the merged docs, read only
    await page.keyboard.press('u');
    await onPlace(page, up);
    await page.keyboard.press('u');
    await onPlace(page, `#/p/${T}`);
    await page.locator('.pv-tree .ft-row').first().waitFor({ state: 'attached' });      // the merged docs are read (their tree is drawn in a narrow window only)
    await page.keyboard.press(']');
    await onItem(page, T, doc('', SPEC));
    await page.locator('.view.review[data-ro] .crumb-wt[data-merged]').waitFor();
    await page.keyboard.press('u');
    await onPlace(page, `#/p/${T}`);
    await page.locator('.pv-tree .ft-row').first().waitFor({ state: 'attached' });
    await page.keyboard.press('[');
    await onItem(page, T, doc('', MODEL));
    // a worktree with nothing left to decide says so
    await h.http('POST', `/v1/projects/${T}/approve`, { items: [{ item: A1, hash: await h.hash(T, A1) }, { item: A2, hash: await h.hash(T, A2) }] });
    await page.goto(`${h.url}/#/p/${T}/w/a-first`);
    await page.locator('.wt-view[data-worktree="a-first"] [data-group="approved"] .row').nth(1).waitFor();
    await page.keyboard.press('j');
    await toast(page, 'Nothing of the worktree a-first is left to decide.');
    assert.equal(await hashOf(page), `#/p/${T}/w/a-first`);
  });
});

test('a approves and r rejects, each opening the next item waiting; after the last the page stays and says nothing is left; the Approve button still goes back', () => withPage(h, [] as const, async (o) => {
  const page = o.page, docs = await many('adv', 3);
  await page.goto(`${h.url}/${at('adv', docs[0])}`);
  await ready(page, docs[0]!);
  await page.keyboard.press('a');
  await toast(page, `${short(docs[0]!)} was approved: not sent yet.`);
  await onItem(page, 'adv', docs[1]!);
  await until(async () => (await h.item('adv', docs[0]!))?.state === 'approved', 'the hub holds the approval');
  await ready(page, docs[1]!);
  await page.keyboard.press('r');
  await onItem(page, 'adv', docs[2]!);
  assert.equal((await h.item('adv', docs[1]!))?.state, 'needs_review', 'the reject waits in the page for the Send');
  await ready(page, docs[2]!);
  await page.keyboard.press('a');
  await toast(page, `${short(docs[2]!)} was approved: not sent yet. Nothing is left to decide in adv.`);
  await until(async () => (await h.item('adv', docs[2]!))?.state === 'approved', 'the last approved');
  assert.equal(await hashOf(page), decodeURIComponent(at('adv', docs[2])), 'the page stays');
  await page.keyboard.press('s');
  await toast(page, 'Sent to adv: 1 reject, 2 approvals.');
  await until(async () => (await h.item('adv', docs[1]!))?.state === 'commented', 'the hub holds the reject');
  assert.deepEqual((await h.item('adv', docs[1]!)).comments.map((c: { text: string }) => c.text), ['rejected'], 'a comment with no words');
  await page.locator('.side .ft-file[data-path="changes/d/02.md"][data-mark="commented"]').waitFor();      // the page has read what the Send made of it
  await page.keyboard.press('j');
  await until(async () => flat(await page.locator('.toast .toast-words').textContent().catch(() => '')) === 'Nothing is left to decide in adv.', 'j with nothing waiting says so');
  assert.equal(await hashOf(page), decodeURIComponent(at('adv', docs[2])), 'and the page stays');
  const [one] = await many('btn', 2);
  await page.goto(`${h.url}/#/inbox`);
  await page.goto(`${h.url}/${at('btn', one)}`);
  await ready(page, one!);
  await page.locator('button[data-act="approve"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
}));

test('a on an approved item says so and sends nothing; on code a key says where it is reviewed; j on the only item left says so; r with unsent comments adds nothing and moves on; s sends the feedback once and the page stays', () => withPage(h, [at('depth', NOTES)] as const, async (o) => {
  const page = o.page, posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') posts.push(new URL(r.url()).pathname); });
  await ready(page, NOTES);
  await page.keyboard.press('a');
  await toast(page, `${short(NOTES)} is approved already.`);
  await page.keyboard.press('r');
  await toast(page, `${short(NOTES)} is approved: nothing waits to be rejected.`);
  assert.deepEqual(posts, [], 'nothing was sent');
  await page.keyboard.press('s');
  await toast(page, 'Sent to depth: 1 approval.');      // the approval made before the page opened was held for a Send
  posts.length = 0;
  await page.keyboard.press('s');
  await toast(page, 'Nothing waits to be sent in depth.');
  await page.goto(`${h.url}/${at('depth', `${WT}:src/loss.py`)}`);
  await page.locator('.empty', { hasText: 'Code is reviewed in VS Code' }).waitFor();
  for (const k of ['a', 'r', 'h']) {
    await page.keyboard.press(k);
    await until(async () => flat(await page.locator('.toast .toast-words').textContent().catch(() => '')) === 'Code is reviewed in VS Code.', `${k} on a code file says where it is reviewed`);
    await page.keyboard.press('s');                       // other words, so the next key's are seen to come anew
    await toast(page, 'Nothing waits to be sent in depth.');
  }
  assert.equal((await h.item('depth', `${WT}:src/loss.py`)).state, 'needs_review');
  assert.deepEqual(posts, [], 'nothing was sent');
  const [one] = await many('words', 1);
  await page.goto(`${h.url}/${at('words', one)}`);
  await ready(page, one!);
  await page.keyboard.press('j');
  await toast(page, `${short(one!)} is the only item left to decide in words.`);
  for (const words of ['First note.', 'Second note.']) {
    await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
    await page.locator('.composer textarea').fill(words);
    await page.locator('.composer button', { hasText: 'Add' }).click();
  }
  await page.locator('.cmt[data-draft]').nth(1).waitFor();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('r');
  await toast(page, `${short(one!)}: rejected · waits for Send. Nothing is left to decide in words.`);
  assert.equal(await page.locator('.cmt[data-draft]').count(), 2, 'nothing was added: the comments send it back');
  assert.deepEqual(posts, [], 'nothing was sent');
  await page.keyboard.press('s');
  await until(async () => (await h.item('words', one!))?.comments?.length === 2, 'the hub holds the round');
  assert.deepEqual(posts, ['/v1/projects/words/send'], 'one request for the round');
  assert.equal(await hashOf(page), decodeURIComponent(at('words', one)), 'the page stays');
}));

test('no key acts while master types, while a comment is being written, with Ctrl, Alt or Meta, or while a region is being drawn', () => withPage(h, [at('depth', PLAN)] as const, async (o) => {
  const page = o.page, posts: string[] = [], here = decodeURIComponent(at('depth', PLAN));
  page.on('request', (r) => { if (r.method() === 'POST') posts.push(r.url()); });
  await ready(page, PLAN);
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').pressSequentially('a r j k ?');
  assert.equal(await page.locator('.composer textarea').inputValue(), 'a r j k ?');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const k of ['j', 'a', '?', 'u']) await page.keyboard.press(k);
  await page.waitForTimeout(250);
  assert.equal(await hashOf(page), here, 'the composer open holds every key');
  assert.equal(await page.locator('.keys').count(), 0);
  await page.locator('.composer button', { hasText: 'Cancel' }).click();
  for (const k of ['Control+j', 'Alt+j', 'Meta+j', 'Alt+a', 'Control+u']) await page.keyboard.press(k);
  await page.waitForTimeout(250);
  assert.equal(await hashOf(page), here, 'a modifier holds every key');
  await page.goto(`${h.url}/${at('depth', TEX)}`);
  await page.locator('.rv-pdf .pdf-sheet canvas').first().waitFor();
  await page.locator('.pdf-mark').click();
  await page.locator('.pdf-pages[data-mark]').waitFor();
  for (const k of ['j', 'a', '?']) await page.keyboard.press(k);
  await page.waitForTimeout(250);
  assert.equal(await hashOf(page), decodeURIComponent(at('depth', TEX)), 'a region being drawn holds every key');
  assert.equal(await page.locator('.keys').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('.pdf-pages[data-mark]').waitFor({ state: 'detached' });
  assert.deepEqual(posts, [], 'nothing was sent');
  assert.equal((await h.item('depth', PLAN)).state, 'needs_review');
  assert.equal((await h.item('depth', TEX)).state, 'needs_review');
}));

test('in a question card its letters and numbers choose its options and no page key acts; Ctrl+Enter in its box answers', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  const q = await cc.ask({ question: 'Which datasets?', options: ['NYU', 'ScanNet', 'Replica'].map((label) => ({ label, detail: label })), choose: 'several', least: 1, most: 3 });
  await page.goto(`${h.url}/#/q/${q.id}`);
  const card = page.locator(`.qcard[data-id="${q.id}"]`), opt = (l: RegExp) => card.getByRole('checkbox', { name: l });
  await card.locator('.qcard-text').click();
  await page.keyboard.press('b');
  assert.equal(await opt(/ScanNet/).getAttribute('aria-checked'), 'true');
  await page.keyboard.press('a');
  assert.equal(await opt(/NYU/).getAttribute('aria-checked'), 'true');
  await page.keyboard.press('2');
  assert.equal(await opt(/ScanNet/).getAttribute('aria-checked'), 'false');
  await page.keyboard.press('j');
  await page.keyboard.press('u');
  assert.equal(await hashOf(page), `#/q/${q.id}`, 'the place stays');
  assert.equal((await h.items('depth')).filter((x) => x.state === 'approved').length, 1, 'nothing more was approved');
  await card.locator('textarea').fill('indoor only');
  await card.locator('textarea').press('Control+Enter');
  await toast(page, 'The answer was sent.');
  // the answer went at once, to the holder of the worktree the question was asked from
  assert.deepEqual((await cc.read()).answers.map((x: { options: string[]; text: string }) => [x.options, x.text]), [[['A'], 'indoor only']]);
}));

test('a held down for two seconds approves one; while a decision is on its way a and r send nothing more, then the page moves on once', () => withPage(h, [] as const, async (o) => {
  const page = o.page, docs = await many('held', 8), approvals: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/approve')) approvals.push(r.postDataJSON().item); });
  await page.goto(`${h.url}/${at('held', docs[0])}`);
  await ready(page, docs[0]!);
  const end = Date.now() + 2000;
  while (Date.now() < end) { await page.keyboard.down('a'); await page.waitForTimeout(30); }
  await page.keyboard.up('a');
  await onItem(page, 'held', docs[1]!);
  await page.waitForTimeout(300);
  assert.deepEqual(approvals, [docs[0]], 'one approval');
  assert.equal(await hashOf(page), decodeURIComponent(at('held', docs[1])));
  await ready(page, docs[1]!);
  const heldBack: Route[] = [];
  await page.route('**/approve', (r) => { heldBack.push(r); });
  await page.keyboard.press('a');
  await until(() => heldBack.length === 1, 'the approval is on its way');
  await page.keyboard.press('r');
  await page.keyboard.press('a');
  await page.waitForTimeout(300);
  assert.equal(heldBack.length, 1, 'nothing more went');
  assert.deepEqual(approvals, [docs[0], docs[1]]);
  await heldBack[0]!.continue();
  await page.unroute('**/approve');
  await onItem(page, 'held', docs[2]!);
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), decodeURIComponent(at('held', docs[2])), 'moved on once');
  const states = (await h.items('held')).map((x) => x.state);
  assert.deepEqual(states.filter((s) => s !== 'needs_review').length, 2);
}));

test('a decision by key on content that changed behind the page is refused as the button\'s is, and the page stays; after a reload a approves', () => withPage(h, [] as const, async (o) => {
  const page = o.page, docs = await many('bound', 2), heldBack: Route[] = [];
  o.expect.push(/\/approve$/);
  await page.goto(`${h.url}/${at('bound', docs[0])}`);
  await ready(page, docs[0]!);
  const files = /\/v1\/projects\/bound\/file\?/;
  await page.route(files, (r) => { if (r.request().method() === 'HEAD') heldBack.push(r); else void r.continue(); });
  h.write('bound', docs[0]!, '# Doc 1\n\nRewritten behind the page.\n');
  await page.keyboard.press('a');
  await page.locator('.refused.bar', { hasText: 'The file changed since it was shown' }).waitFor();
  assert.equal((await h.item('bound', docs[0]!)).state, 'needs_review', 'the hub holds no approval');
  assert.equal(await hashOf(page), decodeURIComponent(at('bound', docs[0])), 'the page stays');
  await page.unroute(files);
  for (const r of heldBack) await r.continue();
  await page.locator('.line-stale button', { hasText: 'Reload' }).click({ timeout: 1500 }).catch(() => undefined);      // or it reloads by itself
  await page.locator('.review .doc-body', { hasText: 'Rewritten behind the page.' }).waitFor();
  await page.keyboard.press('a');
  await onItem(page, 'bound', docs[1]!);
  assert.equal((await h.item('bound', docs[0]!)).state, 'approved');
}));

test('after a decision by key the page does not move on when master went elsewhere meanwhile', () => withPage(h, [] as const, async (o) => {
  const page = o.page, docs = await many('elsewhere', 3), heldBack: Route[] = [];
  await page.goto(`${h.url}/${at('elsewhere', docs[0])}`);
  await ready(page, docs[0]!);
  await page.route('**/approve', (r) => { heldBack.push(r); });
  await page.keyboard.press('a');
  await until(() => heldBack.length === 1, 'the approval is on its way');
  await page.evaluate((to) => { location.hash = to; }, at('elsewhere', docs[2]));
  await ready(page, docs[2]!);
  await heldBack[0]!.continue();
  await page.unroute('**/approve');
  await toast(page, `${short(docs[0]!)} was approved: not sent yet.`);
  await page.waitForTimeout(300);
  assert.equal(await hashOf(page), decodeURIComponent(at('elsewhere', docs[2])), 'master stays where he went');
  assert.equal((await h.item('elsewhere', docs[0]!)).state, 'approved');
}));

test('h hides and shows the diff of a LaTeX source, kept over a reload and on another item; n from hidden shows it and goes to the first change; p wraps; on a doc never approved h says why', () => withPage(h, [] as const, async (o) => {
  const page = o.page, SRC = doc('paper', 'changes/paper/02-method.tex'), NEW = doc('paper', 'changes/paper/new.md');
  h.project('diffs');
  const a = await h.agent('diffs', 'paper', 'cc');
  h.write('diffs', SRC, SAMPLE_TEX);
  h.write('diffs', doc('paper', 'changes/paper/02-method.pdf'), PAGE_PDF);
  await a.review(SRC);
  await h.http('POST', '/v1/projects/diffs/approve', { item: SRC, hash: await h.hash('diffs', SRC), compiled: 'none' });
  h.write('diffs', SRC, SAMPLE_TEX.replace('% the method in one paragraph\n', '').replace('five epochs', 'ten epochs'));
  await a.review(SRC);
  o.expect.push(/compiled=1&base=1/);                    // approved with no PDF beside it: none was kept
  h.write('diffs', NEW, '# New\n');
  await a.review(NEW);
  await page.goto(`${h.url}/${at('diffs', SRC)}`);
  const btn = page.locator('.diffbox button[data-act="diff"]'), review = page.locator('.view.review'), dfn = page.locator('.diffbox .dfn');
  await btn.waitFor();
  await page.keyboard.press('h');
  assert.equal(await btn.getAttribute('aria-pressed'), 'false');
  assert.equal(await review.getAttribute('data-diff'), 'off');
  await page.reload();
  await btn.waitFor();
  assert.equal(await review.getAttribute('data-diff'), 'off', 'kept over a reload');
  await page.keyboard.press('h');
  assert.equal(await review.getAttribute('data-diff'), 'on');
  await page.keyboard.press('h');
  assert.equal(await review.getAttribute('data-diff'), 'off');
  await page.keyboard.press('n');
  assert.equal(await review.getAttribute('data-diff'), 'on', 'n shows the changes');
  await until(async () => (await page.locator('.rv-src .df-cur').count()) > 0, 'the first change is current');
  assert.equal(flat(await dfn.textContent()), '1 of 2 changes');
  await page.keyboard.press('p');
  await until(async () => flat(await dfn.textContent()) === '2 of 2 changes', `p from the first goes to the last (${flat(await dfn.textContent())})`);
  await page.keyboard.press('h');
  await page.goto(`${h.url}/${at('diffs', NEW)}`);
  await page.locator('.diffbox[data-state="first"]').waitFor();
  assert.equal(await review.getAttribute('data-diff'), 'off', 'hidden on another item too');
  await page.keyboard.press('h');
  await toast(page, `${short(NEW)} was never approved: there is no earlier version to compare it with.`);
  assert.equal(await review.getAttribute('data-diff'), 'off', 'nothing flipped');
}));

test('+ - 0 1 zoom the PDF of a pdf item and of a LaTeX source: in, out, the width, 100%', () => withPage(h, [] as const, async (o) => {
  const page = o.page, MAIN = doc('paper', 'changes/paper/main.pdf');
  h.project('zoom');
  const a = await h.agent('zoom', 'paper', 'cc');
  h.write('zoom', MAIN, PAGE_PDF);
  await a.review(MAIN);
  const pct = async () => Number(/(\d+)%/.exec(flat(await page.locator('.pdf-pct').textContent()))![1]);
  for (const where of [at('zoom', MAIN), at('depth', TEX)]) {
    await page.goto(`${h.url}/${where}`);
    await page.locator('.pdf-sheet canvas').first().waitFor();
    const fit = page.locator('.pdf-zoom button', { hasText: 'Fit' });
    assert.equal(await fit.getAttribute('aria-pressed'), 'true');
    const was = await pct();
    await page.keyboard.press('+');
    await until(async () => (await pct()) > was, '+ zooms in');
    assert.equal(await fit.getAttribute('aria-pressed'), 'false');
    const up = await pct();
    await page.keyboard.press('-');
    await until(async () => (await pct()) < up, '- zooms out');
    await page.keyboard.press('1');
    await until(async () => (await pct()) === 100, '1 is 100%');
    await page.keyboard.press('0');
    await until(async () => (await fit.getAttribute('aria-pressed')) === 'true', '0 fits the width');
  }
}));

test('u goes up: an item to its worktree, the worktree to its project, the project to the inbox; on the inbox it says so', () => withPage(h, [at('depth', PLAN)] as const, async (o) => {
  const page = o.page;
  await ready(page, PLAN);
  await page.keyboard.press('u');
  await onPlace(page, `#/p/depth/w/${WT}`);
  await page.locator(`.wt-view[data-worktree="${WT}"] .wt-head`).waitFor();
  await page.keyboard.press('u');
  await onPlace(page, '#/p/depth');
  await page.keyboard.press('u');
  await onPlace(page, '#/inbox');
  await page.keyboard.press('u');
  await toast(page, 'The inbox is the top of the page.');
}));

test('? opens the list naming every key; j does nothing while it is open; Esc closes it; the settings\' Keys row opens it; a click outside closes it', () => withPage(h, [at('depth')] as const, async (o) => {
  const page = o.page, list = page.locator('.keys[role="dialog"]');
  await page.locator('.view[aria-label="Project depth"] .worktrees .wt-card').first().waitFor();
  await page.keyboard.press('?');
  await list.waitFor();
  assert.deepEqual(await list.locator('dt kbd').allTextContents(),
    ['a', 'r', 's', 'Alt+A', 'Alt+E', 'j / k', '] / [', 'h', 'n / p', 'f', 'i', '+ / −', '0', '1', 'l', 'u', '?', 'Esc', 'Ctrl+Enter', 'A B… 1–9']);
  // the rows of the moving keys say what they do among worktrees
  const said = async (keys: string) => flat(await list.locator('dl > div', { has: page.locator('kbd', { hasText: new RegExp(`^${keys.replace(/[[\]/]/g, '\\$&')}$`) }) }).locator('dd').textContent());
  assert.equal(await said('j / k'), 'The next / previous item of this project that waits for you; from a worktree’s page, the worktree’s first / last');
  assert.equal(await said('] / ['), 'The next / previous file of the tree the file shown lies in');
  assert.equal(await said('u'), 'Up one level: a file to its worktree, a worktree to its project, a project to the inbox');
  await page.keyboard.press('j');
  await page.waitForTimeout(250);
  assert.equal(await hashOf(page), '#/p/depth', 'j does nothing while the list is open');
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsPop button[data-act="keys"]').click();
  await list.waitFor();
  await page.locator('.topbar .brand').click();
  await list.waitFor({ state: 'detached' });
}));

test('under an input method\'s Chinese mode a press read by its place moves; in the composer it moves nothing', () => withPage(h, [at('depth')] as const, async (o) => {
  const page = o.page;
  await page.locator('.view[aria-label="Project depth"] [data-group="needs_review"] .row').first().waitFor();
  const ime = (sel: string, code: string) => page.evaluate(([s, c]) => {
    const ev = new KeyboardEvent('keydown', { key: 'Process', code: c, bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'keyCode', { get: () => 229 });
    document.querySelector(s!)!.dispatchEvent(ev);
  }, [sel, code] as const);
  await ime('body', 'KeyJ');
  await onItem(page, 'depth', PROPOSAL);
  await ready(page, PROPOSAL);
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await ime('.composer textarea', 'KeyJ');
  await page.waitForTimeout(250);
  assert.equal(await hashOf(page), decodeURIComponent(at('depth', PROPOSAL)), 'it moves nothing');
  assert.equal(await page.locator('.composer textarea').inputValue(), '', 'it types nothing');
}));
