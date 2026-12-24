// `problem N`: how many questions of a project wait for master's answer, said where master reads the
// project, by one soft pill in the warning colour. With no question no chip; an agent asks while
// master reads a doc and the head and the project's row say `problem 1`, then `problem 2`; another
// project's question changes nothing here; the chip opens the first question; an answer goes at
// once, with no Send, and the chip counts down and goes. It ends the crumb, before the head's other
// pills, in a doc read only, on the project's page, a worktree's page and a folder's pictures. A
// question belongs to the worktree it was asked from: that worktree's row of the side menu, its card
// on the project's page and its own page count its questions alone, before the row's ring, and the
// rings keep their column. Short of room in a head it is the same pill with the question mark and
// its number, and pushes no button out.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, w: StandIn, t: StandIn, k: StandIn;
const P = 'vggt_any';
const PLAN = doc('add-head', 'changes/add-head/plan.md'), TUNE = doc('tune-loss', 'changes/tune-loss/proposal.md'), SPEC = doc('', 'specs/method/spec.md');
const opts = (...labels: string[]) => labels.map((label) => ({ label, detail: `Choosing ${label}.` }));
/** A question asked by a worktree's holder. */
const ask = (who: StandIn, question: string) => who.ask({ question, options: opts('Yes', 'No') });
const answerElsewhere = (id: number) => h.http('POST', `/v1/questions/${id}/answer`, { options: ['A'] });

const row = (project: string) => `.side .proj-item[data-project="${project}"]`;
/** A worktree's row of the side menu, under its project. */
const wtRow = (worktree: string) => `.side .proj-branch[data-project="${P}"] .ft-wt[data-worktree="${worktree}"]`;
const HEAD = '.view.review .titlerow .problem';
/** What a chip says: the words its pill shows, its title and where it leads; null when it is not drawn. */
const chip = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => {
  const x = els[0];
  return x ? { text: (x.querySelector('.pb-pill')?.textContent ?? '').replace(/\s+/g, ' ').trim(), title: x.getAttribute('title'), label: x.getAttribute('aria-label'), href: x.getAttribute('href') } : null;
});
/** A chip's form: `words` (`problem 2`, and no icon) or `short` (the question mark and the number); what it counts. */
const form = (page: Page, sel: string) => page.locator(sel).evaluate((x) => {
  const pill = x.querySelector('.pb-pill')!, text = (pill.textContent ?? '').trim(), icon = pill.querySelectorAll('svg.ic').length, n = x.getAttribute('data-problems')!;
  const is = x.hasAttribute('data-short') ? (icon === 1 && text === n ? 'short' : 'broken') : (icon === 0 && text === `problem ${n}` ? 'words' : 'broken');
  return { is, n: Number(n), pills: x.querySelectorAll('.pb-pill').length };
});
const reads = (page: Page, sel: string, text: string) => until(async () => (await chip(page, sel))?.text === text, `${sel} reads ${text}`);
/** The words of a chip that counts a project's questions, or with `worktree` those asked from that worktree. */
const said = (n: number, worktree = '') => `${n} question${n === 1 ? '' : 's'} of ${P}${worktree ? ` from ${worktree}` : ''} wait${n === 1 ? 's' : ''} for your answer`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.project('mdq');
  h.write(P, SPEC, '# Method\n\nDepth is hard.\n');
  h.write(P, PLAN, '# The plan\n\nThe encoder is trained on indoor scenes first.\n');
  h.write(P, TUNE, '# Tune the loss\n\nL1 first.\n');
  w = await h.agent(P, 'add-head', 'cc');
  t = await h.agent(P, 'tune-loss', 'cx');
  k = await h.agent('mdq', 'notes', 'cc');
  await w.review(PLAN);
  await t.review(TUNE);
});
after(async () => { await closeChrome(); await h.stop(); });

