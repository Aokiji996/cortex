// A comment made on a drawn diagram (src/diagram.ts, src/diagram-map.ts): a click on a node opens the page's own menu
// on that node's words in the diagram's source, of two nodes that say the same the one clicked; an edge's words, an
// edge without words (its statement), a subgraph's title, a message of a sequence diagram, and the ground for the whole
// diagram; a press that moves is no click. A comment's mark stands on the drawing: while it is written, after a reload,
// shown from its card and showing its card, and for a comment made on the source. What changed since the approval is
// marked on the drawing, what it holds no more is named under it. In a read-only view a click does nothing.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import type { Passage } from '../../src/types.ts';
import { closeChrome, doc, flat, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', WT = 'add-flow';
const FENCE = '```';
const V1 = `# The pipeline

It reads images, encodes them twice and trains a decoder.

${FENCE}mermaid
flowchart TD
  IN[Images] --> E1[Encoder]
  IN --> E2[Encoder]
  E1 -->|tokens| MIX{Merge}
  E2 -->|tokens| MIX
  subgraph LOOP [Training loop]
    DEC[Decoder] -- loss --> OPT[Optimizer]
  end
  MIX --> DEC
  OPT --> LOG[Log file]
  R1[Head] --> R2[Head]
${FENCE}

A paragraph between the two.

${FENCE}mermaid
sequenceDiagram
  participant W as Worker
  participant H as Hub
  W->>H: Ask for a task
  H-->>W: A task
  W->>H: Ask for a task
${FENCE}

The closing paragraph.
`;
/** The same, changed: an edge's words, a node's words, a node and its edge taken out, a node and its edge added, a
 *  message added. */
const V2 = V1.replace('E2 -->|tokens| MIX', 'E2 -->|features| MIX').replace('OPT[Optimizer]', 'OPT[AdamW optimizer]').replace('  OPT --> LOG[Log file]\n', '')
  .replace('  MIX --> DEC\n', '  MIX --> DEC\n  DEC --> CONF[Confidence]\n').replace('  H-->>W: A task\n', '  H-->>W: A task\n  W->>H: Report the result\n');
const ITEM = doc(WT, 'changes/add-flow/design.md'), CH = doc(WT, 'changes/add-flow/changed.md'), SPEC = doc('', 'specs/flow/spec.md'), NOTE = 'notes/flow.md';
const at = itemAt(P, ITEM);
const lineOf = (text: string, words: string, nth = 1) => { const lines = text.split('\n'); let k = 0; return lines.findIndex((l) => l.includes(words) && ++k === nth) + 1; };

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, SPEC, V1);
  h.fake.note(NOTE, V1);
  cc = await h.agent(P, WT, 'cc');
  await cc.review(h.write(P, ITEM, V1));
  await cc.review(h.write(P, CH, V1));
  await h.http('POST', `/v1/projects/${P}/approve`, { item: CH, hash: await h.hash(P, CH) });
  await cc.review(h.write(P, CH, V2));
});
after(async () => { await closeChrome(); await h.stop(); });

const stage = (page: Page, nth = 0) => page.locator('.doc-body .doc-diagram').nth(nth).locator('.doc-diagram-view');
const node = (page: Page, id: string) => stage(page).locator(`g.pele-node[data-id="${id}"]`);
const menu = (page: Page) => page.locator('.sel-menu[aria-label="The part of the diagram"]');
async function drawn(page: Page): Promise<void> {
  await stage(page).locator('svg g.pele-node').first().waitFor({ timeout: 15000 });
  await stage(page, 1).locator('svg g.pele-node').first().waitFor({ timeout: 15000 });
}
/** Where the composer says the comment points, and the words it quotes. */
const composing = async (page: Page) => ({ where: flat(await page.locator('.composer .cmt-where').textContent()), quote: flat(await page.locator('.composer .cmt-quote').textContent()) });
/** A click on a part opens the menu; Comment opens the composer on it. */
async function comment(page: Page, part: Locator | { x: number; y: number }): Promise<{ where: string; quote: string }> {
  if ('x' in part) await page.mouse.click(part.x, part.y); else await part.click();
  await menu(page).waitFor();
  assert.deepEqual((await menu(page).locator('button').allTextContents()).map(flat), ['Comment', 'Explain', 'Approve']);
  await menu(page).locator('button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').waitFor();
  return composing(page);
}
const add = async (page: Page, words: string) => { await page.locator('.composer textarea').fill(words); await page.locator('.composer button', { hasText: 'Add' }).click(); await page.locator('.composer').waitFor({ state: 'detached' }); };
const cancel = async (page: Page) => { await page.locator('.composer button', { hasText: 'Cancel' }).click(); await page.locator('.composer').waitFor({ state: 'detached' }); };
/** The middle of an edge's line, on the screen. */
const middle = (edge: Locator) => edge.locator('path.doc-diagram-hit').evaluate((p) => {
  const path = p as SVGPathElement, pt = path.getPointAtLength(path.getTotalLength() / 2), m = path.getScreenCTM()!;
  return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f };
});
const marked = (page: Page) => page.locator('.doc-diagram-view [data-comments], .doc-diagram-view[data-comments]').evaluateAll((els) => [...new Set(els.map((e) => `${e.getAttribute('data-id') ?? 'whole'}`))].sort());

