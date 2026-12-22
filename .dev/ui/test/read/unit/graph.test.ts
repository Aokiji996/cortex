// The graphs of the Library, and the study graph of Math and Learn (math, lessons and the wiki), without a page: what they hold (src/read/graph-data.ts), the part of one seen
// from a node, and where its nodes stand (src/read/graph-layout.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chapterLinks, libraryGraph, LOOSE, mathFiles, parseTopics, sameSubject, shortTitle, studyGraph, today, wikiFiles, wikiFront, type LessonSource, type Study } from '../../../src/read/graph-data.ts';
import { cut, lay, searchGraph, sizeOf, tick, under, type Graph } from '../../../src/read/graph-layout.ts';
import { buildOutline } from '../../../src/read/learn-outline.ts';
import type { Collection, DocsTree, Paper } from '../../../src/read/types.ts';

const paper = (key: string, more: Partial<Paper> = {}): Paper => ({ key, citekey: `${key.toLowerCase()}2024`, type: 'journalArticle', title: `Paper ${key}`, authors: ['Ann Ode'], year: '2024', date: '2024', venue: '', doi: '', arxiv: '', url: '',
  collections: [], added: '', pdf: '', reads: 0, read: null, watch: null, status: 'no read', ...more });
const coll = (key: string, name: string, parent = ''): Collection => ({ key, name, path: name, parent, items: 0, total: 0 });
const file = (path: string, size = 1) => ({ path, size, modified_at: 't' });
const tones = (g: Graph) => Object.fromEntries([...g.nodes.values()].map((n) => [n.id, n.tone]));
const size = { w: 900, h: 700 };
const study = (more: Partial<Study>): Study => ({ chapters: [], topics: [], project: null, vault: null, wiki: [], ...more });
const noPaper = (g: Graph) => assert.deepEqual([...g.nodes.keys()].filter((id) => id.startsWith('paper:')), [], 'no paper in the study graph');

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

