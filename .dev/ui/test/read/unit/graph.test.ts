// The graphs of the Library, and of Math and Learn as one, without a page: what they hold (src/read/graph-data.ts), the part of one seen
// from a node, and where its nodes stand (src/read/graph-layout.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chapterLinks, libraryGraph, LOOSE, mathFiles, parseTopics, sameSubject, shortTitle, sourcesOf, studyGraph, type LessonSource, type Study } from '../../../src/read/graph-data.ts';
import { cut, lay, searchGraph, sizeOf, tick, under, type Graph } from '../../../src/read/graph-layout.ts';
import { buildOutline } from '../../../src/read/learn-outline.ts';
import type { Collection, DocsTree, Paper } from '../../../src/read/types.ts';

const paper = (key: string, more: Partial<Paper> = {}): Paper => ({ key, citekey: `${key.toLowerCase()}2024`, type: 'journalArticle', title: `Paper ${key}`, authors: ['Ann Ode'], year: '2024', date: '2024', venue: '', doi: '', arxiv: '', url: '',
  collections: [], added: '', pdf: '', reads: 0, read: null, watch: null, status: 'no read', ...more });
const coll = (key: string, name: string, parent = ''): Collection => ({ key, name, path: name, parent, items: 0, total: 0 });
const file = (path: string, size = 1) => ({ path, size, modified_at: 't' });
const tones = (g: Graph) => Object.fromEntries([...g.nodes.values()].map((n) => [n.id, n.tone]));
const size = { w: 900, h: 700 };
const study = (more: Partial<Study>): Study => ({ chapters: [], topics: [], project: null, vault: null, papers: [], ...more });

const COLLS = [coll('CV', 'CV'), coll('GEO', 'geometry', 'CV'), coll('ROB', 'Robotics')];
const PAPERS = [paper('A', { collections: ['CV'], pdf: 'PDFA0001', status: 'finished' }), paper('B', { collections: ['GEO', 'ROB'], status: 'reading' }), paper('C', { collections: ['GEO'] }), paper('D', { collections: ['GONE'] })];

test('the Library: collections by their papers at every level, a paper of two in both, one of none in a collection of its own', () => {
  const g = libraryGraph(COLLS, PAPERS, new URLSearchParams('view=graph'));
  const all = under(g);
  assert.deepEqual([...all].map(([k, v]) => [k, v.size]), [['', 4], ['CV', 3], ['GEO', 2], ['ROB', 1], [LOOSE, 1]]);
  assert.deepEqual([g.nodes.get('A')!.tone, g.nodes.get('B')!.tone, g.nodes.get('C')!.tone], ['done', 'under', 'none']);
  assert.equal(g.nodes.get('A')!.href, '#/read/library/A?view=graph');
  assert.equal(g.nodes.get('A')!.aside, 'zotero://open-pdf/library/items/PDFA0001');
  assert.equal(g.nodes.get('C')!.aside, 'zotero://select/library/items/C');
  const top = cut(g, '');
  assert.equal(top.parent, null);
  assert.deepEqual(top.leaves.find((l) => l.id === 'B')!.homes, ['GEO', 'ROB']);
  const cv = cut(g, 'CV');
  assert.equal(cv.parent, '', 'the way back from a collection at the top is the top');
  assert.deepEqual([cv.hubs.map((h) => h.id), cv.leaves.map((l) => l.id).sort()], [['CV', 'GEO'], ['A', 'B', 'C']]);
  assert.deepEqual(cv.leaves.find((l) => l.id === 'B')!.homes, ['GEO'], 'a collection that is not shown holds nothing here');
  assert.equal(cut(g, 'GEO').parent, 'CV');
  const one = cut(g, 'CV', false);
  assert.deepEqual([one.hubs.map((h) => [h.id, h.total]), one.leaves.map((l) => l.id)], [[['CV', 3], ['GEO', 2]], ['A']], 'one level: its own papers, and the collections under it by their size');
  assert.equal(cut(g, 'NOWHERE').root, '', 'a place that is not there is the top');
});

test('the search finds by title, author, year and collection', () => {
  const g = libraryGraph(COLLS, PAPERS);
  assert.equal(searchGraph(g, '  '), null);
  assert.deepEqual([...searchGraph(g, 'paper ode 2024')!].sort(), ['A', 'B', 'C', 'D']);
  assert.deepEqual([...searchGraph(g, 'geom')!], ['GEO']);
  assert.equal(searchGraph(g, 'nothing here')!.size, 0);
});