test('no question, no chip; asked while master reads a doc: the head, the project\'s row and the worktree\'s row say problem 1, then problem 2; the chip opens the first; answered, it counts down and goes', () => withPage(h, [itemAt(P, PLAN)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  await until(async () => flat(await page.locator(`${row(P)} .need`).textContent().catch(() => '')) === '2', 'the inbox was read: the two docs wait');
  await page.locator(wtRow('tune-loss')).waitFor();
  assert.equal(await page.locator('.problem').count(), 0, 'no question: no chip anywhere');

  // an agent asks while the doc is read: the head, the project's row and its worktree's row say it, without a reload
  const q1 = await ask(w, 'Which loss do we report first?');
  await reads(page, HEAD, 'problem 1');
  assert.deepEqual(await chip(page, HEAD), { text: 'problem 1', title: said(1), label: said(1), href: `#/q/${q1.id}` });
  assert.deepEqual(await chip(page, `${row(P)} .problem`), { text: 'problem 1', title: said(1), label: said(1), href: `#/q/${q1.id}` });
  assert.deepEqual(await chip(page, `${wtRow('add-head')} .problem`), { text: 'problem 1', title: said(1, 'add-head'), label: said(1, 'add-head'), href: `#/q/${q1.id}` });
  assert.equal(await page.locator(`${wtRow('tune-loss')} .problem`).count(), 0, 'the other worktree asked nothing');
  // in the head it ends the crumb, after the file's name and before the state; in the rows it stands after the name,
  // before the count of what waits, which stays what it was
  assert.deepEqual(await page.locator('.view.review .titlerow').evaluate((r) => {
    const crumb = r.querySelector('.crumb')!, kids = [...crumb.children];
    return { last: kids.at(-1)!.className, before: kids.at(-2)!.className, next: crumb.nextElementSibling!.className, inPath: !!crumb.querySelector('.crumb-item .problem, .crumb-link .problem') };
  }), { last: 'problem', before: 'crumb-item', next: 'pill state', inPath: false });
  assert.deepEqual(await page.locator(row(P)).evaluate((r) => [...r.children].map((x) => x.className.split(' ')[0])), ['proj-fold', 'proj-open', 'problem', 'need']);
  assert.deepEqual(await page.locator(wtRow('add-head')).evaluate((r) => [...r.children].map((x) => x.className.split(' ')[0])), ['ft-fold', 'ft-open', 'wt-holder', 'problem', 'wait']);
  assert.equal(flat(await page.locator(`${row(P)} .need`).textContent()), '3', 'the count of things waiting counts the docs and the question');
  assert.equal(flat(await page.locator(`${wtRow('add-head')} .wait`).textContent()), '1', 'the worktree\'s ring counts its items, as before');
  // one soft pill, the same in the head and in the rows: a tint of the theme's warning colour under words of that
  // colour deepened with the ink; the row's as high as the count beside it, the head's as the state's pill
  const look = await page.evaluate(([rowSel, wtSel, headSel]) => {
    const probe = document.createElement('i');
    probe.style.cssText = 'color:color-mix(in srgb,var(--warn) 70%,var(--ink));background:color-mix(in srgb,var(--warn) 16%,transparent)';
    document.body.append(probe);
    const want = { ink: getComputedStyle(probe).color, ground: getComputedStyle(probe).backgroundColor };
    probe.remove();
    const of = (sel: string) => { const p = document.querySelector(`${sel} .pb-pill`)!, cs = getComputedStyle(p); return { ink: cs.color, ground: cs.backgroundColor, round: parseFloat(cs.borderTopLeftRadius) >= p.getBoundingClientRect().height / 2, h: Math.round(p.getBoundingClientRect().height) }; };
    const high = (sel: string) => Math.round(document.querySelector(sel)!.getBoundingClientRect().height);
    return { want, row: of(`${rowSel} .problem`), wt: of(`${wtSel} .problem`), head: of(headSel), need: high(`${rowSel} .need`), ring: high(`${wtSel} .wait`), state: high('.view.review .titlerow .pill.state') };
  }, [row(P), wtRow('add-head'), HEAD] as const);
  for (const where of ['row', 'wt', 'head'] as const) assert.deepEqual({ ink: look[where].ink, ground: look[where].ground, round: look[where].round }, { ...look.want, round: true }, where);
  assert.equal(look.row.h, look.need, 'in the project\'s row, as high as the count of what waits');
  assert.equal(look.wt.h, look.ring, 'in the worktree\'s row, as high as its ring');
  assert.equal(look.head.h, look.state, 'in the head, as high as the state\'s pill');
  assert.deepEqual([await form(page, HEAD), await form(page, `${row(P)} .problem`), await form(page, `${wtRow('add-head')} .problem`)], [{ is: 'words', n: 1, pills: 1 }, { is: 'words', n: 1, pills: 1 }, { is: 'words', n: 1, pills: 1 }]);

  // a second question, from the other worktree: problem 2 for the project, still leading to the first; each worktree's row counts its own
  const q2 = await ask(t, 'Do we keep the outdoor split?');
  await reads(page, HEAD, 'problem 2');
  assert.deepEqual(await chip(page, HEAD), { text: 'problem 2', title: said(2), label: said(2), href: `#/q/${q1.id}` });
  assert.deepEqual(await chip(page, `${row(P)} .problem`), { text: 'problem 2', title: said(2), label: said(2), href: `#/q/${q1.id}` });
  assert.deepEqual(await chip(page, `${wtRow('add-head')} .problem`), { text: 'problem 1', title: said(1, 'add-head'), label: said(1, 'add-head'), href: `#/q/${q1.id}` });
  assert.deepEqual(await chip(page, `${wtRow('tune-loss')} .problem`), { text: 'problem 1', title: said(1, 'tune-loss'), label: said(1, 'tune-loss'), href: `#/q/${q2.id}` });

  // another project's question changes nothing here, and is said on its own row
  const other = await ask(k, 'Merge the notes?');
  await reads(page, `${row('mdq')} .problem`, 'problem 1');
  assert.equal((await chip(page, `${row('mdq')} .problem`))!.href, `#/q/${other.id}`);
  assert.equal((await chip(page, HEAD))!.text, 'problem 2');
  assert.equal((await chip(page, `${row(P)} .problem`))!.text, 'problem 2');

  // the chip opens the first question; its answer goes at once, with no Send: the chip counts down
  await page.locator(HEAD).click();
  const card = page.locator(`.qcard[data-id="${q1.id}"]`);
  await card.waitFor();
  assert.equal(new URL(page.url()).hash, `#/q/${q1.id}`);
  await card.getByRole('radio', { name: /Yes/ }).click();
  await card.getByRole('button', { name: 'Answer' }).click();
  await page.locator('.empty-box h1', { hasText: 'Answered already' }).waitFor();
  await reads(page, `${row(P)} .problem`, 'problem 1');
  assert.equal((await chip(page, `${row(P)} .problem`))!.href, `#/q/${q2.id}`, 'the next one is the first now');
  await page.locator(`${wtRow('add-head')} .problem`).waitFor({ state: 'detached' });
  assert.equal(await page.locator('.topbar .send-btn').isDisabled(), true, 'nothing waits for the Send: the answer went at the press');
  assert.ok(!(await h.inbox()).some((x) => x.type === 'question' && x.question.id === q1.id), 'the hub holds the answer');
  // back at the doc, the head says the one that is left
  await page.goBack();
  await page.locator('.review[data-ready]').waitFor();
  await reads(page, HEAD, 'problem 1');
  assert.equal((await chip(page, HEAD))!.href, `#/q/${q2.id}`);

  // the last one answered elsewhere: the chip goes, live; the other project's stays
  await answerElsewhere(q2.id);
  await page.locator(HEAD).waitFor({ state: 'detached' });
  await page.locator(`${row(P)} .problem`).waitFor({ state: 'detached' });
  await page.locator(`${wtRow('tune-loss')} .problem`).waitFor({ state: 'detached' });
  assert.equal((await chip(page, `${row('mdq')} .problem`))!.text, 'problem 1');
  assert.equal(flat(await page.locator(`${row(P)} .need`).textContent()), '2');
  await answerElsewhere(other.id);
  await page.locator('.problem').first().waitFor({ state: 'detached' });
  await w.read(); await t.read(); await k.read();
}));