test('Math: topics and chapters, chapters in their folders, both places one, chapters linked; no paper', () => {
  const topics = parseTopics(['# Math topics', '- **Volume Rendering** — Along a ray. (from [a2024](02-papers/%5BA%5D.md))', '- **Projection** — Onto a plane. (from [a2024](x.md), [b2024](y.md))', '- **My own** — Added by hand.', '- **Rays** — x (from [gone](z.md))', 'words'].join('\n'));
  assert.deepEqual(topics.map((t) => [t.name, t.scope, t.from]), [['Volume Rendering', 'Along a ray.', ['a2024']], ['Projection', 'Onto a plane.', ['a2024', 'b2024']], ['My own', 'Added by hand.', []], ['Rays', 'x', ['gone']]]);
  assert.deepEqual(chapterLinks('---\naliases:\n  - "X"\nsources:\n  - "a2024"\n  - b2024\nscope: "s"\n---\nSee [[05-math/geometry/Projection#Planes|it]] and [[Rays]].'), { sources: ['a2024', 'b2024'], links: ['Projection', 'Rays'] });
  assert.deepEqual(chapterLinks('---\nsources: [a2024, "b2024"]\n---\n').sources, ['a2024', 'b2024']);
  const files = mathFiles([file('math/geometry/Projection.md')], [file('05-math/geometry/Projection.md'), file('05-math/Light.md'), file('05-math/topics.md'), file('05-math/note.txt')]);
  assert.deepEqual(files.map((f) => [f.path, f.vault]), [['Light.md', true], ['geometry/Projection.md', false]]);
  const text: Record<string, string> = { 'Light.md': '---\nsources:\n  - "b2024"\n---\nFrom [[05-math/geometry/Projection]].', 'geometry/Projection.md': 'x' };
  const g = studyGraph(study({ chapters: files.map((f) => ({ path: f.path, vault: f.vault, text: text[f.path]! })), topics }), ['math-volume-rendering', 'read-x']);
  assert.deepEqual(tones(g), { '': 'hub', 'chapter:Light.md': 'under', 'math/geometry': 'hub', 'chapter:geometry/Projection.md': 'under', 'topic:Volume Rendering': 'begun', 'topic:My own': 'none', 'topic:Rays': 'none' });
  noPaper(g);
  assert.ok(![...g.nodes.keys()].some((id) => id.startsWith('wiki')), 'no wiki, no node of it');
  assert.equal(g.nodes.get('chapter:Light.md')!.href, `#/vault/${encodeURIComponent('05-math/Light.md')}`);
  assert.match(g.nodes.get('chapter:geometry/Projection.md')!.href!, /^#\/p\/library\/i\//);
  assert.equal(g.nodes.get('topic:My own')!.href, '#/read/math?view=list&topic=My%20own');
  assert.equal(g.nodes.get('topic:Volume Rendering')!.href, '#/p/library/w/math-volume-rendering');
  assert.deepEqual(g.links, [['chapter:Light.md', 'chapter:geometry/Projection.md']]);
  const top = cut(g, '');
  assert.deepEqual(top.hubs.map((h) => [h.id, h.total]), [['', 5], ['math/geometry', 1]]);
  const geo = cut(g, 'math/geometry');
  assert.deepEqual([geo.hubs.map((h) => h.id), geo.leaves.map((l) => l.id), geo.parent], [['math/geometry'], ['chapter:geometry/Projection.md'], '']);
  assert.equal(lay(g, top, size).dots.length, 7);
});

const lesson = (texts: Record<string, string>): LessonSource => {
  const files = Object.entries(texts).map(([path, t]) => file(path, t.length)), dirs = new Map<string, string>();
  for (const f of files) for (let at = f.path.slice(0, f.path.lastIndexOf('/')); at.length > 5; at = at.slice(0, at.lastIndexOf('/'))) dirs.set(at, at.slice(0, at.lastIndexOf('/')));
  const tree: DocsTree = { root: 'learn', exists: files.length > 0, truncated: false, all: files.map((f) => f.path), files, dirs: [...dirs].map(([path, parent]) => ({ path, parent })) };
  return { view: buildOutline(tree, (p) => (p in texts ? { text: texts[p]! } : undefined)), text: (p) => texts[p] ?? '' };
};

test('the lessons: the project and the vault as one, what is learnt from the vault, linked to the math they name; no paper', () => {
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
  const g = studyGraph(study({ project, vault, chapters: [{ path: 'Light.md', text: '---\nsources: [a00000002024]\n---\n', vault: true }],
    topics: parseTopics('- **Pinhole Camera Model** \u2014 x\n- **Spherical Harmonics** \u2014 y\n') }), ['learn-splatting', 'learn-spherical-harmonics', 'read-x']);
  assert.deepEqual(tones(g), { '': 'hub', 'chapter:Light.md': 'under', 'topic:Pinhole Camera Model': 'none', 'topic:Spherical Harmonics': 'none',
    'learn/splatting': 'hub', 'learn/splatting/01-scene.md': 'done', 'learn/splatting/02-project.md': 'under', 'learn/splatting/03-train.md': 'none',
    'learn/basics': 'hub', 'learn/basics/01-vectors.md': 'done', 'rest:structure-from-motion': 'none', 'worktree:learn-spherical-harmonics': 'begun' });
  noPaper(g);
  assert.deepEqual(g.nodes.get('chapter:Light.md')!.homes, ['', 'learn/splatting'], 'the chapter lies by the lesson that names it');
  assert.deepEqual(g.nodes.get('topic:Pinhole Camera Model')!.homes, ['', 'learn/splatting'], 'what has no lesson yet is the math of that name');
  assert.deepEqual(g.nodes.get('learn/splatting/01-scene.md')!.homes, ['learn/splatting'], 'a chapter of a lesson lies in its lesson alone');
  assert.deepEqual(g.links, [['learn/splatting/01-scene.md', 'chapter:Light.md'], ['learn/splatting', 'learn/basics'], ['worktree:learn-spherical-harmonics', 'topic:Spherical Harmonics']]);
  assert.equal(g.nodes.get('worktree:learn-spherical-harmonics')!.name, 'Spherical Harmonics');
  assert.equal(g.nodes.get('learn/splatting/01-scene.md')!.href, '#/read/learn/learn/splatting/01-scene.md');
  assert.equal(g.nodes.get('learn/basics/01-vectors.md')!.href, `#/vault/${encodeURIComponent('04-learn/basics/01-vectors.md')}`);
  assert.equal(g.nodes.get('worktree:learn-spherical-harmonics')!.href, '#/p/library/w/learn-spherical-harmonics');
  // from the lesson: its chapters and the math it rests on
  const c = cut(g, 'learn/splatting');
  assert.deepEqual(c.hubs.map((h) => [h.id, h.up]), [['learn/splatting', '']]);
  assert.deepEqual(c.leaves.map((l) => l.id), ['chapter:Light.md', 'topic:Pinhole Camera Model', 'learn/splatting/01-scene.md', 'learn/splatting/02-project.md', 'learn/splatting/03-train.md', 'rest:structure-from-motion']);
  assert.equal(lay(g, c, size).dots.length, 8, 'and the way back');
  const all = lay(g, cut(g, ''), size);
  assert.equal(all.dots.length, 12, 'every node once');
});
const wikiPage = (title: string, more: string, body = '') => `---\ntype: Topic\ntitle: ${title}\ndescription: "${title}: what it covers."\ntags: [vggt, "3d"]\nstatus: stable\n${more}sources:\n  - id: raw\n    resource: ../x.md\n    title: "A source"\n---\n\n## Core\n\n${body}\n`;

test('the wiki: its pages, and no index; what a frontmatter says', () => {
  const files = wikiFiles([file('05-wiki/index.md'), file('05-wiki/vggt/index.md'), file('05-wiki/vggt/overview.md'), file('05-wiki/vggt/.draft.md'), file('05-wiki/vggt/note.txt'), file('05-wiki/top.md'), file('05-math/Light.md')]);
  assert.deepEqual(files.map((f) => [f.path, f.at]), [['top.md', '05-wiki/top.md'], ['vggt/overview.md', '05-wiki/vggt/overview.md']], 'an index.md a tool wrote is no page');
  assert.deepEqual(wikiFront(wikiPage('VGGT and "Omega"', 'stale_after: 2027-02-13\n')), { title: 'VGGT and "Omega"', description: 'VGGT and "Omega": what it covers.', tags: ['vggt', '3d'], status: 'stable', stale: '2027-02-13' });
  assert.deepEqual(wikiFront('# No frontmatter\n\ntitle: not this'), { title: '', description: '', tags: [], status: '', stale: '' });
  assert.deepEqual(wikiFront("---\ntitle: 'It''s'\ntags:\n  - a\n  - b\n---\n").tags, ['a', 'b']);
  assert.equal(today(new Date(2026, 11, 2)), '2026-12-02');
});

test('the wiki in the study graph: areas on the root beside the math and the lessons, no node Wiki, pages in them, linked to each other and to the math and the lessons that name them; a stale page', () => {
  const wiki = [
    { path: 'vggt/overview.md', text: wikiPage('VGGT ecosystem', 'stale_after: 2027-02-13\n', 'See [[streaming]] and [[streaming#Core|its core]], and [[Light]], your math chapter.') },
    { path: 'vggt/streaming.md', text: wikiPage('Long sequences', 'stale_after: 2026-12-01\n', 'Back to [[overview]]; [[nowhere]] is no page.') },
    { path: 'vggt/rendering.md', text: wikiPage('Volume rendering along a ray', '', 'Nothing linked.') },
    { path: 'slam/maps.md', text: '# A page with no frontmatter\n\nSee [[vggt/overview]] and [[Splatting]].\n' },
    { path: 'vggt/deep/tracks.md', text: wikiPage('Point tracks', '', 'Nothing linked.') },
    { path: 'loose.md', text: wikiPage('A loose page', '', 'In no area; see [[overview]].') },
  ];
  const project = lesson({
    'learn/index.md': '- [ ] [Splatting](splatting/index.md)\n',
    'learn/splatting/index.md': '# Splatting\n\n- [ ] [Scene](01-scene.md): what it stores.\n',
    'learn/splatting/01-scene.md': '# Scene\n\n## One\nFrom: [[streaming]]\n',
  });
  const g = studyGraph(study({ wiki, project, chapters: [{ path: 'Light.md', text: '# Light\n\nThe map is in [[maps]].', vault: true }], topics: parseTopics('- **Volume Rendering** \u2014 Along a ray.\n') }), [], '2026-12-22');
  noPaper(g);
  const wikiTones = Object.fromEntries(Object.entries(tones(g)).filter(([id]) => id.startsWith('wiki')));
  assert.deepEqual(wikiTones, { 'wiki/vggt': 'hub', 'wiki:vggt/overview.md': 'wiki', 'wiki:vggt/streaming.md': 'stale', 'wiki:vggt/rendering.md': 'wiki', 'wiki/slam': 'hub', 'wiki:slam/maps.md': 'wiki', 'wiki/vggt/deep': 'hub', 'wiki:vggt/deep/tracks.md': 'wiki', 'wiki:loose.md': 'wiki' }, 'a page whose date passed is stale');
  assert.equal(g.nodes.has('wiki'), false, 'no node Wiki');
  const n = (id: string) => g.nodes.get(id)!;
  assert.deepEqual([n('wiki/vggt').up, n('wiki/slam').up, n('learn/splatting').up], ['', '', ''], 'an area on the root, as a lesson is');
  assert.deepEqual([n('wiki/vggt/deep').up, n('wiki/vggt').name, n('wiki/vggt').square, n('wiki:vggt/overview.md').square], ['wiki/vggt', 'vggt', true, true], 'an area in an area');
  assert.deepEqual(n('wiki:loose.md').homes, [''], 'a page in no area lies on the root');
  assert.ok(g.links!.some((l) => [...l].sort().join() === 'wiki:loose.md,wiki:vggt/overview.md'), 'and keeps its links');
  assert.equal(n('wiki:vggt/overview.md').name, 'VGGT ecosystem', 'named by its title');
  assert.equal(n('wiki:slam/maps.md').name, 'maps', 'by its file name where it has none');
  assert.equal(n('wiki:vggt/overview.md').full, 'VGGT ecosystem (wiki page): VGGT ecosystem: what it covers.', 'its description where it is pointed at');
  assert.equal(n('wiki:vggt/streaming.md').full, 'Long sequences (wiki page, out of date since 2026-12-01): Long sequences: what it covers.');
  assert.equal(n('wiki:vggt/overview.md').href, `#/vault/${encodeURIComponent('05-wiki/vggt/overview.md')}`, 'it opens in the vault, read only');
  assert.ok(searchGraph(g, 'what it covers 3d')!.has('wiki:vggt/rendering.md'), 'found by its description and tags');
  const has = (a: string, b: string) => g.links!.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  assert.ok(has('wiki:vggt/overview.md', 'wiki:vggt/streaming.md'), 'a link between two pages, once both ways');
  assert.equal(g.links!.filter(([x, y]) => [x, y].sort().join() === ['wiki:vggt/overview.md', 'wiki:vggt/streaming.md'].join()).length, 1);
  assert.ok(has('wiki:slam/maps.md', 'wiki:vggt/overview.md'), 'by its path');
  assert.ok(has('wiki:vggt/overview.md', 'chapter:Light.md'), 'a page names a math chapter');
  assert.ok(has('wiki:slam/maps.md', 'chapter:Light.md'), 'a math chapter names a page');
  assert.ok(has('wiki:vggt/streaming.md', 'learn/splatting/01-scene.md'), "a lesson's chapter names a page");
  assert.ok(has('wiki:slam/maps.md', 'learn/splatting'), 'a page names a lesson');
  assert.ok(has('wiki:vggt/rendering.md', 'topic:Volume Rendering'), 'the same name as a topic');
  assert.ok(!g.links!.some(([x, y]) => x.includes('nowhere') || y.includes('nowhere')));
  assert.deepEqual(n('wiki:vggt/streaming.md').homes, ['wiki/vggt', 'learn/splatting'], 'it shows from the lesson that names it');
  // from the top, from the area and from the lesson
  const top = cut(g, '');
  assert.deepEqual(top.hubs.map((h) => h.id), ['', 'learn/splatting', 'wiki/vggt', 'wiki/vggt/deep', 'wiki/slam']);
  assert.ok(top.leaves.some((l) => l.id === 'wiki:loose.md'), 'the loose page from the top');
  const area = cut(g, 'wiki/vggt');
  assert.deepEqual([area.parent, area.leaves.map((l) => l.id)], ['', ['wiki:vggt/overview.md', 'wiki:vggt/streaming.md', 'wiki:vggt/rendering.md', 'wiki:vggt/deep/tracks.md']], 'the way back is the root');
  assert.ok(cut(g, 'learn/splatting').leaves.some((l) => l.id === 'wiki:vggt/streaming.md'));
  const all = lay(g, top, size);
  assert.equal(all.dots.length, g.nodes.size, 'every node once');
  assert.ok(all.by.get('wiki:vggt/overview.md')!.near.has(all.by.get('chapter:Light.md')!), 'the edge is drawn');
});

test('a wiki with no page, or none at all, leaves the graph as it is', () => {
  const chapters = [{ path: 'Light.md', text: 'See [[overview]].', vault: true }];
  const none = studyGraph(study({ chapters }), [], '2026-12-22');
  const empty = studyGraph(study({ chapters, wiki: wikiFiles([file('05-wiki/index.md'), file('05-wiki/vggt/index.md')]).map((f) => ({ path: f.path, text: '' })) }), [], '2026-12-22');
  assert.deepEqual([...empty.nodes.keys()], [...none.nodes.keys()]);
  assert.deepEqual([...none.nodes.keys()], ['', 'chapter:Light.md']);
  assert.deepEqual(empty.links, none.links);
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
