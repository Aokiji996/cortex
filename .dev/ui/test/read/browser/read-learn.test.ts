// Learn (src/read/learn.tsx, learn-ask.tsx) on the page's stand-in hub: the lessons of the library project's merged
// docs (`openspec/learn`), a topic with its strip of four levels, its outline and its chapters; a chapter drawn, its
// source lines marked; the next level and Write this chapter each send the coordinator one line, shown as Asked for
// and as Being written once a worktree of the topic is there; a level in review in its worktree is In review; and Ask
// on a line of a finished chapter: one line with the file, the lines, the words quoted and the question, the box kept
// with what master typed when no coordinator is reached. No papers service is needed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, flat, Hub, selectWords, until, withPage } from '../../harness.ts';
import { AIM, AT, BANDS_POINTS, BANDS_TEXT, CHAPTERS, OUTLINE, ROOT_INDEX, TOPIC } from '../lesson.ts';

let h: Hub;
const put = (path: string, text: string) => h.write('library', `:openspec/${path}`, text);
before(async () => {
  h = await Hub.start();
  h.project('library');
  put('learn/index.md', ROOT_INDEX);
  put(`${AT}/goal.md`, AIM);
  put(`${AT}/index.md`, OUTLINE);
  put(`${AT}/01-sum-of-basis-functions.md`, CHAPTERS['01-sum-of-basis-functions.md']!);
  put(`${AT}/02-bands.md`, BANDS_POINTS);
  put('math/rendering/3D Gaussian Splatting.md', '# 3D Gaussian Splatting\n');
});
after(async () => { await closeChrome(); await h.stop(); });

const lines = () => h.fake.lines.map((l) => l.line);
const strip = (page: Page) => page.locator('.learn-strip li').evaluateAll((xs) => xs.map((x) => `${(x.textContent ?? '').replace(/\s+/g, ' ').trim()}|${x.getAttribute('data-state')}`));
const topicAt = `#/read/learn/learn/${TOPIC}`;

test('a topic: its strip, its outline and its chapters; the next level is one line for the coordinator', () => withPage(h, ['#/read/learn'] as const, async (o) => {
  const page = o.page;
  const tree = page.locator('.read-tree[data-tree="learn"]');
  await tree.locator(`a[data-branch="${AT}"]`).click();
  await page.locator('.learn-strip li').nth(3).waitFor();
  assert.equal(new URL(page.url()).hash, topicAt);
  assert.deepEqual(await strip(page), ['1 Aim Merged|written', '2 Outline Merged|written', '3 Points 2 of 5 approved|some', '4 Text not asked|none']);
  assert.equal(flat(await tree.locator(`a[data-branch="${AT}"] small`).textContent()), 'points · 2 of 5');
  assert.deepEqual(await page.locator('.learn-outline li [data-caption]').allTextContents(), ['Points', 'Points', 'No points yet', 'No points yet', 'No points yet']);
  assert.equal(await page.locator('.learn-head a[data-link="merged"]').getAttribute('href'), `#/p/library/i/${encodeURIComponent(`:openspec/${AT}/index.md`)}`);
  assert.equal(await page.locator('.learn-checkbox, [data-learnt]').count(), 0, 'no Learnt box: the boxes live in the vault');
  await page.locator('.learn-level-doc[data-level="outline"] .doc-body').getByText('Sum of basis functions').first().waitFor();

  // no coordinator: the button is off and says why
  const next = page.locator('.learn-head .learn-request');
  const button = next.locator('button[data-level]');
  assert.equal(flat(await button.textContent()), 'Next level: points of 3 more chapters');
  assert.equal(await button.isDisabled(), true);
  assert.equal(flat(await next.locator('[data-why]').textContent()).startsWith('No coordinator is named: a level cannot be asked from the page until one is.'), true);
  h.fake.coordinator('library', 'term-9');
  await until(async () => !(await button.isDisabled()), 'the button is on once a coordinator is named');
  await button.click();
  await next.locator('.pill[data-paper-state="asked"]').getByText('Asked for', { exact: true }).waitFor();
  assert.deepEqual(lines(), [`Read page · lesson ${TOPIC}: the points of every chapter that has none yet`]);
  assert.deepEqual((await strip(page))[2], '3 Points Asked for|asked');
  // a worktree of the topic: being written, by the type that holds it
  await h.agent('library', `learn-${TOPIC}`, 'cx');
  await next.locator('.pill[data-paper-state="reading"]').getByText('Being written, by cx', { exact: true }).waitFor();
  assert.equal(await next.locator('a[data-link="worktree"]').getAttribute('href'), `#/p/library/w/learn-${TOPIC}`);
  // a chapter's points wait in review in the worktree: its row says so
  h.write('library', `learn-${TOPIC}:openspec/${AT}/03-orthonormal.md`, CHAPTERS['03-orthonormal.md']!);
  await until(async () => (await page.locator('.learn-outline li [data-caption]').allTextContents())[2] === 'Points · In review', 'the third chapter waits in review');
  // the worktree is merged and gone: what the tab asked is forgotten
  put(`${AT}/03-orthonormal.md`, CHAPTERS['03-orthonormal.md']!);
  put(`${AT}/04-band-limit.md`, CHAPTERS['04-band-limit.md']!);
  put(`${AT}/05-colour-of-a-gaussian.md`, CHAPTERS['05-colour-of-a-gaussian.md']!);
  h.fake.removeWorktree('library', `learn-${TOPIC}`);
  h.fake.emit('items.changed', { project: 'library' });
  await page.locator('[data-next]').getByText('Every chapter has its points. Ask for a chapter\'s text on the chapter: Write this chapter.', { exact: true }).waitFor();
  assert.deepEqual((await strip(page))[2], '3 Points Approved|approved');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('cortex-ui-read-asked')), '{}');
}));

