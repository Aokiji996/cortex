// The check of a progress page: the reading rules' problems and the files the page names.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { checkPage, placeOfPage, problemLine } from '../src/check';
import { main } from '../src/cli';
import { makeProgressProject, type ProgressProject } from './progress-fixture';

let p: ProgressProject;
beforeEach(() => {
  p = makeProgressProject();
});
afterEach(() => p.remove());

const PAGE = 'openspec/progress/demo/26-12-21.md';

/** The problems of a page with this text, as lines. */
function problems(text: string): { line: string; stops: boolean }[] {
  const file = p.put(PAGE, text);
  return checkPage(file, placeOfPage(file)).map((problem) => ({ line: problemLine(problem), stops: problem.stops }));
}

describe('where a page\'s files are', () => {
  test('a page names its project and that project\'s media folder by its own path', () => {
    expect(placeOfPage('/w/progress/openspec/progress/atlas/26-12-21.md')).toEqual({ project: 'atlas', media: '/w/progress/media/atlas' });
  });

  test('a file that is no progress page is refused, naming it', () => {
    for (const file of ['/w/progress/openspec/notes/26-12-21.md', '/w/progress/openspec/progress/26-12-21.md', '/w/progress/openspec/progress/atlas/deep/x.md', '/w/progress/openspec/progress/atlas/fig.png']) {
      expect(() => placeOfPage(file), file).toThrow(file);
    }
  });
});

