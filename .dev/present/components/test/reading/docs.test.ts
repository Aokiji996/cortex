import { describe, expect, it } from 'vitest';
import { allNodes, attr, codeRoot, componentsOf, elements, runRules, talk, textOf } from './fixtures';

const headings = (tree: any) => allNodes(tree).filter((n) => n.type === 'heading').map((h) => [h.depth, textOf(h)]);

describe('AF-10 the page mapping', () => {
  it('AF-10/1 headings move one level down, never past the sixth', () => {
    const { tree } = runRules(talk('# Results\n\n## Depth\n\n### Detail\n\n###### Deepest'), 'docs');
    expect(headings(tree)).toEqual([
      [2, 'Results'],
      [3, 'Depth'],
      [4, 'Detail'],
      [6, 'Deepest'],
    ]);
  });

  it('AF-10/2 slide breaks are dropped', () => {
    const { tree } = runRules(talk('## A\n\nFirst.\n\n---\n\nSecond.'), 'docs');
    expect(allNodes(tree).some((n) => n.type === 'thematicBreak')).toBe(false);
    expect(textOf(tree)).toBe('AFirst.Second.');
  });

  it('AF-10/3 settings leave the heading on the page', () => {
    const { tree } = runRules(talk('## Results {background=#123456}'), 'docs');
    expect(headings(tree)).toEqual([[3, 'Results']]);
  });

  it('AF-10 the frontmatter never reaches the page', () => {
    const { tree } = runRules(talk('## A'), 'docs');
    expect(JSON.stringify(tree)).not.toContain('"yaml"');
  });
});

describe('a page that stands for itself', () => {
  it('keeps its headings at their level and its rules as rules', () => {
    const { tree } = runRules('# Week 51\n\n## Depth\n\nFirst.\n\n---\n\nSecond.\n', 'page', codeRoot(), { path: 'talks/demo/26-12-21.md' });
    expect(headings(tree)).toEqual([
      [1, 'Week 51'],
      [2, 'Depth'],
    ]);
    expect(allNodes(tree).filter((n) => n.type === 'thematicBreak')).toHaveLength(1);
  });

  it('reads its blocks as the docs style does', () => {
    const src = ':::speaker\nNOTES\n:::\n\n:::deck-only\nDECK\n:::\n\n:::docs-only\nPAGE\n:::\n\n:::steps\n- one\n:::\n';
    const { tree } = runRules(src, 'page', codeRoot(), { path: 'talks/demo/26-12-21.md' });
    expect(textOf(tree)).toBe('PAGEone');
  });

  it('gives a call its file and no still picture; the docs style gives one', () => {
    const root = codeRoot({ 'talks/demo/media/garden.ply': '' });
    const src = '::splat{src="media/garden.ply"}\n';
    const page = elements(runRules(src, 'page', root, { path: 'talks/demo/26-12-21.md' }).tree, 'Splat')[0];
    expect(attr(page, 'src')).toBe('talks/demo/media/garden.ply');
    expect(attr(page, 'still')).toBeUndefined();
    const docs = elements(runRules(src, 'docs', root).tree, 'Splat')[0];
    expect(attr(docs, 'still')).toMatch(/^cache\/demo\/stills\/.+\.png$/);
  });
});

