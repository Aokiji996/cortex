// A build problem says the file, what failed and the tool's own one-line message: never the
// tool's internal trace or the program's file paths.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { buildTalkAssets } from '../../src/build';
import { makeTalk, type TalkRoot } from './talk-fixture';

let t: TalkRoot | undefined;
afterEach(() => t?.remove());

function write(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const talk = (...lines: string[]) => ['---', 'title: T', '---', '', ...lines, ''].join('\n');

function expectPlain(problem: string, file: string) {
  expect(problem).toContain(file);
  expect(problem, 'one line').not.toMatch(/\n/);
  expect(problem, 'no trace').not.toMatch(/\bat \S+ \(|file:\/\/|node_modules|cli\.mjs/);
  expect(problem, 'no absolute path').not.toContain(t!.root);
}

test('a scene that does not convert: the file, what failed and the tool\'s one line', async () => {
  t = makeTalk(talk('::splat{src="media/bad.ply"}'));
  write(t.file('media/bad.ply'), 'this is not a splat scene\n');
  const report = await buildTalkAssets({ root: t.root, talk: t.talk });
  expect(report.problems).toHaveLength(1);
  expectPlain(report.problems[0], 'media/bad.ply');
  expect(report.problems[0]).toMatch(/did not convert/);
  expect(report.problems[0]).toMatch(/end_header/);
}, 60_000);

test('a video that cannot be read: the file, what failed and the tool\'s one line', async () => {
  t = makeTalk(talk('::video{src="media/bad.mp4"}'));
  write(t.file('media/bad.mp4'), 'x');
  const report = await buildTalkAssets({ root: t.root, talk: t.talk });
  expect(report.problems).toHaveLength(1);
  expectPlain(report.problems[0], 'media/bad.mp4');
  expect(report.problems[0]).toMatch(/Invalid data/);
}, 60_000);

test('a pasted tag left open, which hides the rest of the talk, is a build problem on its line', async () => {
  // check named it, but the build and the export said nothing while every slide after it was gone.
  t = makeTalk(talk('## A', '', 'Text.', '', '<textarea>', 'draft', '', '## B', '', 'Hidden.'));
  const report = await buildTalkAssets({ root: t.root, talk: t.talk });
  expect(report.problems).toEqual([
    'line 9: <textarea> is never closed, so what follows it is hidden; close it with </textarea>',
  ]);
});

test('a pasted tag left open whose block of HTML ends at a blank line is a build problem on its line too', async () => {
  t = makeTalk(talk('## A', '', '<iframe>', '', '## B', '', 'Shown.'));
  const report = await buildTalkAssets({ root: t.root, talk: t.talk });
  expect(report.problems).toEqual(['line 7: <iframe> is never closed; close it with </iframe>']);
});