test('the layout: every node once, a larger hub for more papers, the same each time, none under a hub', () => {
  const papers = Array.from({ length: 60 }, (_, i) => paper(`P${i}`, { collections: [['CV', 'GEO', 'GEO', 'GEO', 'ROB'][i % 5]!, ...(i % 9 ? [] : ['ROB'])] }));
  const g = libraryGraph(COLLS, papers), c = cut(g, ''), a = lay(g, c, size), b = lay(g, c, size);
  assert.equal(a.dots.length, 64);
  assert.equal(new Set(a.dots.map((d) => d.id)).size, 64);
  assert.deepEqual(a.dots.map((d) => [d.x, d.y]), b.dots.map((d) => [d.x, d.y]));
  assert.ok(a.dots.every((d) => Number.isFinite(d.x) && Number.isFinite(d.y)));
  assert.ok(a.by.get('CV')!.r > a.by.get('ROB')!.r && a.by.get('')!.r > a.by.get('CV')!.r);
  assert.ok(sizeOf(true, 400) > sizeOf(true, 100), 'no upper bound');
  assert.deepEqual([a.root.x, a.root.y], [0, 0]);
  for (const h of a.dots.filter((d) => d.hub)) for (const d of a.dots) if (d !== h) assert.ok(Math.hypot(d.x - h.x, d.y - h.y) > d.r + h.r, `${d.id} stands under ${h.id}`);
  // a dragged node holds at the pointer, and what hangs on it follows
  const cv = a.by.get('ROB')!, mine = a.dots.filter((d) => d.homes.length === 1 && d.homes[0] === cv), before = mine.map((d) => d.x);
  cv.fx = cv.x + 600; cv.fy = cv.y; a.target = a.alpha = 0.3;
  for (let i = 0; i < 60; i++) tick(a);
  assert.equal(cv.x, cv.fx);
  assert.ok(mine.every((d, i) => d.x > before[i]!));
});