test('the chip ends the crumb in the head of a doc read only, of the project\'s page and of a folder\'s pictures; a worktree\'s page counts that worktree\'s questions alone', () => withPage(h, [itemAt(P, SPEC)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ro][data-ready]').waitFor();
  assert.equal(await page.locator('.problem').count(), 0);
  const q = await ask(w, 'Which venue?');
  const want = { text: 'problem 1', title: said(1), label: said(1), href: `#/q/${q.id}` };
  await reads(page, '.view.review[data-ro] .titlerow .crumb > .problem:last-child', 'problem 1');
  assert.equal(await page.locator('.view.review[data-ro] .titlerow .crumb + .pill.state').count(), 1, 'before "Not in review"');
  assert.deepEqual(await chip(page, '.view.review[data-ro] .titlerow .problem'), want);
  await page.goto(`${h.url}/#/p/${P}`);
  await reads(page, `.view[aria-label="Project ${P}"] .titlerow .crumb > b + .problem:last-child`, 'problem 1');
  assert.deepEqual(await chip(page, `.view[aria-label="Project ${P}"] .titlerow .problem`), want);
  assert.equal(flat(await page.locator(`.view[aria-label="Project ${P}"] [data-group="questions"] .list-head`).textContent()), 'Questions · 1', 'its questions are listed below as before');
  // the pictures of a folder: the project's count, also in a worktree that asked nothing
  await page.goto(`${h.url}/#/p/${P}/g/${encodeURIComponent('tune-loss:changes/tune-loss')}`);
  await reads(page, '.grid-view[data-worktree="tune-loss"] .titlerow .crumb > b + .problem:last-child', 'problem 1');
  assert.deepEqual(await chip(page, '.grid-view .titlerow .problem'), want);
  // a worktree's own page counts the questions asked from it: one for add-head, none for tune-loss
  await page.goto(`${h.url}/#/p/${P}/w/add-head`);
  await reads(page, '.wt-view[data-worktree="add-head"] .titlerow .crumb > b + .problem:last-child', 'problem 1');
  assert.deepEqual(await chip(page, '.wt-view .titlerow .problem'), { ...want, title: said(1, 'add-head'), label: said(1, 'add-head') });
  assert.equal(await page.locator('.wt-view .titlerow .problem').getAttribute('data-worktree'), 'add-head');
  await page.goto(`${h.url}/#/p/${P}/w/tune-loss`);
  await page.locator('.wt-view[data-worktree="tune-loss"] .wt-head').waitFor();
  await reads(page, `${row(P)} .problem`, 'problem 1');
  assert.equal(await page.locator('.wt-view .titlerow .problem').count(), 0, 'tune-loss asked nothing');
  const own = await ask(t, 'Huber or L1?');
  await reads(page, '.wt-view[data-worktree="tune-loss"] .titlerow .problem', 'problem 1');
  assert.deepEqual(await chip(page, '.wt-view .titlerow .problem'), { text: 'problem 1', title: said(1, 'tune-loss'), label: said(1, 'tune-loss'), href: `#/q/${own.id}` });
  assert.deepEqual(await chip(page, `${row(P)} .problem`), { text: 'problem 2', title: said(2), label: said(2), href: `#/q/${q.id}` }, 'the project\'s row holds both');
  // the inbox and the top bar count as they did, and carry no chip
  await page.goto(`${h.url}/#/inbox`);
  await page.locator('.view[aria-label="Inbox"] .inbox-sec[data-sec="questions"]').waitFor();
  assert.equal(await page.locator('.topbar .problem, .view[aria-label="Inbox"] .problem, .side .needs-link .problem').count(), 0);
  assert.equal(flat(await page.locator('.inbox-count').textContent()), '4 things need you');
  assert.equal(flat(await page.locator('.side .needs-link .need').textContent()), '4');
  for (const x of [q, own]) await answerElsewhere(x.id);
  await page.locator('.problem').first().waitFor({ state: 'detached' });
  await w.read(); await t.read();
}));

