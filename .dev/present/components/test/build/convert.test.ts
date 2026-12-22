// CC-7 conversions, and CC-15/18's conversion of a million-splat scene.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { buildTalkAssets, pendingConversions } from '../../src/build';
import { videoCodec } from '../../src/build/convert';
import { FIXTURES, makeTalk, type TalkRoot } from './talk-fixture';
import { writeMillionSplatPly } from '../million-splat';

let t: TalkRoot | undefined;
afterEach(() => t?.remove());

const talk = (...lines: string[]) => ['---', 'title: T', '---', '', ...lines, ''].join('\n');
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const codec = (file: string) =>
  execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();

describe('CC-7 conversions', () => {
  test('CC-7/1 a splat scene to SOG, the original untouched', async () => {
    t = makeTalk(talk('## Scene', '', '::splat{src="media/s.ply"}'), { 'media/s.ply': 'splat.ply' });
    const before = sha(t.file('media/s.ply'));
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toEqual([]);
    expect(report.index.shown['media/s.ply']).toBe('cache/t/shown/t/media/s.sog');
    const product = join(t.root, '.cache', 't', 'shown', 't', 'media', 's.sog');
    expect(readFileSync(product).subarray(0, 2).toString('latin1')).toBe('PK');
    expect(sha(t.file('media/s.ply'))).toBe(before);
  }, 120_000);

  test('CC-7/2 an HEVC video to H.264, single or compared', async () => {
    t = makeTalk(
      talk('## Clip', '', '::video{src="media/h.mp4"}', '', ':::compare', '![A](media/h2.mp4)', '![B](media/ok.mp4)', ':::'),
      { 'media/h.mp4': 'clip-hevc.mp4', 'media/h2.mp4': 'clip-hevc.mp4', 'media/ok.mp4': 'clip-long.mp4' },
    );
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toEqual([]);
    expect(report.index.shown['media/h.mp4']).toBe('cache/t/shown/t/media/h.mp4');
    expect(report.index.shown['media/h2.mp4']).toBe('cache/t/shown/t/media/h2.mp4');
    expect(codec(join(t.root, '.cache', 't', 'shown', 't', 'media', 'h.mp4'))).toBe('h264');
    expect(codec(t.file('media/h.mp4'))).toBe('hevc');
  }, 120_000);

  test('CC-7/3 files that play as they are are neither converted nor copied', async () => {
    t = makeTalk(talk('## As is', '', '::video{src="media/ok.mp4"}', '', '::splat{src="media/s.splat"}'), {
      'media/ok.mp4': 'clip-long.mp4',
      'media/s.splat': 'splat.splat',
    });
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toEqual([]);
    expect(report.index.shown).toEqual({});
    const shown = join(t.root, '.cache', 't', 'shown');
    expect(existsSync(shown) ? readdirSync(shown) : []).toEqual([]);
  }, 60_000);

  test('CC-7/4 not converted twice', async () => {
    t = makeTalk(talk('::splat{src="media/s.ply"}', '', '::video{src="media/h.mp4"}'), {
      'media/s.ply': 'splat.ply',
      'media/h.mp4': 'clip-hevc.mp4',
    });
    const first = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(first.made.length).toBe(2);
    const again = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(again.made).toEqual([]);
    expect(again.index.shown).toEqual(first.index.shown);
  }, 120_000);

  test('CC-7/5 a missing file is reported with its line', async () => {
    // Lines: 1-3 frontmatter, 4 blank, 5 heading, 6 blank, 7 the call.
    t = makeTalk(talk('## Gone', '', '::splat{src="media/gone.ply"}'));
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatch(/line 7/);
    expect(report.problems[0]).toMatch(/media\/gone\.ply/);
    expect(report.problems[0]).toMatch(/not found/);
  }, 60_000);

  test('CC-7/6 a viewpoint file not saved yet is not a problem', async () => {
    t = makeTalk(talk('::splat{src="media/s.splat" view="front.json"}'), { 'media/s.splat': 'splat.splat' });
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toEqual([]);
  }, 60_000);

  test('CC-7/7 what is still to convert, before and after a build', async () => {
    t = makeTalk(
      talk('::splat{src="media/s.ply"}', '', '::video{src="./media/h.mp4"}', '', '::video{src="media/ok.mp4"}', '', '::splat{src="media/gone.ply"}'),
      { 'media/s.ply': 'splat.ply', 'media/h.mp4': 'clip-hevc.mp4', 'media/ok.mp4': 'clip-long.mp4' },
    );
    expect(pendingConversions(t.root, t.talk)).toEqual(['media/s.ply', 'media/h.mp4']);
    await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(pendingConversions(t.root, t.talk)).toEqual([]);
  }, 120_000);

  test('CC-7/8 a conversion that fails is reported with its line and the tool\'s message', async () => {
    // Lines: 1-3 frontmatter, 4 blank, 5 heading, 6 blank, 7 the splat, 8 blank, 9 the video.
    t = makeTalk(talk('## Broken', '', '::splat{src="media/bad.ply"}', '', '::video{src="media/h.mp4"}'), { 'media/h.mp4': 'clip-hevc.mp4' });
    writeFileSync(t.file('media/bad.ply'), 'this is not a splat scene\n');
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatch(/line 7/);
    expect(report.problems[0]).toMatch(/media\/bad\.ply/);
    // The tool's own message follows the plain words.
    expect(report.problems[0].length).toBeGreaterThan('line 7: media/bad.ply'.length + 20);
    expect(report.index.shown['media/h.mp4']).toBe('cache/t/shown/t/media/h.mp4');
  }, 120_000);

  test('CC-7/9 a missing image in a comparison is reported with its line', async () => {
    // Lines: 1-3 frontmatter, 4 blank, 5 heading, 6 blank, 7 the block, 8 a, 9 the missing one.
    t = makeTalk(talk('## Pair', '', ':::compare', '![A](a.png)', '![B](gone.png)', ':::'), { 'a.png': 'a.png' });
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatch(/line 9/);
    expect(report.problems[0]).toMatch(/gone\.png/);
    expect(report.problems[0]).toMatch(/not found/);
  }, 60_000);

  test('CC-15/18 a scene of a million splats is converted within 2 minutes', async () => {
    t = makeTalk(talk('## Big', '', '::splat{src="media/big.ply"}'));
    writeMillionSplatPly(t.file('media/big.ply'));
    const start = performance.now();
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(performance.now() - start).toBeLessThan(120_000);
    expect(report.problems).toEqual([]);
    const product = join(t.root, '.cache', 't', 'shown', 't', 'media', 'big.sog');
    expect(report.index.shown['media/big.ply']).toBe('cache/t/shown/t/media/big.sog');
    expect(statSync(product).size).toBeLessThan(statSync(t.file('media/big.ply')).size / 4);
  }, 300_000);

  test('CC-7 the codec of a video, as ffprobe names it', async () => {
    expect(await videoCodec(join(FIXTURES, 'clip-hevc.mp4'))).toBe('hevc');
    expect(await videoCodec(join(FIXTURES, 'clip-long.mp4'))).toBe('h264');
  });
});
