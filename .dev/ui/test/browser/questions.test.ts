// Questions: a worktree's holder asks, and the row and the card say the worktree and the agent's
// type; one or several with the least and the most, master's own words, what the line says goes,
// the reason the answer cannot go yet, the answer kept until it is sent, the answer kept by the hub
// until the holder reads it, and the hub's words when the question was answered elsewhere.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, flat, Hub, until, withPage, type Answer, type StandIn } from '../harness.ts';

let h: Hub, w: StandIn;
const opts = (...labels: string[]) => labels.map((label) => ({ label, detail: `Choosing ${label}.` }));
/** The answer the holder reads for a question: `{question, asked, options, labels, text}`. */
const answerOf = (read: Answer, id: number) => {
  const a = (read.answers as { question: number; options: string[]; labels: string[]; text: string }[]).find((x) => x.question === id);
  return a ? { options: a.options, labels: a.labels, text: a.text } : null;
};

before(async () => {
  h = await Hub.start();
  h.project('demo');
  w = await h.agent('demo', 'add-head', 'cc');
});
after(async () => { await closeChrome(); await h.stop(); });

const card = (id: number) => `.qcard[data-id="${id}"]`;

test('choose one: the row unfolds into the question; a second click moves the choice; the line says what goes; the holder reads the answer', () => withPage(h, [] as const, async (o) => {
  const q = await w.ask({ question: 'Which loss do we report first?', context: 'Both runs are done.', options: opts('L1', 'L2') });
  const row = o.page.locator(`.row-q[data-id="${q.id}"]`);
  await row.waitFor();
  assert.match(flat(await row.locator('.sub').textContent()), /^demo · add-head · Claude Code asks · Choose one · /);
  await row.locator('button.row').click();
  const c = o.page.locator(card(q.id));
  assert.equal(flat(await c.locator('.who').textContent()), 'demo / add-head · Claude Code');
  assert.equal(flat(await c.locator('.qcard-text').textContent()), 'Which loss do we report first?');
  assert.equal(flat(await c.locator('.qcard-context').textContent()), 'Both runs are done.');
  assert.equal(flat(await c.locator('.opts-how').textContent()), 'Choose one');
  const answer = c.getByRole('button', { name: 'Answer' });
  assert.equal(await answer.isDisabled(), true);
  assert.equal(flat(await c.locator('.qcard-why').textContent()), 'Choose an option or type your answer.');
  await c.getByRole('radio', { name: /L1/ }).click();
  await c.getByRole('radio', { name: /L2/ }).click();
  assert.equal(await c.getByRole('radio', { name: /L1/ }).getAttribute('aria-checked'), 'false');
  assert.equal(await c.getByRole('radio', { name: /L2/ }).getAttribute('aria-checked'), 'true');
  await c.locator('textarea').fill('only indoors');
  assert.equal(flat(await c.locator('.qcard-answer').textContent()), 'Your answer: B — L2, with your note: only indoors');
  await answer.click();
  await row.waitFor({ state: 'detached' });
  // the answer went at once, with no Send: the hub keeps it for the worktree's holder until its read
  assert.ok(!(await h.inbox()).some((e) => e.type === 'question' && e.question.id === q.id), 'the question waits no more');
  assert.equal((await h.worktrees('demo')).find((x) => x.name === 'add-head').unread, 1, 'the answer is not read yet');
  assert.deepEqual(answerOf(await w.read(), q.id), { options: ['B'], labels: ['L2'], text: 'only indoors' });
  assert.equal((await h.worktrees('demo')).find((x) => x.name === 'add-head').unread, 0);
}));

test('several, 1 to 2: Answer is greyed with the reason at 0 and at 3, and goes at 2', () => withPage(h, [] as const, async (o) => {
  const q = await w.ask({ question: 'Which datasets?', options: opts('NYU', 'ScanNet', 'Replica'), choose: 'several', least: 1, most: 2 });
  await o.page.goto(`${h.url}/#/q/${q.id}`);
  const c = o.page.locator(card(q.id));
  await c.waitFor();
  assert.equal(flat(await c.locator('.opts-how').textContent()), 'Choose 1 to 2 · 0 chosen');
  const answer = c.getByRole('button', { name: 'Answer' });
  assert.equal(await answer.isDisabled(), true);
  for (const l of ['NYU', 'ScanNet', 'Replica']) await c.getByRole('checkbox', { name: new RegExp(l) }).click();
  assert.equal(await answer.isDisabled(), true);
  assert.equal(flat(await c.locator('.qcard-why').textContent()), 'Choose at most 2: 3 are chosen.');
  await c.getByRole('checkbox', { name: /ScanNet/ }).click();
  assert.equal(await answer.isDisabled(), false);
  assert.equal(flat(await c.locator('.qcard-answer').textContent()), 'Your answer: A and C');
  await answer.click();
  await o.page.locator('.empty-box h1', { hasText: 'Answered already' }).waitFor();
  assert.deepEqual(answerOf(await w.read(), q.id), { options: ['A', 'C'], labels: ['NYU', 'Replica'], text: '' });
}));

