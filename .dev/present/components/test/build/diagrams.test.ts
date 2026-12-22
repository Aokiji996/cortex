// CC-6 diagram pictures.
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { buildPageDiagrams, buildTalkAssets } from '../../src/build';
import { diagramKey } from '../../src/cache';
import { makeTalk, type TalkRoot } from './talk-fixture';

const MERMAID = 'flowchart LR\n  a --> b';
const D2 = 'x -> y';
const TALK = ['---', 'title: T', '---', '', '```mermaid', MERMAID, '```', '', '```d2', D2, '```', ''].join('\n');

let t: TalkRoot | undefined;
afterEach(() => t?.remove());

function picture(t: TalkRoot, lang: 'mermaid' | 'd2', code: string, theme: 'light' | 'dark'): string {
  return join(t.root, '.cache', t.talk, 'diagrams', `${diagramKey(lang, code)}-${theme}.svg`);
}

describe('CC-6 diagram pictures', () => {
  test('CC-6/1 both versions of both kinds', async () => {
    t = makeTalk(TALK);
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toEqual([]);
    for (const [lang, code] of [['mermaid', MERMAID], ['d2', D2]] as const) {
      const light = readFileSync(picture(t, lang, code, 'light'), 'utf8');
      const dark = readFileSync(picture(t, lang, code, 'dark'), 'utf8');
      expect(light, `${lang} light`).toContain('<svg');
      expect(dark, `${lang} dark`).toContain('<svg');
      expect(light, `${lang} light differs from dark`).not.toBe(dark);
      expect(report.index.diagrams[diagramKey(lang, code)]).toEqual({
        light: `cache/t/diagrams/${diagramKey(lang, code)}-light.svg`,
        dark: `cache/t/diagrams/${diagramKey(lang, code)}-dark.svg`,
      });
    }
  }, 120_000);

  test('CC-6/1 each picture states its drawn width and height, so it is not stretched to the column', async () => {
    t = makeTalk(TALK);
    await buildTalkAssets({ root: t.root, talk: t.talk });
    for (const [lang, code] of [['mermaid', MERMAID], ['d2', D2]] as const) {
      for (const theme of ['light', 'dark'] as const) {
        const open = readFileSync(picture(t, lang, code, theme), 'utf8').match(/<svg\b[^>]*>/)![0];
        const box = open.match(/viewBox="[^"]*?([\d.]+)\s+([\d.]+)"/)!;
        expect(open, `${lang} ${theme}`).toContain(`width="${box[1]}"`);
        expect(open, `${lang} ${theme}`).toContain(`height="${box[2]}"`);
      }
    }
  }, 120_000);

  test('CC-6/2 dark by theme, not by the computer', async () => {
    t = makeTalk(TALK);
    await buildTalkAssets({ root: t.root, talk: t.talk });
    for (const [lang, code] of [['mermaid', MERMAID], ['d2', D2]] as const) {
      expect(readFileSync(picture(t, lang, code, 'dark'), 'utf8'), lang).not.toMatch(/prefers-color-scheme/);
      expect(readFileSync(picture(t, lang, code, 'light'), 'utf8'), lang).not.toMatch(/prefers-color-scheme/);
    }
  }, 120_000);

  test('CC-6/3 not drawn twice', async () => {
    t = makeTalk(TALK);
    await buildTalkAssets({ root: t.root, talk: t.talk });
    const before = statSync(picture(t, 'mermaid', MERMAID, 'light')).mtimeMs;
    const again = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(again.made).toEqual([]);
    expect(statSync(picture(t, 'mermaid', MERMAID, 'light')).mtimeMs).toBe(before);
  }, 120_000);

  test('CC-6/4 a broken block is reported with its line; the others are still drawn', async () => {
    const broken = ['---', 'title: T', '---', '', '```mermaid', 'flowchart LR', '  a -->', '```', '', '```d2', D2, '```', ''].join('\n');
    t = makeTalk(broken);
    const report = await buildTalkAssets({ root: t.root, talk: t.talk });
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatch(/line 5/);
    expect(report.problems[0]).toMatch(/mermaid/i);
    expect(report.problems[0].length).toBeGreaterThan('line 5: the mermaid diagram did not draw: '.length);
    expect(existsSync(picture(t, 'd2', D2, 'light'))).toBe(true);
    expect(existsSync(picture(t, 'd2', D2, 'dark'))).toBe(true);
  }, 120_000);
});

describe('the diagram pictures of a folder of pages', () => {
  test('every page\'s Mermaid and D2 blocks are drawn once, where the reading rules address them; nothing else is made', async () => {
    t = makeTalk(TALK);
    const dir = join(t.root, 'talks', t.talk);
    rmSync(join(dir, 'talk.md'));
    writeFileSync(join(dir, '26-12-14.md'), ['# Last week', '', '```mermaid', MERMAID, '```', ''].join('\n'));
    writeFileSync(join(dir, '26-12-21.md'), ['# This week', '', '```mermaid', MERMAID, '```', '', '```d2', D2, '```', '', '```mermaid', 'not a diagram', '```', ''].join('\n'));
    writeFileSync(join(dir, 'notes.txt'), '```d2\nq -> r\n```\n');
    const report = await buildPageDiagrams({ root: t.root, talk: t.talk });
    expect(report.pages).toEqual(['26-12-14.md', '26-12-21.md']);
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatch(/^26-12-21\.md line 12: the mermaid diagram did not draw: /);
    const key = { mermaid: diagramKey('mermaid', MERMAID), d2: diagramKey('d2', D2) };
    expect(report.made).toEqual([
      `cache/t/diagrams/${key.mermaid}-light.svg`,
      `cache/t/diagrams/${key.mermaid}-dark.svg`,
      `cache/t/diagrams/${key.d2}-light.svg`,
      `cache/t/diagrams/${key.d2}-dark.svg`,
    ]);
    for (const [lang, code] of [['mermaid', MERMAID], ['d2', D2]] as const) {
      expect(readFileSync(picture(t, lang, code, 'light'), 'utf8')).toContain('<svg');
      expect(readFileSync(picture(t, lang, code, 'dark'), 'utf8')).toContain('<svg');
    }
    expect(existsSync(join(t.root, '.cache', t.talk, 'index.json'))).toBe(false);
    // A second run finds every picture there and starts no browser.
    const again = await buildPageDiagrams({ root: t.root, talk: t.talk });
    expect(again.made).toEqual([]);
  }, 120_000);
});
