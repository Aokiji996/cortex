import { describe, expect, it } from 'vitest';
import { figureCaptions, parseTalk, talkReferences } from '../../src/reading';
import { FILE, REGISTRY, lineOf, talk } from './fixtures';

const CODE = 'flowchart TD\n  A --> B';

describe('AF-15 what a talk refers to', () => {
  it('AF-15/1 lists calls, diagrams and files, each with its line', () => {
    const src = talk(
      ['::splat{src="media/garden.ply" view="front.json"}', '', '```mermaid', CODE, '```', '', '![x](plot.png)'].join('\n'),
    );
    const refs = talkReferences(parseTalk(src, FILE, { registry: REGISTRY }));
    const splatLine = lineOf(src, '::splat');
    expect(refs.calls).toEqual([
      { name: 'splat', attributes: { src: 'media/garden.ply', view: 'front.json' }, line: splatLine },
    ]);
    expect(refs.diagrams).toEqual([{ lang: 'mermaid', code: CODE, line: lineOf(src, '```mermaid') }]);
    expect(refs.files).toEqual([
      { path: 'media/garden.ply', line: splatLine, call: 'splat', attribute: 'src' },
      { path: 'front.json', line: splatLine, call: 'splat', attribute: 'view' },
      { path: 'plot.png', line: lineOf(src, 'plot.png') },
    ]);
  });

  it('AF-15 an attribute the component does not have is not listed', () => {
    const refs = talkReferences(parseTalk(talk('::splat{src="a.ply" scr="b"}'), FILE, { registry: REGISTRY }));
    expect(refs.calls.map((c) => c.attributes)).toEqual([{ src: 'a.ply' }]);
  });

  it('AF-15/2 images inside compare and the src and href of pasted HTML are files', () => {
    const src = talk(
      [':::compare', '![Baseline](runs/a.mp4)', '![Ours](runs/b.mp4)', ':::', '', '<div><img src="fig/x.png"> <a href=\'paper.pdf\'>paper</a></div>', '', 'A <a href="https://example.org">link</a> and <a href="#top">top</a>.'].join('\n'),
    );
    const refs = talkReferences(parseTalk(src, FILE, { registry: REGISTRY }));
    expect(refs.files).toEqual([
      { path: 'runs/a.mp4', line: lineOf(src, 'runs/a.mp4') },
      { path: 'runs/b.mp4', line: lineOf(src, 'runs/b.mp4') },
      { path: 'fig/x.png', line: lineOf(src, 'fig/x.png') },
      { path: 'paper.pdf', line: lineOf(src, 'paper.pdf') },
    ]);
  });

  it('AF-15 a data attribute is a file with its call and attribute, and a block call carries its content', () => {
    const src = talk('::chart{src="rmse.json"}\n\n:::compare\n![A](a.png)\n![B](b.png)\n:::');
    const refs = talkReferences(parseTalk(src, FILE, { registry: REGISTRY }));
    expect(refs.files[0]).toEqual({ path: 'rmse.json', line: lineOf(src, '::chart'), call: 'chart', attribute: 'src' });
    expect(refs.calls.map((c) => [c.name, c.content])).toEqual([
      ['chart', undefined],
      ['compare', '![A](a.png)\n![B](b.png)'],
    ]);
  });

  it('AF-15/3 web addresses are not files', () => {
    const src = talk('![logo](https://example.org/logo.png)\n\n::video{src="https://example.org/v.mp4"}');
    const refs = talkReferences(parseTalk(src, FILE, { registry: REGISTRY }));
    expect(refs.files).toEqual([]);
  });

  it('AF-15/3 a picture or a path written //host/… is a web address, no file', () => {
    const src = talk('![cdn](//cdn.example.org/logo.png)\n\n::video{src="//cdn.example.org/v.mp4"}');
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([]);
  });

  it('AF-15 a picture written by reference names its file on its own line; a definition a link uses names it on its line too', () => {
    const src = talk('![x][a]\n\n![y][b] and [the file][b]\n\n[a]: plot.png\n[b]: other.png');
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([
      { path: 'plot.png', line: lineOf(src, '![x]') },
      { path: 'other.png', line: lineOf(src, '![y]') },
      { path: 'other.png', line: lineOf(src, '[b]: other.png') },
    ]);
  });

  it('AF-15 a link definition nothing uses names its file on its line, as AF-15 lists every definition', () => {
    const src = talk('Words.\n\n[unused]: gone.pdf');
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([{ path: 'gone.pdf', line: lineOf(src, '[unused]') }]);
  });

  it('AF-15/4 an image address names the file on disk', () => {
    const refs = talkReferences(parseTalk(talk('![x](my%20plot.png)'), FILE, { registry: REGISTRY }));
    expect(refs.files.map((f) => f.path)).toEqual(['my plot.png']);
  });

  it('AF-15 a Markdown link to a file beside the talk names that file', () => {
    const src = talk(
      [
        'Read [the paper](paper.pdf), [page two](docs/my%20notes.pdf#page=2) and [the clip][clip].',
        '',
        'Not files: [notes](notes.md), [more](sub/more.mdx#top), [site](https://example.org/a.pdf), [top](#top), [home](/docs/intro), [mail](mailto:a@b.c).',
        '',
        'Outside: [other](../../outside.pdf).',
        '',
        '[clip]: media/clip.mp4 "The clip"',
      ].join('\n'),
    );
    const refs = talkReferences(parseTalk(src, FILE, { registry: REGISTRY }));
    expect(refs.files).toEqual([
      { path: 'paper.pdf', line: lineOf(src, 'paper.pdf') },
      { path: 'docs/my notes.pdf', line: lineOf(src, 'paper.pdf') },
      { path: '../../outside.pdf', line: lineOf(src, 'outside.pdf') },
      { path: 'media/clip.mp4', line: lineOf(src, '[clip]:') },
    ]);
  });

  it('AF-15 a link to a Markdown file under another ending is not a file', () => {
    const src = talk('See [notes](notes.markdown), [the page](page.MDX) and [the plan](PLAN.Markdown#top).');
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([]);
  });

  it('AF-15 an address in pasted HTML names its file as a Markdown link does', () => {
    const src = talk(
      '<div><img src="fig/x.png?v=2"> <a href="my%20paper.pdf#page=3">p</a> <a href="notes.md">n</a> <a href="?q=1">q</a></div>',
    );
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([
      { path: 'fig/x.png', line: lineOf(src, '<div>') },
      { path: 'my paper.pdf', line: lineOf(src, '<div>') },
    ]);
  });

  it('AF-15 only an attribute of a tag names a file: never words inside an attribute\'s value or between tags', () => {
    const src = talk('<div title="href=gone.md src=old.png">see src=old.png and <pre>&lt;a href="x.pdf"&gt;</pre> <a\nhref="ok.pdf">ok</a></div>');
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([{ path: 'ok.pdf', line: lineOf(src, '<div title') + 1 }]);
  });

  it('AF-15 an address in pasted HTML written without quotes is a file too; one in a comment or a data- attribute is not', () => {
    const src = talk('<div><img src=fig/x.png> <a href=my%20paper.pdf>p</a> <img data-src=y.png> <!-- <img src="old.png"> --></div>');
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([
      { path: 'fig/x.png', line: lineOf(src, '<div>') },
      { path: 'my paper.pdf', line: lineOf(src, '<div>') },
    ]);
  });

  it('AF-15/8 a link to a folder names no file, and an image\'s query or fragment is not part of its file', () => {
    const src = talk('See [beta](../beta/), [media](media/), [all](..), [here](.) and <a href="../beta/">b</a>.\n\n![x](fig.png?v=2) ![y](my%20plot.png#a)');
    expect(talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files).toEqual([
      { path: 'fig.png', line: lineOf(src, 'fig.png') },
      { path: 'my plot.png', line: lineOf(src, 'fig.png') },
    ]);
  });

  it('AF-15 a picture linked to its own file is one file on its line, as check reads the list', () => {
    const src = talk('A figure [![x](a.png)](a.png) and [again](a.png).\n\nOn its own: ![y](a.png)');
    // check reads the files of talkReferences(parseTalk(source, file)).
    const files = talkReferences(parseTalk(src, FILE, { registry: REGISTRY })).files;
    expect(files).toEqual([
      { path: 'a.png', line: lineOf(src, 'A figure') },
      { path: 'a.png', line: lineOf(src, 'On its own') },
    ]);
  });
  it('lists every figure with the caption written for it: calls, diagram blocks and pictures alone in their paragraph', () => {
    const src = talk(
      [
        '::chart{src="loss.json" caption="The loss by step"}',
        '',
        '::video[A label is no caption]{src="clip.mp4"}',
        '',
        ':::compare[Before and after]',
        '![before](a.png)',
        '![after](b.png)',
        ':::',
        '',
        ':::compare[A label]{caption="The caption wins"}',
        '![before](a.png)',
        '![after](b.png)',
        ':::',
        '',
        '```mermaid caption="From data to depth"',
        CODE,
        '```',
        '',
        '```d2',
        'a -> b',
        '```',
        '',
        '![The depth map](a.png)',
        '',
        '![alt](a.png "The title")',
        '',
        '![](a.png)',
        '',
        'In a sentence ![mark](a.png) it is no figure.',
      ].join('\n'),
    );
    expect(figureCaptions(parseTalk(src, FILE))).toEqual([
      { kind: 'chart', line: lineOf(src, '::chart'), caption: 'The loss by step' },
      { kind: 'video', line: lineOf(src, '::video'), caption: '' },
      { kind: 'compare', line: lineOf(src, ':::compare[Before'), caption: 'Before and after' },
      { kind: 'compare', line: lineOf(src, ':::compare[A label]'), caption: 'The caption wins' },
      { kind: 'diagram', line: lineOf(src, '```mermaid'), caption: 'From data to depth' },
      { kind: 'diagram', line: lineOf(src, '```d2'), caption: '' },
      { kind: 'picture', line: lineOf(src, '![The depth map]'), caption: 'The depth map' },
      { kind: 'picture', line: lineOf(src, '![alt]'), caption: 'The title' },
      { kind: 'picture', line: lineOf(src, '![](a.png)'), caption: '' },
    ]);
  });
});
