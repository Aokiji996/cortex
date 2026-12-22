// The study graph of Math and Learn while the hub lists no project `library` (src/read/graph-study.tsx, graph-read.ts): it
// draws what the vault gives it, the vault's math chapters and topics, its lessons and its wiki, says plainly what is
// missing, asks the hub for nothing of the project, and says so too where the vault holds nothing.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, flat, Hub, withPage } from '../../harness.ts';

let hub: Hub, bare: Hub;
before(async () => {
  hub = await Hub.start();
  hub.fake.note('05-math/Projection.md', '# Projection\n\nAs the wiki says in [[overview]].\n');
  hub.fake.note('05-math/topics.md', '# Math topics\n\n- **Inverse Depth** \u2014 One over depth. (from [yang2024](y.md))\n');
  hub.fake.note('04-learn/index.md', '- [ ] [Basics](basics/index.md)\n');
  hub.fake.note('04-learn/basics/index.md', '# Basics\n\n- [x] [Vectors](01-vectors.md)\n');
  hub.fake.note('04-learn/basics/01-vectors.md', '# Vectors\n');
  hub.fake.note('05-wiki/index.md', '# 05-wiki\n');
  hub.fake.note('05-wiki/vggt/index.md', '# vggt\n');
  hub.fake.note('05-wiki/vggt/overview.md', '---\ntitle: VGGT ecosystem\ndescription: "The map."\nstale_after: 2099-01-01\n---\n\nSee [[Projection]].\n');
  hub.fake.note('05-wiki/glossary.md', '---\ntitle: Glossary\n---\n\nIn no area.\n');
  bare = await Hub.start();
});
after(async () => { await closeChrome(); await hub?.stop(); await bare?.stop(); });

type Drawn = { graph?: { quiet: boolean; now: { root: string; dots: { id: string; fade: number }[] } } };
const ids = async (page: Page, root: string): Promise<string[]> => {
  await page.waitForFunction((r) => { const g = (document.querySelector('.read-graph canvas') as Drawn | null)?.graph; return !!g && g.quiet && g.now.root === r; }, root);
  return page.evaluate(() => (document.querySelector('.read-graph canvas') as Drawn).graph!.now.dots.map((d) => d.id).sort());
};
const MISSING = 'The project library is not there: its merged math chapters and lessons are missing, and only what the vault holds is shown.';

for (const entry of ['math', 'learn'] as const) {
  test(`with no project library, ${entry === 'math' ? 'Math' : 'Learn'}'s graph draws what the vault holds and says what is missing`, () => withPage(hub, [`#/read/${entry}?view=graph`] as const, async (o) => {
    const page = o.page, asked: string[] = [];
    page.on('request', (r) => { asked.push(new URL(r.url()).pathname); });
    assert.deepEqual(await ids(page, ''), ['', 'chapter:Projection.md', 'learn/basics', 'learn/basics/01-vectors.md', 'topic:Inverse Depth', 'wiki/vggt', 'wiki:glossary.md', 'wiki:vggt/overview.md']);
    assert.equal(flat(await page.locator('.read-graph-note').textContent()), MISSING);
    await page.reload();
    await ids(page, '');
    assert.deepEqual(asked.filter((p) => p.startsWith('/v1/projects/library')), [], 'nothing is asked of a project that is not there');
  }));
}

test('the wiki has no node of its own: its area is a row of the top level, and a page in no area, named by the address, is lit on the root', () => withPage(hub, [`#/read/math?view=graph&at=${encodeURIComponent('wiki:glossary.md')}`] as const, async (o) => {
  const page = o.page;
  assert.ok(!(await ids(page, '')).includes('wiki'), 'no node Wiki');
  await page.waitForFunction(() => { const d = (document.querySelector('.read-graph canvas') as Drawn).graph!.now.dots; const f = (id: string) => d.find((x) => x.id === id)!.fade; return f('wiki:glossary.md') > 0.9 && f('wiki:vggt/overview.md') < 0.5; });
  assert.deepEqual(await page.locator('.read-tree a[data-branch]').evaluateAll((xs) => xs.map((x) => (x as HTMLElement).dataset.branch)), ['', 'learn/basics', 'wiki/vggt']);
  assert.equal(flat(await page.locator('.read-graph-legend button').first().textContent()), 'Folders, lessons and wiki areas 2');
}));

test('with no project library and nothing in the vault, the graph says both', () => withPage(bare, ['#/read/math?view=graph'] as const, async (o) => {
  const status = o.page.locator('.read-graph-page [role="status"]');
  await status.getByText('There is no math topic').waitFor();
  assert.equal(flat(await status.textContent()), `There is no math topic, no chapter, no lesson and no wiki page yet. ${MISSING}`);
}));