describe('AF-13 one talk, the same text in both styles', () => {
  it('AF-13/1 a sample talk with every block and all eight content types reads the same in both styles', () => {
    const root = codeRoot({
      'talks/demo/rmse.json': '{"data":[]}',
      'talks/demo/plot.png': '',
      'talks/demo/figure.svg': '<svg/>',
      'talks/demo/widget.html': '<p>w</p>',
      'talks/demo/media/garden.ply': '',
      'talks/demo/media/cloud.ply': '',
      'talks/demo/media/talk.mp4': '',
      'talks/demo/media/a.mp4': '',
      'talks/demo/media/b.mp4': '',
      'talks/demo/a.png': '',
      'talks/demo/b.png': '',
      'talks/demo/fig/x.png': '',
    });
    const src = talk(
      [
        '# Results',
        '',
        '## Depth error drops',
        '',
        'Meet at 10:30, ratio 1:2, a:b, note:this, at 9:00am. Output format:chart, then type:html here.',
        '',
        'Our method cuts the error by $\\approx 30\\%$, costing \\$5.',
        '',
        '$$',
        'e = \\frac{1}{n}\\sum_i |d_i|',
        '$$',
        '',
        'A <span style="color:red">pasted</span> word and <img src="fig/x.png">.',
        '',
        '```mermaid',
        'flowchart TD',
        '  A --> B',
        '```',
        '',
        '```d2',
        'x -> y',
        '```',
        '',
        '::chart{src="rmse.json"}',
        '',
        '![A plot](plot.png "The plot")',
        '',
        '::svg{src="figure.svg"}',
        '',
        '::html{src="widget.html"}',
        '',
        '---',
        '',
        '::splat{src="media/garden.ply" view="front.json"}',
        '',
        '::pointcloud{src="media/cloud.ply" points=100000}',
        '',
        '## Side by side {background=#101010}',
        '',
        ':::compare[Images]{mode=slider}',
        '![Baseline](a.png)',
        '![Ours](b.png)',
        ':::',
        '',
        ':::compare[Videos]{mode=wipe}',
        '![Baseline](media/a.mp4)',
        '![Ours](media/b.mp4)',
        ':::',
        '',
        '::video{src="media/talk.mp4" autoplay}',
        '',
        ':::steps',
        '- First, the undistortion step',
        '- Then, the joint refinement',
        '',
        'And a closing line.',
        ':::',
        '',
        ':::note[A note]',
        'Noted.',
        ':::',
        '',
        ':::tip[A tip]',
        'Tipped.',
        ':::',
        '',
        ':::info[Some info]',
        'Informed.',
        ':::',
        '',
        ':::warning[A warning]',
        'Warned.',
        ':::',
        '',
        ':::danger[A danger]',
        'Endangered.',
        ':::',
        '',
        ':::speaker',
        'Speaker only words.',
        ':::',
        '',
        ':::deck-only',
        'Deck only words.',
        ':::',
        '',
        ':::docs-only',
        'Page only words.',
        ':::',
      ].join('\n'),
    );
    const deck = runRules(src, 'deck', root).tree;
    const page = runRules(src, 'docs', root).tree;
    // The notes and the one-style blocks are the only parts allowed to differ (AF-9).
    const deckText = textOf(deck);
    const pageText = textOf(page);
    for (const words of ['Speaker only words.', 'Deck only words.']) expect(deckText).toContain(words);
    expect(pageText).toContain('Page only words.');
    const shared = (text: string) =>
      ['Speaker only words.', 'Deck only words.', 'Page only words.'].reduce((t, w) => t.replace(w, ''), text);
    expect(shared(deckText)).toBe(shared(pageText));
    expect(deckText).toContain('Meet at 10:30, ratio 1:2, a:b, note:this, at 9:00am. Output format:chart, then type:html here.');
    // Every component, with its attributes, in the same order in both.
    const calls = (tree: any) =>
      allNodes(tree)
        .filter((n) => (n.type === 'mdxJsxFlowElement' || n.type === 'mdxJsxTextElement') && n.name !== 'Slide')
        .map((n) => [
          n.name,
          Object.fromEntries(
            (n.attributes ?? []).map((a: any) => [a.name, typeof a.value === 'string' || a.value == null ? a.value : { expression: a.value.value }]),
          ),
        ]);
    expect(calls(deck)).toEqual(calls(page));
    expect(componentsOf(deck)).toEqual([
      'Diagram', 'Diagram', 'Chart', 'Image', 'Svg', 'HtmlFrame', 'Splat', 'PointCloud',
      'Compare', 'Image', 'Image', 'Compare', 'Image', 'Image', 'Video',
    ]);
  });

  it('AF-13/2 both builds report the same warning and neither fails', () => {
    const src = talk('## A\n\nSee :splatt{src="x.sog"} now.');
    const deck = runRules(src, 'deck');
    const page = runRules(src, 'docs');
    expect(deck.messages).toHaveLength(1);
    expect(deck.messages[0]).toContain(':splatt');
    expect(page.messages).toEqual(deck.messages);
  });

  it('AF-13/3 the builds leave frontmatter problems to check', () => {
    expect(runRules('## A\n\nText.\n', 'docs').messages).toEqual([]);
    expect(runRules('## A\n\nText.\n', 'deck').messages).toEqual([]);
  });
});