test('a click on a node opens the page\'s menu on that node\'s words in the source: of two nodes that say the same, the one clicked', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await drawn(page);
  assert.equal(await page.locator('.doc-diagram > pre').first().isVisible(), false, 'the source is out of sight');
  // the second of two nodes that say "Encoder", written on another line than the first
  let said = await comment(page, node(page, 'E2'));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'IN --> E2')}`, quote: 'Encoder' });
  // while it is written, its node is marked on the drawing, and the other node is not
  await until(async () => (await marked(page)).join() === 'E2', 'the node being commented is marked');
  await add(page, 'Why a second encoder?');
  assert.deepEqual(await marked(page), ['E2']);
  // the second of two that say the same on one line: the passage names which
  said = await comment(page, node(page, 'R2'));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'R1[Head]')}`, quote: 'Head' });
  await add(page, 'Which head is this?');
  // a node of the first kind again: its own place
  said = await comment(page, node(page, 'E1'));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'E1[Encoder]')}`, quote: 'Encoder' });
  await add(page, 'And the first?');
  assert.deepEqual(await marked(page), ['E1', 'E2', 'R2']);
  assert.equal(await page.locator('.doc-diagram > pre').first().isVisible(), false, 'a comment on the drawing does not open the source');
  assert.equal(await page.locator('.cmt[data-draft]').count(), 3);

  await page.locator('button[data-act="send"]').click();
  await until(async () => (await h.item(P, ITEM))?.comments?.length === 3, 'the hub holds the three comments');
  const [second, head, first] = (await h.item(P, ITEM))!.comments!.map((c: { anchor: Passage }) => c.anchor) as [Passage, Passage, Passage];
  const line = lineOf(V1, 'R1[Head]');
  assert.deepEqual(second, { lines: [lineOf(V1, 'IN --> E2'), lineOf(V1, 'IN --> E2')], quote: 'Encoder', prefix: second.prefix, suffix: second.suffix });
  assert.deepEqual(head, { lines: [line, line], quote: 'Head', prefix: head.prefix, suffix: head.suffix, nth: 2 });
  assert.deepEqual(first, { lines: [lineOf(V1, 'E1[Encoder]'), lineOf(V1, 'E1[Encoder]')], quote: 'Encoder', prefix: first.prefix, suffix: first.suffix });
  assert.match(second.prefix ?? '', /IN --> E2\[$/, 'the surroundings are the source\'s');
  assert.match(head.prefix ?? '', /R1\[Head\] --> R2\[$/);
  assert.match(first.suffix ?? '', /^\] IN --> E2\[Encoder\]/);
}));

test('an edge\'s words, an edge without words, a subgraph, a message and the whole diagram are commented on by a click; a press that moves is none', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await drawn(page);
  // the words of the second of two edges that say "tokens"
  let said = await comment(page, stage(page).locator('g.pele-edge-label[data-id="L_E2_MIX_0"]'));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'E2 -->|tokens|')}`, quote: 'tokens' });
  await until(async () => (await marked(page)).join() === 'L_E2_MIX_0', 'the edge is marked, its line and its words');
  assert.equal(await stage(page).locator('[data-id="L_E2_MIX_0"][data-comments]').count(), 2);
  await cancel(page);
  assert.deepEqual(await marked(page), []);
  // an edge without words: its statement, the arrow with both ends
  said = await comment(page, await middle(stage(page).locator('g.pele-edge[data-id="L_MIX_DEC_0"]')));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'MIX --> DEC')}`, quote: 'MIX --> DEC' });
  await cancel(page);
  // the edge whose words stand inside its arrow
  said = await comment(page, stage(page).locator('g.pele-edge-label[data-id="L_DEC_OPT_0"]'));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'DEC[Decoder]')}`, quote: 'loss' });
  await cancel(page);
  // a subgraph, by its title
  said = await comment(page, stage(page).locator('[data-id="LOOP"] text').last());
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'subgraph')}`, quote: 'Training loop' });
  await cancel(page);
  // a sequence diagram: the second of two messages that say the same, and a participant
  said = await comment(page, stage(page, 1).locator('g.pele-edge-label').nth(2));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'Ask for a task', 2)}`, quote: 'Ask for a task' });
  await cancel(page);
  said = await comment(page, stage(page, 1).locator('g.pele-node[data-id="H"]').first());
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'participant H')}`, quote: 'Hub' });
  await cancel(page);

  // a press that moves before its release is no click: no menu
  await stage(page).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const box = (await node(page, 'IN').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 8, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.sel-menu').count(), 0);

  // the ground: the whole diagram, by its whole source
  const ground = (await stage(page).boundingBox())!;
  said = await comment(page, { x: ground.x + 12, y: ground.y + 12 });
  assert.equal(said.where, `Lines ${lineOf(V1, 'flowchart TD')}–${lineOf(V1, 'R1[Head]')}`);
  assert.match(said.quote, /^flowchart TD IN\[Images\] --> E1\[Encoder\]/);
  await add(page, 'Draw it left to right.');
  assert.deepEqual(await marked(page), ['whole'], 'the whole stage is marked, and no part');
  // a part of a diagram that carries a comment on the whole is still commented on by itself
  said = await comment(page, node(page, 'DEC'));
  assert.deepEqual(said, { where: `Line ${lineOf(V1, 'DEC[Decoder]')}`, quote: 'Decoder' });
  await until(async () => (await marked(page)).join() === 'DEC,whole', 'both stand on the drawing');
  await cancel(page);

  await page.locator('button[data-act="send"]').click();
  await until(async () => (await h.item(P, ITEM))?.comments?.length === 4, 'the hub holds the comment on the whole diagram too');
  const anchor = (await h.item(P, ITEM))!.comments!.at(-1).anchor;
  assert.deepEqual(anchor.lines, [lineOf(V1, 'flowchart TD'), lineOf(V1, 'R1[Head]')]);
  assert.match(anchor.quote, /^flowchart TD IN\[Images\].*R1\[Head\] --> R2\[Head\]$/);
}));

test('a comment\'s mark stands on the drawing: after a reload, shown from its card, and for a comment made on the source', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await drawn(page);
  await comment(page, node(page, 'DEC'));
  await add(page, 'Which decoder?');
  assert.deepEqual(await marked(page), ['DEC']);

  await page.reload();
  await drawn(page);
  await until(async () => (await marked(page)).join() === 'DEC', 'the node is marked again after a reload');
  // its card shows it on the drawing, scrolled into view
  await page.locator('.rv-doc .pane-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.locator('.cmt[data-draft]').first().click();
  await until(() => node(page, 'DEC').evaluate((el) => el.classList.contains('is-active')), 'the node is shown from the card');
  await until(async () => { const b = await node(page, 'DEC').boundingBox(); return !!b && b.y > 0 && b.y + b.height < 900; }, 'the diagram is scrolled into view');
  // the node says its comment to the pointer, and a click on it shows the card
  await node(page, 'DEC').hover();
  await until(async () => /Your comment, not sent: Which decoder\?/.test(await node(page, 'DEC').locator('title').textContent().catch(() => '') ?? ''), 'the node says its comment');
  await page.waitForTimeout(1600);                       // the card's own flash is over
  await node(page, 'DEC').click();
  await until(() => page.locator('.cmt[data-draft].is-active').count().then((n) => n === 1), 'the card is shown from the node');
  await menu(page).waitFor();
  await page.mouse.click(5, 5);

  // the source is one click away, and words selected in it are commented on as before
  const toggle = page.locator('.doc-diagram').first().locator('.doc-diagram-toggle');
  assert.equal(flat(await toggle.textContent()), 'Source');
  await toggle.click();
  assert.equal(flat(await page.locator('.doc-diagram > pre mark.hl[data-draft]').first().textContent()), 'Decoder', 'the comment is marked in the source');
  await selectWords(page, '.doc-diagram > pre', 'Optimizer');
  await page.locator('.sel-menu[aria-label="The selected text"] button', { hasText: 'Comment' }).click();
  assert.deepEqual(await composing(page), { where: `Line ${lineOf(V1, 'OPT[Optimizer]')}`, quote: 'Optimizer' });
  await add(page, 'Which optimizer?');
  // a whole statement selected in the source is the edge's
  await selectWords(page, '.doc-diagram > pre', 'MIX --> DEC');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await add(page, 'Is this edge needed?');
  await toggle.click();
  assert.equal(flat(await toggle.textContent()), 'Source');
  await until(async () => (await marked(page)).join() === 'DEC,L_MIX_DEC_0,OPT', `comments made on the source show on the drawing: ${await marked(page)}`);

  // a comment removed leaves the drawing
  await page.locator('.cmt[data-draft]', { hasText: 'Which decoder?' }).locator('button[data-act="remove"]').click();
  await until(async () => (await marked(page)).join() === 'L_MIX_DEC_0,OPT', 'the removed comment\'s mark is gone');
}));

test('what changed since the approval is marked on the drawing, and what it holds no more is named under it', () => withPage(h, [itemAt(P, CH)] as const, async (o) => {
  const page = o.page;
  await drawn(page);
  const changed = (n: number) => stage(page, n).locator('[data-changed]').evaluateAll((els) => [...new Set(els.map((e) => `${e.getAttribute('data-id')}:${e.getAttribute('data-changed')}`))].sort());
  await until(async () => (await changed(0)).length === 4, 'the parts that changed are marked');
  assert.deepEqual(await changed(0), ['CONF:added', 'L_DEC_CONF_0:added', 'L_E2_MIX_0:changed', 'OPT:changed']);
  const gone = page.locator('.doc-diagram').first().locator('.doc-diagram-gone');
  assert.equal(flat(await gone.textContent()), 'Removed: LOG “Log file”, OPT → LOG');
  assert.deepEqual(await changed(1), ['i2:changed'], 'the message added to the sequence diagram');
  assert.equal(await page.locator('.doc-diagram').nth(1).locator('.doc-diagram-gone').count(), 0);
  // the changed node is drawn in the colour of a change, and not once the changes are hidden
  const stroke = () => node(page, 'OPT').locator('rect').first().evaluate((el) => getComputedStyle(el).stroke);
  const warn = await page.evaluate(() => { const p = document.createElement('p'); p.style.color = 'var(--warn)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  assert.equal(await stroke(), warn);
  // in the source, one click away, the words that changed are marked
  const toggle = page.locator('.doc-diagram').first().locator('.doc-diagram-toggle');
  await toggle.click();
  assert.deepEqual((await page.locator('.doc-diagram').first().locator('pre ins.df').allTextContents()).map(flat).filter(Boolean).slice(0, 2), ['features', 'AdamW optimizer']);
  assert.ok((await page.locator('.doc-diagram').first().locator('pre del.df-x').allTextContents()).map(flat).includes('tokens'));
  await toggle.click();
  // a comment on a changed node: its place is the source's as it is now
  assert.deepEqual(await comment(page, node(page, 'OPT')), { where: `Line ${lineOf(V2, 'OPT[AdamW')}`, quote: 'AdamW optimizer' });
  await cancel(page);

  await page.keyboard.press('h');
  await until(async () => (await stroke()) !== warn, 'hidden with the changes');
  assert.equal(await gone.isVisible(), false);
}));

test('in a read-only view a click on a diagram does nothing', async () => {
  for (const address of [itemAt(P, SPEC), `#/vault/${encodeURIComponent(NOTE)}`]) {
    await withPage(h, [address] as const, async (o) => {
      const page = o.page;
      await page.locator('.review[data-ro] .doc-diagram-view svg g.pele-node').first().waitFor({ timeout: 15000 });
      const first = page.locator('.doc-diagram-view').first(), n = first.locator('g.pele-node[data-id="E2"]');
      await n.hover();
      await n.click();
      const box = (await first.boundingBox())!;
      await page.mouse.click(box.x + 12, box.y + 12);
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.sel-menu, .composer').count(), 0, address);
      assert.equal(await first.locator('.is-over, [data-comments]').count(), 0, address);
      assert.notEqual(await first.locator('svg').evaluate((el) => getComputedStyle(el).cursor), 'pointer', address);
      // the source is still one click away
      await page.locator('.doc-diagram-toggle').first().click();
      assert.equal(await page.locator('.doc-diagram > pre').first().isVisible(), true);
    });
  }
});