test('a chapter: its points and sources drawn; Write this chapter and an Ask on a line reach the coordinator', () => withPage(h, [`${topicAt}/02-bands.md`] as const, async (o) => {
  const page = o.page, doc = page.locator(`[data-learn-doc="${AT}/02-bands.md"]`);
  h.fake.coordinator('library', 'term-9');
  await doc.locator('h2').first().waitFor();
  assert.equal(flat(await page.locator('.learn-head .learn-stand').textContent()), 'Points');
  assert.equal(flat(await page.locator('[data-sources]').textContent()), '4 points, each with its source');
  assert.equal(await doc.locator('p.learn-source').count(), 4, 'every source line is marked');
  const before = lines().length;
  await page.locator('.learn-head button[data-level]').getByText('Write this chapter', { exact: true }).click();
  await page.locator('.learn-head .learn-request .pill').getByText('Asked for', { exact: true }).waitFor();
  assert.deepEqual(lines().slice(before), [`Read page · lesson ${TOPIC}: the text of the chapter 02-bands.md`]);

  // Ask on selected words: the box, then one line; with no coordinator reached the box stays with what was typed
  await selectWords(page, `[data-learn-doc="${AT}/02-bands.md"]`, '3DGS', 'band 3');
  await page.locator('.learn-sel-menu button[data-act="sel-ask"]').click();
  const box = page.locator('.learn-ask-box');
  await box.locator('textarea').fill('Why band 3 and not band 4?');
  h.fake.coordinators.delete('library');                 // the coordinator went away and the page was not told
  o.expect.push(/coordinator\/line$/);
  await box.locator('button[data-act="ask-send"]').click();
  await box.locator('[data-ask-error]').getByText(/^Not sent: no coordinator is reached\./).waitFor();
  assert.equal(await box.locator('textarea').inputValue(), 'Why band 3 and not band 4?', 'the box keeps what master typed');
  h.fake.coordinators.set('library', { terminal: 'term-9', since: h.fake.now() });
  await box.locator('button[data-act="ask-send"]').click();
  await box.waitFor({ state: 'hidden' });
  const asked = lines().at(-1)!;
  assert.match(asked, new RegExp(`^Read page · an Ask on openspec/${AT}/02-bands\\.md, lines \\d+-\\d+, on "3DGS stops at band 3": Why band 3 and not band 4\\?$`));
  assert.equal(flat(await page.locator('[data-questions-sent]').textContent()), '1 question sent to the coordinator · its answer comes back as a change of this chapter');

  // the answer comes back as the chapter's change in review: Learn leads there, and asks there
  h.write('library', `learn-${TOPIC}-02:openspec/${AT}/02-bands.md`, BANDS_TEXT);
  await page.locator('.learn-head a[data-link="review"]').waitFor();
  assert.equal(await page.locator('.learn-head a[data-link="review"]').getAttribute('href'), `#/p/library/i/${encodeURIComponent(`learn-${TOPIC}-02:openspec/${AT}/02-bands.md`)}`);
  assert.equal(flat(await page.locator('.learn-head .learn-stand').textContent()), 'Points · In review');
  await page.locator('[data-ask-off]').getByText('This chapter waits in review: ask there, with a comment on the line.').waitFor();
  assert.equal(await page.locator('[data-questions-sent]').count(), 0);
  h.fake.coordinator('library', '');
}));
