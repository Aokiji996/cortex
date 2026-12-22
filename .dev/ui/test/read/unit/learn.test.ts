// Learn's addresses and how a doc of a lesson is drawn (src/read/learn-data.ts): links between lessons kept in the page,
// a picture from inside the learn folder through the hub's `doc`, one from outside named, a source line known by its
// start; the readings kept are at most 200; the keys, the titles and the lines of what Learn asks the coordinator for,
// as `/cortex-read` reads them (compared with that text in the workspace's own `.claude/skills`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderBody } from '../../../src/markdown.ts';
import { lessonLine } from '../../../src/read/coordinator.ts';
import { aimRequest, askedKey, chapterName, chapterRequest, fromLearn, isSourceLine, learnDoc, learnHref, learnPathOf, namePicturesOutside, outlineRequest, pointsRequest, topicFolder } from '../../../src/read/learn-data.ts';
import { readingOverflow } from '../../../src/read/learn-readings.ts';

test('Learn\'s addresses carry a nested chapter, and refuse a place outside the learn folder', () => {
  const href = learnHref('learn/rl & control/part #2/03-Élan.md', 'x=1');
  assert.equal(href, '#/read/learn/learn/rl%20%26%20control/part%20%232/03-%C3%89lan.md?x=1');
  assert.equal(learnPathOf(href.slice('#/read/learn/'.length, href.indexOf('?'))), 'learn/rl & control/part #2/03-Élan.md');
  for (const bad of ['learn/%2E%2E/02-papers/x.md', 'learn/bad%2Fname.md', 'learn/%E0.md', '02-papers/x.md', 'learning/x.md']) assert.equal(learnPathOf(bad), '', bad);
  assert.equal(learnPathOf('learn'), 'learn');
  assert.equal(learnHref(), '#/read/learn');
});

test('the readings kept in this browser are at most 200', () => {
  assert.deepEqual([199, 200, 201, 250].map(readingOverflow), [0, 0, 1, 50]);
});

test('a chapter\'s links to chapters stay in the page; its pictures come from inside the learn folder; one outside is named', () => {
  const here = 'learn/rl/01-mdp.md', next = 'learn/rl/02-next.md';
  const ctx = learnDoc(here, new Set([here, next]), 'x=1', (p) => `/v1/projects/library/doc?path=${encodeURIComponent(p)}`);
  const html = namePicturesOutside(renderBody('[[02-next]] [Next](02-next.md) [[math/A/Groups]]\n\n![chart](chart.png) ![far & away](../../math/far.png)', ctx));
  assert.equal((html.match(/href="#\/read\/learn\/learn\/rl\/02-next\.md\?x=1"/g) ?? []).length, 2);
  assert.match(html, /class="wiki-out" title="A page of the vault, not in review: math\/A\/Groups"/, 'a wiki link out of the learn folder stays words: the project\'s docs link by path');
  assert.match(html, /<img src="\/v1\/projects\/library\/doc\?path=learn%2Frl%2Fchart\.png"/);
  assert.match(html, /<span class="img-off" data-nodiff="" title="Outside learn: \.\.\/\.\.\/math\/far\.png">image not loaded: far &amp; away \(outside learn\)<\/span>/);
  assert.equal((html.match(/<img/g) ?? []).length, 1);
});

const SH = { path: 'learn/spherical-harmonics', title: 'Spherical Harmonics' }, BANDS = { path: 'learn/spherical-harmonics/02-bands.md', n: 2, title: 'Bands' };