describe('checkPage', () => {
  test('a page whose files are all there has no problem, and needs no frontmatter', () => {
    p.copy('chart.json', 'media/demo/chart.json');
    p.copy('a.png', 'media/demo/run 1/a.png');
    p.copy('b.png', 'openspec/progress/demo/beside.png');
    const text = ['# Week 51', '', '::chart{src="media/chart.json" caption="The loss by step"}', '', '![a](media/run%201/a.png) ![b](beside.png)', '', 'See [last week](26-12-14.md) and [the site](https://example.org).', ''].join('\n');
    expect(problems(text)).toEqual([]);
  });

  test('a figure without a caption is a hole: a component, a comparison, a diagram, a picture alone in its paragraph', () => {
    p.copy('chart.json', 'media/demo/chart.json');
    p.copy('a.png', 'media/demo/a.png');
    p.copy('b.png', 'media/demo/b.png');
    const text = [
      '# W',
      '',
      '::chart{src="media/chart.json"}',
      '',
      '::chart{src="media/chart.json" caption="  "}',
      '',
      ':::compare',
      '![a](media/a.png)',
      '![b](media/b.png)',
      ':::',
      '',
      '```mermaid',
      'flowchart LR',
      '  a --> b',
      '```',
      '',
      '![](media/a.png)',
      '',
    ].join('\n');
    const why = 'master comments on a figure by its caption, one sentence that says what it shows';
    expect(problems(text)).toEqual([
      { line: `26-12-21.md:3: chart has no caption: ${why}; write caption="<caption>" in the call`, stops: true },
      { line: `26-12-21.md:5: chart has no caption: ${why}; write caption="<caption>" in the call`, stops: true },
      { line: `26-12-21.md:7: compare has no caption: ${why}; write caption="<caption>" in the call`, stops: true },
      { line: `26-12-21.md:12: the diagram has no caption: ${why}; write it after the language, \`\`\`mermaid caption="<caption>"`, stops: true },
      { line: `26-12-21.md:17: the picture has no caption: ${why}; write it in the brackets, ![<caption>](<file>)`, stops: true },
    ]);
  });

  test('a caption is written in the call, as a comparison\'s label, after a diagram\'s language, as a picture\'s words or its title; a picture inside a sentence needs none', () => {
    p.copy('chart.json', 'media/demo/chart.json');
    p.copy('a.png', 'media/demo/a.png');
    p.copy('b.png', 'media/demo/b.png');
    const text = [
      '# W',
      '',
      "::chart{src=\"media/chart.json\" caption='The loss by step'}",
      '',
      ':::compare[Before and after]',
      '![a](media/a.png)',
      '![b](media/b.png)',
      ':::',
      '',
      '```mermaid caption="From data to depth"',
      'flowchart LR',
      '  a --> b',
      '```',
      '',
      '![The depth map](media/a.png)',
      '',
      '![](media/a.png "The depth map of frame 12")',
      '',
      'The mark ![](media/b.png) stands in a sentence.',
      '',
    ].join('\n');
    expect(problems(text)).toEqual([]);
  });

  test('a comparison of any items and any number takes calls with their labels; only it needs a caption, and its items\' files are looked for', () => {
    for (const f of ['chart.json', 'a.png', 'b.png', 'c.png', 'figure.svg', 'splat.ply', 'cloud.pcd']) p.copy(f, `media/demo/${f}`);
    const text = [
      '# W',
      '',
      ':::compare{caption="Three pictures, the same place in each"}',
      '![Ours](media/a.png)',
      '![Baseline](media/b.png)',
      '![Ground truth](media/c.png)',
      ':::',
      '',
      ':::compare{caption="The loss of three runs" columns=3}',
      '::chart[Run 1]{src="media/chart.json"}',
      '::chart[Run 2]{src="media/chart.json"}',
      '::svg[The arrow]{src="media/figure.svg"}',
      ':::',
      '',
      ':::compare{caption="The scene at two steps, and the scan"}',
      '::splat[30k steps]{src="media/splat.ply"}',
      '::splat[60k steps]{src="media/splat.ply"}',
      '::pointcloud[LiDAR]{src="media/cloud.pcd"}',
      ':::',
      '',
    ].join('\n');
    expect(problems(text)).toEqual([]);
    expect(problems(text.replace('media/cloud.pcd', 'media/gone.pcd'))).toEqual([
      { line: '26-12-21.md:18: media file "media/gone.pcd" is not found: media/demo/gone.pcd does not exist', stops: true },
    ]);
    expect(problems(text.replace('{caption="The loss of three runs" columns=3}', '{columns=3}'))).toEqual([
      expect.objectContaining({ line: expect.stringMatching(/^26-12-21\.md:9: compare has no caption/) }),
    ]);
  });

  test('a media file that is not found is named with the folder it was looked for in', () => {
    expect(problems('# W\n\n::chart{src="media/gone.json" caption="The loss"}\n\n![x](media/sub/gone.png)\n')).toEqual([
      { line: '26-12-21.md:3: media file "media/gone.json" is not found: media/demo/gone.json does not exist', stops: true },
      { line: '26-12-21.md:5: media file "media/sub/gone.png" is not found: media/demo/sub/gone.png does not exist', stops: true },
    ]);
  });

  test('a component\'s file that is no media file is said so, also when it exists beside the page', () => {
    p.copy('chart.json', 'openspec/progress/demo/chart.json');
    expect(problems('# W\n\n::chart{src="chart.json" caption="The loss"}\n')).toEqual([
      { line: '26-12-21.md:3: "chart.json" is not a media file: a component\'s file is a file of media/demo/, named media/<file>', stops: true },
    ]);
  });

  test('a picture beside the page that does not exist, and a path that leaves the page\'s folder', () => {
    const found = problems('# W\n\n![x](gone.png)\n\n![y](../other/y.png)\n\n::video{src="../../../media/demo/clip.mp4" caption="A run"}\n');
    expect(found.map((f) => f.line)).toEqual([
      '26-12-21.md:3: file "gone.png" does not exist',
      expect.stringMatching(/^26-12-21\.md:5: "\.\.\/other\/y\.png" leaves the page's folder/),
      expect.stringMatching(/^26-12-21\.md:7: "\.\.\/\.\.\/\.\.\/media\/demo\/clip\.mp4" leaves the page's folder/),
    ]);
    expect(found.every((f) => f.stops)).toBe(true);
  });

  test('a component that names a web address is said so: the hub loads no file from the web', () => {
    expect(problems('# W\n\n::video{src="https://example.org/clip.mp4" caption="A run"}\n')).toEqual([
      { line: expect.stringMatching(/^26-12-21\.md:3: video names a web address \(https:\/\/example\.org\/clip\.mp4\)/), stops: true },
    ]);
  });

  test('a problem of the reading rules is a note unless it hides what follows it', () => {
    p.copy('chart.json', 'media/demo/chart.json');
    const found = problems('# W\n\n::chart{src="media/chart.json" colour="red" caption="The loss"}\n\nText <textarea>left open.\n\nHidden.\n');
    expect(found.length).toBeGreaterThanOrEqual(2);
    const open = found.find((f) => f.line.includes('<textarea> is never closed'));
    expect(open?.stops).toBe(true);
    const unknown = found.find((f) => f.line.startsWith('26-12-21.md:3:'));
    expect(unknown, JSON.stringify(found)).toBeDefined();
    expect(unknown?.stops).toBe(false);
  });

  test('a page that is not there is one problem', () => {
    const file = `${p.repo}/${PAGE}`;
    const found = checkPage(file, placeOfPage(file));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 1, stops: true });
    expect(found[0].message).toMatch(/^the page could not be read: /);
  });
});

describe('the check command', () => {
  const run = async (...args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(['check', ...args], { workspace: p.top, present: p.top, env: {} }, { out: (l) => out.push(l), err: (l) => err.push(l) }, async () => {
      throw new Error('the check builds nothing');
    });
    return { code, out, err };
  };

  test('clean pages: exit 0 and one line saying so', async () => {
    const a = p.put(PAGE, '# W\n\nText.\n');
    const b = p.put('openspec/progress/demo/26-12-14.md', '# V\n');
    expect(await run(a, b)).toEqual({ code: 0, out: ['2 pages checked: nothing would leave a hole'], err: [] });
  });

  test('a hole: its line and exit 1', async () => {
    const a = p.put(PAGE, '# W\n\n::splat{src="media/gone.spz" caption="The garden"}\n');
    const { code, out } = await run(a);
    expect(code).toBe(1);
    expect(out).toEqual(['26-12-21.md:3: media file "media/gone.spz" is not found: media/demo/gone.spz does not exist']);
  });

  test('a file that is no progress page, or no page at all: one plain line and exit 1', async () => {
    expect(await run(p.put('notes.md', '# N\n'))).toMatchObject({ code: 1, out: [] });
    expect((await run()).code).toBe(1);
  });
});