test('Math: topics by the papers they come from, chapters in their folders, both places one, chapters linked', () => {
  const topics = parseTopics(['# Math topics', '- **Volume Rendering** — Along a ray. (from [a2024](02-papers/%5BA%5D.md))', '- **Projection** — Onto a plane. (from [a2024](x.md), [b2024](y.md))', '- **My own** — Added by hand.', '- **Rays** — x (from [gone](z.md))', 'words'].join('\n'));
  assert.deepEqual(topics.map((t) => [t.name, t.scope, t.from]), [['Volume Rendering', 'Along a ray.', ['a2024']], ['Projection', 'Onto a plane.', ['a2024', 'b2024']], ['My own', 'Added by hand.', []], ['Rays', 'x', ['gone']]]);
  assert.deepEqual(chapterLinks('---\naliases:\n  - "X"\nsources:\n  - "a2024"\n  - b2024\nscope: "s"\n---\nSee [[05-math/geometry/Projection#Planes|it]] and [[Rays]].'), { sources: ['a2024', 'b2024'], links: ['Projection', 'Rays'] });
  assert.deepEqual(chapterLinks('---\nsources: [a2024, "b2024"]\n---\n').sources, ['a2024', 'b2024']);
  const files = mathFiles([file('math/geometry/Projection.md')], [file('05-math/geometry/Projection.md'), file('05-math/Light.md'), file('05-math/topics.md'), file('05-math/note.txt')]);
  assert.deepEqual(files.map((f) => [f.path, f.vault]), [['Light.md', true], ['geometry/Projection.md', false]]);
  const text: Record<string, string> = { 'Light.md': '---\nsources:\n  - "b2024"\n---\nFrom [[05-math/geometry/Projection]].', 'geometry/Projection.md': 'x' };
  const g = studyGraph(study({ chapters: files.map((f) => ({ path: f.path, vault: f.vault, text: text[f.path]! })), topics, papers: PAPERS }), ['math-volume-rendering', 'read-x']);
  assert.deepEqual(tones(g), { '': 'hub', 'chapter:Light.md': 'under', 'paper:B': 'source', 'math/geometry': 'hub', 'chapter:geometry/Projection.md': 'under', 'paper:A': 'source', 'topic:Volume Rendering': 'begun', 'topic:My own': 'none', 'topic:Rays': 'none' });
  assert.equal(g.nodes.get('chapter:Light.md')!.href, `#/vault/${encodeURIComponent('05-math/Light.md')}`);
  assert.match(g.nodes.get('chapter:geometry/Projection.md')!.href!, /^#\/p\/library\/i\//);
  assert.equal(g.nodes.get('topic:My own')!.href, '#/read/math?view=list&topic=My%20own');
  assert.equal(g.nodes.get('topic:Volume Rendering')!.href, '#/p/library/w/math-volume-rendering');
  assert.deepEqual(g.links, [['chapter:Light.md', 'chapter:geometry/Projection.md']]);
  const top = cut(g, '');
  assert.deepEqual(top.hubs.map((h) => [h.id, h.total]), [['', 5], ['math/geometry', 1], ['paper:B', 2], ['paper:A', 2]]);
  const geo = cut(g, 'math/geometry');
  assert.deepEqual([geo.hubs.map((h) => h.id), geo.leaves.map((l) => l.id), geo.parent], [['math/geometry', 'paper:A', 'paper:B'], ['chapter:geometry/Projection.md'], ''], 'a folder shows the papers its chapters come from');
  assert.equal(cut(g, 'paper:A').root, '', 'a paper is no place to go on from');
  assert.equal(lay(g, top, size).dots.length, 9);
});

const lesson = (texts: Record<string, string>): LessonSource => {
  const files = Object.entries(texts).map(([path, t]) => file(path, t.length)), dirs = new Map<string, string>();
  for (const f of files) for (let at = f.path.slice(0, f.path.lastIndexOf('/')); at.length > 5; at = at.slice(0, at.lastIndexOf('/'))) dirs.set(at, at.slice(0, at.lastIndexOf('/')));
  const tree: DocsTree = { root: 'learn', exists: files.length > 0, truncated: false, all: files.map((f) => f.path), files, dirs: [...dirs].map(([path, parent]) => ({ path, parent })) };
  return { view: buildOutline(tree, (p) => (p in texts ? { text: texts[p]! } : undefined)), text: (p) => texts[p] ?? '' };
};

test('the lessons: the project and the vault as one, what is learnt from the vault, linked to the math and the papers they name', () => {
  assert.deepEqual(sourcesOf('[p](zotero://select/library/items/PAJFJ8UL) [q](zotero://open-pdf/library/items/PDFA0001?page=3) [[Light]]'), { keys: ['PAJFJ8UL', 'PDFA0001'], wiki: ['Light'] });
  const project = lesson({
    'learn/index.md': '- [ ] [Splatting](splatting/index.md)\n',
    'learn/splatting/goal.md': '# Splatting\n\n## Rests on\n- Basics: vectors.\n- The pinhole camera: no lesson yet.\n- Structure-from-motion: no lesson yet.\n- Calculus: taken as known.\n\n## Sources\n- [[Light]], your math chapter\n- [B](zotero://select/library/items/B0000000)\n',
    'learn/splatting/index.md': '# Splatting\n\n- [ ] [Scene](01-scene.md): what it stores.\n- [ ] [Project](02-project.md): the splat.\n- [ ] [Train](03-train.md): the step.\n',
    'learn/splatting/01-scene.md': '---\nlevel: points\n---\n# Scene\n\n## One\nFrom: [A](zotero://open-pdf/library/items/PDFA0001?page=2), [[Light]]\n',
    'learn/splatting/02-project.md': '# Project\n\n## One\nFrom: x\n',
  });
  const vault = lesson({
    'learn/index.md': '- [ ] [Splatting](splatting/index.md)\n- [ ] [Basics](basics/index.md)\n',
    'learn/splatting/index.md': '# Splatting\n\n- [x] [Scene](01-scene.md)\n- [ ] [Project](02-project.md)\n', 'learn/splatting/01-scene.md': '# Scene\n', 'learn/splatting/02-project.md': '# Project\n',
    'learn/basics/index.md': '# Basics\n\n- [x] [Vectors](01-vectors.md)\n', 'learn/basics/01-vectors.md': '# Vectors\n',
  });
  const g = studyGraph(study({ project, vault, papers: [paper('A0000000', { pdf: 'PDFA0001' }), paper('B0000000')], chapters: [{ path: 'Light.md', text: '---\nsources: [a00000002024]\n---\n', vault: true }],
    topics: parseTopics('- **Pinhole Camera Model** \u2014 x\n- **Spherical Harmonics** \u2014 y\n') }), ['learn-splatting', 'learn-spherical-harmonics', 'read-x']);
  assert.deepEqual(tones(g), { '': 'hub', 'paper:A0000000': 'source', 'chapter:Light.md': 'under', 'topic:Pinhole Camera Model': 'none', 'topic:Spherical Harmonics': 'none',
    'learn/splatting': 'hub', 'learn/splatting/01-scene.md': 'done', 'learn/splatting/02-project.md': 'under', 'learn/splatting/03-train.md': 'none', 'paper:B0000000': 'source',
    'learn/basics': 'hub', 'learn/basics/01-vectors.md': 'done', 'rest:structure-from-motion': 'none', 'worktree:learn-spherical-harmonics': 'begun' });
  assert.deepEqual(g.nodes.get('chapter:Light.md')!.homes, ['', 'paper:A0000000', 'learn/splatting'], 'the chapter lies by its paper and by the lesson that names it');
  assert.deepEqual(g.nodes.get('topic:Pinhole Camera Model')!.homes, ['', 'learn/splatting'], 'what has no lesson yet is the math of that name');
  assert.deepEqual(g.nodes.get('learn/splatting/01-scene.md')!.homes, ['learn/splatting', 'paper:A0000000'], 'one node for a paper that math and a lesson rest on');
  assert.deepEqual(g.links, [['learn/splatting/01-scene.md', 'chapter:Light.md'], ['learn/splatting', 'paper:B0000000'], ['learn/splatting', 'learn/basics'], ['worktree:learn-spherical-harmonics', 'topic:Spherical Harmonics']]);
  assert.equal(g.nodes.get('worktree:learn-spherical-harmonics')!.name, 'Spherical Harmonics');
  assert.equal(g.nodes.get('learn/splatting/01-scene.md')!.href, '#/read/learn/learn/splatting/01-scene.md');
  assert.equal(g.nodes.get('learn/basics/01-vectors.md')!.href, `#/vault/${encodeURIComponent('04-learn/basics/01-vectors.md')}`);
  assert.equal(g.nodes.get('worktree:learn-spherical-harmonics')!.href, '#/p/library/w/learn-spherical-harmonics');
  // from the lesson: its chapters, the math it rests on, and both papers, the one its aim alone names beside it
  const c = cut(g, 'learn/splatting');
  assert.deepEqual(c.hubs.map((h) => [h.id, h.up]), [['learn/splatting', ''], ['paper:A0000000', 'learn/splatting'], ['paper:B0000000', 'learn/splatting']]);
  assert.deepEqual(c.leaves.map((l) => l.id), ['chapter:Light.md', 'topic:Pinhole Camera Model', 'learn/splatting/01-scene.md', 'learn/splatting/02-project.md', 'learn/splatting/03-train.md', 'rest:structure-from-motion']);
  assert.equal(lay(g, c, size).dots.length, 10, 'and the way back');
  const all = lay(g, cut(g, ''), size);
  assert.equal(all.dots.length, 14, 'every node once');
  assert.ok(all.by.get('learn/splatting')!.near.has(all.by.get('paper:B0000000')!) && !all.root.near.has(all.by.get('paper:B0000000')!), 'a paper that a lesson alone names hangs on the lesson');
});
test('two names of one subject', () => {
  for (const [a, b] of [['Basics', 'basics'], ['The pinhole camera', 'Pinhole Camera Model'], ['Volume rendering along a ray, as NeRF does it', 'Volume Rendering']] as const) assert.ok(sameSubject(a, b) && sameSubject(b, a), a);
  for (const [a, b] of [['Linear Attention', 'Linear'], ['Depth', 'Depth maps'], ['Volume Rendering', 'Surface Rendering'], ['', '']] as const) assert.ok(!sameSubject(a, b), a);
});
test('from nothing, one node', () => {
  const g = studyGraph(study({ project: lesson({}), vault: lesson({}) }));
  assert.equal(lay(g, cut(g, ''), size).dots.length, 1);
});

test('a paper\'s short name: up to its colon, else its first words', () => {
  assert.equal(shortTitle('Depth Pro: Sharp Monocular Metric Depth'), 'Depth Pro');
  assert.equal(shortTitle('Short enough'), 'Short enough');
  assert.equal(shortTitle('Towards Consistent Video Geometry Estimation with Diffusion'), 'Towards Consistent Video Geometry…');
});