test('what Learn asks for: the key is the path, from the learn folder, of what is asked; the title is what master sees; the line is the coordinator\'s', () => {
  assert.deepEqual(aimRequest(SH), { key: 'spherical-harmonics/goal.md', title: 'Aim of Spherical Harmonics', topic: 'spherical-harmonics', level: 'the aim (Spherical Harmonics)' });
  assert.deepEqual(outlineRequest(SH), { key: 'spherical-harmonics/index.md', title: 'Outline of Spherical Harmonics', topic: 'spherical-harmonics', level: 'the outline' });
  assert.deepEqual(pointsRequest(SH, 5), { key: 'spherical-harmonics/index.md#points', title: 'Points of 5 chapters of Spherical Harmonics', topic: 'spherical-harmonics', level: 'the points of every chapter that has none yet' });
  assert.equal(pointsRequest(SH, 1).title, 'Points of 1 chapter of Spherical Harmonics');
  assert.deepEqual(chapterRequest(BANDS, SH), { key: 'spherical-harmonics/02-bands.md', title: 'Text of 02 · Bands (Spherical Harmonics)', topic: 'spherical-harmonics', level: 'the text of the chapter 02-bands.md' });
  const sub = outlineRequest({ path: 'learn/rl/policy', title: 'Policy methods' });
  assert.deepEqual([sub.key, sub.topic], ['rl/policy/index.md', 'rl/policy'], 'a sub-topic: with the folders above it');
  assert.equal(chapterName({ n: 12, title: 'Long' }), '12 · Long');
  assert.equal(fromLearn('learn/a/b.md'), 'a/b.md');
  assert.equal(askedKey(aimRequest(SH).key), 'lesson:spherical-harmonics/goal.md');
  const lines = [aimRequest(SH), outlineRequest(SH), pointsRequest(SH, 5), chapterRequest(BANDS, SH)].map((r) => lessonLine(r.topic, r.level));
  assert.deepEqual(lines, [
    'Read page · lesson spherical-harmonics: the aim (Spherical Harmonics)',
    'Read page · lesson spherical-harmonics: the outline',
    'Read page · lesson spherical-harmonics: the points of every chapter that has none yet',
    'Read page · lesson spherical-harmonics: the text of the chapter 02-bands.md',
  ]);
});

test('the lines are the ones the coordinator\'s playbook names, in both of its copies', () => {
  const root = fileURLToPath(new URL('../../../../../', import.meta.url));
  const texts = ['.claude', '.agents'].map((d) => join(root, d, 'skills', 'cortex-read', 'SKILL.md'));
  for (const t of texts) assert.ok(existsSync(t), `the coordinator's playbook lies at ${t}`);
  assert.equal(readFileSync(texts[0]!, 'utf8'), readFileSync(texts[1]!, 'utf8'), 'the two copies are the same bytes');
  const words = readFileSync(texts[0]!, 'utf8');
  for (const said of ['`Read page · read <citekey> (Zotero key <KEY>): <title>`', '`Read page · read again <citekey> (Zotero key <KEY>): <title>`', '`Read page · lesson <topic>: <the level in words>`',
    '`Read page · an Ask on openspec/learn/<topic>/<file>, lines <a>-<b>, on "<quote>": <question>`', '`Read page · math chapter <topic>`', 'Console job <n> · <the kind\'s title>: <first words of its input> · <what happened>']) {
    assert.ok(words.includes(said), `the playbook names: ${said}`);
  }
});

test('a name with no lesson yet gets a folder named after it, in lower case with hyphens', () => {
  assert.equal(topicFolder('Fourier series'), 'fourier-series');
  assert.equal(topicFolder('  Orthonormal   bases '), 'orthonormal-bases');
  assert.equal(topicFolder('Itô\'s lemma (1D)'), 'ito-s-lemma-1d');
  assert.equal(topicFolder('球谐函数'), '球谐函数');
  assert.equal(topicFolder('—'), '');
});

test('a source line is known by its start', () => {
  assert.equal(isSourceLine('From: [[3D Gaussian Splatting#Real spherical harmonics]], the table\'s rows 0 to 3'), true);
  for (const no of ['From the table', 'from: lower case', 'It comes From: there', 'From:no space']) assert.equal(isSourceLine(no), false, no);
});