test('master\'s own words alone are an answer', () => withPage(h, [] as const, async (o) => {
  const q = await w.ask({ question: 'Go on?', options: opts('Yes', 'No') });
  await o.page.goto(`${h.url}/#/q/${q.id}`);
  const c = o.page.locator(card(q.id));
  await c.locator('textarea').fill('wait for the second run');
  assert.equal(flat(await c.locator('.qcard-answer').textContent()), 'Your answer, in your own words: wait for the second run');
  await c.getByRole('button', { name: 'Answer' }).click();
  await o.page.locator('.empty-box h1', { hasText: 'Answered already' }).waitFor();
  assert.deepEqual(answerOf(await w.read(), q.id), { options: [], labels: [], text: 'wait for the second run' });
}));

test('the answer being written is kept over a reload until it is sent', () => withPage(h, [] as const, async (o) => {
  const q = await w.ask({ question: 'Which split?', options: opts('Indoor', 'All') });
  await o.page.goto(`${h.url}/#/q/${q.id}`);
  const c = o.page.locator(card(q.id));
  await c.getByRole('radio', { name: /All/ }).click();
  await c.locator('textarea').fill('and report both');
  await o.page.reload();
  await o.page.locator('.app[data-conn="live"]').waitFor();
  await c.waitFor();
  assert.equal(await c.getByRole('radio', { name: /All/ }).getAttribute('aria-checked'), 'true');
  assert.equal(await c.locator('textarea').inputValue(), 'and report both');
  await c.getByRole('button', { name: 'Answer' }).click();
  await o.page.locator('.empty-box h1', { hasText: 'Answered already' }).waitFor();
  assert.equal(await o.page.evaluate(() => localStorage.getItem('hub-ui-drafts')), '{}', 'nothing is kept once it was sent');
  assert.deepEqual(answerOf(await w.read(), q.id), { options: ['B'], labels: ['All'], text: 'and report both' });
}));

test('a question answered elsewhere leaves the page live', () => withPage(h, [] as const, async (o) => {
  const q = await w.ask({ question: 'Merge now?', options: opts('Yes', 'No') });
  const row = o.page.locator(`.row-q[data-id="${q.id}"]`);
  await row.waitFor();
  await h.http('POST', `/v1/questions/${q.id}/answer`, { options: ['A'] });
  await row.waitFor({ state: 'detached' });
  await w.read();
}));

test('answered twice: the hub\'s words are shown', () => withPage(h, [] as const, async (o) => {
  const q = await w.ask({ question: 'Which seed?', options: opts('0', '1') });
  await o.page.goto(`${h.url}/#/q/${q.id}`);
  const c = o.page.locator(card(q.id));
  await c.getByRole('radio', { name: /^A/ }).click();
  // the answer from elsewhere lands just before the page's own
  await o.page.route(`${h.url}/v1/questions/${q.id}/answer`, async (r) => {
    await h.http('POST', `/v1/questions/${q.id}/answer`, { options: ['B'] });
    await r.continue();
  });
  o.expect.push(new RegExp(`/v1/questions/${q.id}/answer$`));
  await c.getByRole('button', { name: 'Answer' }).click();
  const toast = o.page.locator('.toast-err');
  await toast.waitFor();
  assert.match(flat(await toast.textContent()), new RegExp(`^Answered already: question ${q.id} was answered `));
  await until(async () => (await o.page.locator('.empty-box h1', { hasText: 'Answered already' }).count()) === 1, 'the question no longer waits');
  assert.deepEqual(answerOf(await w.read(), q.id), { options: ['B'], labels: ['1'], text: '' }, 'the first answer stands');
}));