test('it stands on the row of the worktree a question was asked from, and on that worktree\'s card of the project\'s page: before the row\'s ring, never inside another link, the rings in one column; it goes when answered', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page, tree = `.side .proj-branch[data-project="${P}"]`;
  const card = (worktree: string) => `.view[aria-label="Project ${P}"] .wt-card[data-worktree="${worktree}"]`;
  h.write(P, doc('plain', 'changes/plain/proposal.md'), '# Nobody asks here\n');      // a row with a ring and no question
  await page.locator(`${wtRow('plain')} .wait`).waitFor();
  assert.equal(await page.locator('.side .problem').count(), 0);
  // two asked from add-head, one from tune-loss
  const first = await ask(w, 'Which venue?'), second = await ask(t, 'Which crop size?'), third = await ask(w, 'Start it now?');
  await reads(page, `${row(P)} .problem`, 'problem 3');
  assert.equal((await chip(page, `${row(P)} .problem`))!.href, `#/q/${first.id}`, 'the project\'s row holds all, the oldest first');
  assert.deepEqual(await chip(page, `${wtRow('add-head')} .problem`), { text: 'problem 2', title: said(2, 'add-head'), label: said(2, 'add-head'), href: `#/q/${first.id}` });
  assert.deepEqual(await chip(page, `${wtRow('tune-loss')} .problem`), { text: 'problem 1', title: said(1, 'tune-loss'), label: said(1, 'tune-loss'), href: `#/q/${second.id}` });
  assert.deepEqual(await page.locator(`${tree} .ft-wt .problem`).evaluateAll((els) => els.map((x) => x.getAttribute('data-worktree'))), ['add-head', 'tune-loss'], 'no other worktree');
  assert.equal(await page.locator(`${tree} a .problem, ${tree} button .problem`).count(), 0, 'never inside another link or a button');
  // the chip stands before the ring; the rings keep their one column, with a chip before them or none
  assert.deepEqual(await page.locator(wtRow('add-head')).evaluate((r) => [...r.children].map((x) => x.className.split(' ')[0])), ['ft-fold', 'ft-open', 'wt-holder', 'problem', 'wait']);
  assert.deepEqual(await page.locator(wtRow('plain')).evaluate((r) => [...r.children].map((x) => x.className.split(' ')[0])), ['ft-fold', 'ft-open', 'wt-holder', 'wait']);
  assert.equal(flat(await page.locator(`${wtRow('add-head')} > .wait`).textContent()), '1', 'the ring counts as it did');
  const rings = await page.locator(`${tree} .ft-wt > .wait`).evaluateAll((els) => els.map((x) => Math.round(x.getBoundingClientRect().right * 2) / 2));
  assert.equal(rings.length, 3, 'add-head, plain and tune-loss');
  assert.deepEqual(rings, [rings[0], rings[0], rings[0]], 'one column: a ring ends where the others end, with a chip before it or none');
  assert.deepEqual([await form(page, `${wtRow('add-head')} .problem`), await form(page, `${wtRow('tune-loss')} .problem`), await form(page, `${row(P)} .problem`)],
    [{ is: 'words', n: 2, pills: 1 }, { is: 'words', n: 1, pills: 1 }, { is: 'words', n: 3, pills: 1 }]);
  // the project's page says the same on each worktree's card, after its name
  assert.deepEqual(await chip(page, `${card('add-head')} .problem`), { text: 'problem 2', title: said(2, 'add-head'), label: said(2, 'add-head'), href: `#/q/${first.id}` });
  assert.deepEqual(await chip(page, `${card('tune-loss')} .problem`), { text: 'problem 1', title: said(1, 'tune-loss'), label: said(1, 'tune-loss'), href: `#/q/${second.id}` });
  assert.equal(await page.locator(`${card('plain')} .problem`).count(), 0);
  assert.deepEqual(await page.locator(`${card('add-head')} .wt-card-head`).evaluate((r) => [...r.children].map((x) => x.className.split(' ')[0])), ['kind-icon', 'row-open', 'problem']);
  // a worktree whose name leaves the row no room: the name wraps, whole; the chip stays whole inside the row, on the name's first line, before the ring
  const LONG = 'calibrate-the-fisheye-rig-again-with-the-new-board';
  h.write(P, doc(LONG, `changes/${LONG}/proposal.md`), '# Calibrate\n');
  const long = await ask(await h.agent(P, LONG, 'cx'), 'Which board?');
  await reads(page, `${wtRow(LONG)} .problem`, 'problem 1');
  assert.deepEqual(await form(page, `${wtRow(LONG)} .problem`), { is: 'words', n: 1, pills: 1 });
  assert.deepEqual(await page.locator(wtRow(LONG)).evaluate((r) => {
    const box = r.getBoundingClientRect(), pill = r.querySelector('.problem .pb-pill')!.getBoundingClientRect(), ring = r.querySelector(':scope > .wait')!.getBoundingClientRect(), name = r.querySelector<HTMLElement>('.nm')!;
    const mid = (b: DOMRect) => Math.round((b.top + b.height / 2 - box.top) * 2) / 2;
    return { cut: name.scrollWidth > name.clientWidth, lines: Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight)) > 1,
      chipIn: pill.left >= box.left && pill.right <= ring.left, ringIn: ring.right <= box.right, first: [mid(pill), mid(ring)].map((x) => x - parseFloat(getComputedStyle(r).getPropertyValue('--fl')) / 2), scrolls: r.scrollWidth > r.clientWidth };
  }), { cut: false, lines: true, chipIn: true, ringIn: true, first: [0, 0], scrolls: false }, 'the chip and the ring in the middle of the name\'s first line');
  assert.equal((await page.locator(`${tree} .ft-wt > .wait`).evaluateAll((els) => new Set(els.map((x) => Math.round(x.getBoundingClientRect().right * 2) / 2)).size)), 1, 'its ring stands in the column of the others');
  assert.deepEqual(await form(page, `${row(P)} .problem`), { is: 'words', n: 4, pills: 1 }, 'the project\'s row keeps the words');
  await answerElsewhere(long.id);
  await page.locator(`${wtRow(LONG)} .problem`).waitFor({ state: 'detached' });
  // the row's chip opens the first question of its worktree
  await page.locator(`${wtRow('tune-loss')} .problem`).click();
  await page.locator(`.qcard[data-id="${second.id}"]`).waitFor();
  await page.goBack();
  await page.locator(`${wtRow('tune-loss')} .problem`).waitFor();
  // answered: the rows and the cards say it no more, the project's row counts down
  await answerElsewhere(second.id);
  await page.locator(`${wtRow('tune-loss')} .problem`).waitFor({ state: 'detached' });
  await page.locator(`${card('tune-loss')} .problem`).waitFor({ state: 'detached' });
  await reads(page, `${row(P)} .problem`, 'problem 2');
  await answerElsewhere(first.id);
  await reads(page, `${wtRow('add-head')} .problem`, 'problem 1');
  assert.equal((await chip(page, `${wtRow('add-head')} .problem`))!.href, `#/q/${third.id}`, 'the next one of the worktree is its first now');
  await answerElsewhere(third.id);
  await page.locator(`${row(P)} .problem`).waitFor({ state: 'detached' });
  assert.equal(await page.locator('.problem').count(), 0);
  await w.read(); await t.read();
}));

test('short of room in a head the crumb wraps: the project, the worktree, the folder and the file\'s name stay whole, the chip keeps its words, and what does not fit beside the crumb stands on a line under it, no button pushed out; in a medium window the head is one line and the chip is its number', () => withPage(h, [itemAt(P, PLAN), { width: 1600, height: 700 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  const q = await ask(w, 'Which loss do we report first?');
  await reads(page, HEAD, 'problem 1');
  const seen = () => page.locator('.view.review .titlerow').evaluate((rowEl) => {
    const q1 = (sel: string) => rowEl.querySelector<HTMLElement>(sel)!;
    // a part of the crumb is whole when none of its boxes is cut or leaves the crumb
    const crumbEl = q1('.crumb'), crumb = crumbEl.getBoundingClientRect();
    const whole = (el: HTMLElement) => [...el.getClientRects()].every((b) => b.left >= crumb.left - 0.5 && b.right <= crumb.right + 0.5) && getComputedStyle(el).textOverflow !== 'ellipsis';
    const c = q1('.problem'), pill = c.querySelector<HTMLElement>('.pb-pill')!, box = pill.getBoundingClientRect(), state = q1('.pill.state').getBoundingClientRect();
    const buttons = [...rowEl.querySelectorAll<HTMLElement>('button')].filter((b) => b.offsetParent), back = buttons[0]!.getBoundingClientRect(), last = buttons.at(-1)!.getBoundingClientRect();
    const text = (pill.textContent ?? '').trim(), icons = pill.querySelectorAll('svg.ic').length;
    return {
      word: !c.hasAttribute('data-short') && text === 'problem 1' && icons === 0,
      // the pill, whole: in the crumb's end, with its number
      number: box.left >= crumb.left - 0.5 && box.right <= crumb.right + 0.5 && (box.right <= state.left || box.bottom <= state.top),
      folder: whole(q1('.crumb-dir')), project: whole(q1('.crumb-link:not(.crumb-wt)')), worktree: whole(q1('.crumb-wt')), name: whole(q1('.crumb-name')),
      lines: Math.round((crumb.height - parseFloat(getComputedStyle(crumbEl).paddingTop) - parseFloat(getComputedStyle(crumbEl).paddingBottom)) / parseFloat(getComputedStyle(crumbEl).lineHeight)),
      // Back stands on the crumb's first line, wherever the crumb ends
      backAt: Math.round((back.top + back.height / 2 - rowEl.getBoundingClientRect().top) * 2) / 2, firstLine: parseFloat(getComputedStyle(crumbEl).paddingTop) + parseFloat(getComputedStyle(crumbEl).lineHeight) / 2,
      backBeside: back.right <= crumb.left && back.top < crumb.top + 30,
      scrolls: rowEl.scrollWidth > rowEl.clientWidth, lastButtonIn: last.right <= rowEl.getBoundingClientRect().right + 0.5, title: c.getAttribute('title'),
    };
  });
  const all = { word: true, number: true, folder: true, project: true, worktree: true, name: true, scrolls: false, lastButtonIn: true, backBeside: true };
  const wide = await seen();
  assert.deepEqual({ word: wide.word, number: wide.number, folder: wide.folder, project: wide.project, worktree: wide.worktree, name: wide.name, scrolls: wide.scrolls, lastButtonIn: wide.lastButtonIn, backBeside: wide.backBeside }, all, 'with room, all of it');
  assert.equal(wide.lines, 1, 'on one line');
  assert.equal(wide.backAt, wide.firstLine, 'Back in the middle of the crumb\'s line');
  // the window narrows: at every width all of it is whole; in one line the chip is the question mark and its number
  let got = wide;
  for (const width of [1400, 1250, 1150, 1000, 860, 700]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
    got = await seen();
    assert.deepEqual({ word: got.word, number: got.number, folder: got.folder, project: got.project, worktree: got.worktree, name: got.name, scrolls: got.scrolls, lastButtonIn: got.lastButtonIn, backBeside: width > 820 ? got.backBeside : true },
      { ...all, word: width >= 840 }, `at ${width} px`);
    if (width < 840) assert.ok((await page.locator('.titlerow').boundingBox())!.height < 60, `at ${width} px the head is one line`);
    if (width > 820) assert.equal(got.backAt, got.firstLine, `at ${width} px Back stands on the crumb's first line`);
  }
  // a phone's window: the head is the file's name, and the file's own view says all of it, whole
  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator('.titlerow .ph-name').click();
  const own = await page.locator('.ph-file .crumb').evaluate((el) => {
    const box = el.getBoundingClientRect(), all = [...el.querySelectorAll<HTMLElement>('.crumb-link, .crumb-dir, .crumb-name, .problem')];
    return { n: all.length, wraps: box.height > 2 * parseFloat(getComputedStyle(el).lineHeight), whole: all.every((x) => [...x.getClientRects()].every((b) => b.left >= box.left - 0.5 && b.right <= box.right + 0.5) && getComputedStyle(x).textOverflow !== 'ellipsis') };
  });
  assert.deepEqual(own, { n: 5, wraps: true, whole: true });
  await page.setViewportSize({ width: 700, height: 700 });
  await page.locator('.titlerow .problem').waitFor();
  await until(async () => (await form(page, HEAD)).is === 'short', 'in one line the chip is its number');
  assert.deepEqual(await form(page, HEAD), { is: 'short', n: 1, pills: 1 });
  assert.equal(got.title, said(1));
  assert.equal(await page.locator(HEAD).getAttribute('aria-label'), said(1), 'what it says is still told');
  await answerElsewhere(q.id);
  await page.locator(HEAD).waitFor({ state: 'detached' });
  await w.read();
}));
