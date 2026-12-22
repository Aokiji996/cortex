import { describe, expect, it } from 'vitest';
import { parseTalk } from '../../src/reading';
import { PASTED_ITEMS, REGISTRY as LIBRARY } from '../../src/registry';
import { FILE, REGISTRY, allNodes, attr, codeRoot, elements, lineOf, runRules, talk, textOf } from './fixtures';

const opts = { registry: REGISTRY };
const read = (body: string) => parseTalk(talk(body), FILE, opts);

describe('AF-2 components are called by name', () => {
  it('AF-2/1 a line call becomes its component', () => {
    const { tree, warnings } = read('::chart{src="rmse.json"}');
    const [chart] = elements(tree, 'Chart');
    expect(chart?.type).toBe('mdxJsxFlowElement');
    expect(attr(chart, 'src')).toBe('rmse.json');
    expect(warnings).toEqual([]);
  });

  it('AF-2/2 a block call becomes its component holding the block content', () => {
    const { tree, warnings } = read(':::compare{mode=wipe}\n![Baseline](a.png)\n![Ours](b.png)\n:::');
    const [compare] = elements(tree, 'Compare');
    expect(compare?.type).toBe('mdxJsxFlowElement');
    expect(attr(compare, 'mode')).toBe('wipe');
    expect(allNodes(compare).filter((n) => n.type === 'image').map((n) => n.url)).toEqual(['a.png', 'b.png']);
    expect(warnings).toEqual([]);
  });

  it('AF-2/3 a call with braces inside a sentence becomes an inline component', () => {
    const { tree } = read('Inline :chart{src="x.json"} here.');
    const [chart] = elements(tree, 'Chart');
    expect(chart?.type).toBe('mdxJsxTextElement');
    expect(attr(chart, 'src')).toBe('x.json');
    expect(textOf(tree)).toBe('Inline  here.');
  });

  it('AF-2/4 a line component written as a block shows its contents and is reported', () => {
    const src = talk(':::chart{src="x.json"}\nInside.\n:::');
    const { tree, warnings } = parseTalk(src, FILE, opts);
    expect(elements(tree, 'Chart')).toEqual([]);
    expect(textOf(tree)).toBe('Inside.');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, ':::chart'));
    expect(warnings[0].message).toContain('::chart{');
  });

  it('AF-2/4 a block component written as a line prints as typed and is reported', () => {
    const src = talk('::compare{mode=wipe}');
    const { tree, warnings } = parseTalk(src, FILE, opts);
    expect(elements(tree, 'Compare')).toEqual([]);
    expect(textOf(tree)).toBe('::compare{mode=wipe}');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, '::compare'));
    expect(warnings[0].message).toMatch(/:::compare/);
  });

  it('AF-2/5 a block component\'s label reaches it as its label', () => {
    const { tree, warnings } = read(':::compare[Before/after]\n![Baseline](a.png)\n![Ours](b.png)\n:::');
    const [compare] = elements(tree, 'Compare');
    expect(attr(compare, 'label')).toBe('Before/after');
    expect(textOf(compare)).not.toContain('Before/after');
    expect(allNodes(compare).filter((n) => n.type === 'image').map((n) => n.url)).toEqual(['a.png', 'b.png']);
    expect(warnings).toEqual([]);
  });

  it('AF-2/6 a sentence call\'s label is its content', () => {
    const { tree, warnings } = read('See :chart[RMSE]{src="x.json"} here.');
    const [chart] = elements(tree, 'Chart');
    expect(chart?.type).toBe('mdxJsxTextElement');
    expect(attr(chart, 'src')).toBe('x.json');
    expect(textOf(chart)).toBe('RMSE');
    expect(warnings).toEqual([]);
  });

  it('AF-2/7 a line call\'s label is its content, as one paragraph', () => {
    const { tree, warnings } = read('::chart[RMSE]{src="x.json"}');
    const [chart] = elements(tree, 'Chart');
    expect(chart?.type).toBe('mdxJsxFlowElement');
    expect(attr(chart, 'src')).toBe('x.json');
    expect(chart.children.map((c: any) => c.type)).toEqual(['paragraph']);
    expect(textOf(chart)).toBe('RMSE');
    expect(warnings).toEqual([]);
  });
});

describe('AF-3 ordinary text prints as written', () => {
  it('AF-3/1 the colon sentence prints unchanged', () => {
    const sentence = 'Meet at 10:30, ratio 1:2, a:b, see std::vector, note:this, at 9:00am.';
    const { tree, warnings } = read(sentence);
    expect(textOf(tree)).toBe(sentence);
    expect(allNodes(tree).some((n) => n.type.startsWith('mdxJsx'))).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('AF-3/2 a bare component name after a colon is text', () => {
    const sentence = 'Output format:chart, then type:html here.';
    const { tree, warnings } = read(sentence);
    expect(textOf(tree)).toBe(sentence);
    expect(allNodes(tree).some((n) => n.type.startsWith('mdxJsx'))).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('AF-3/3 an unknown name with braces prints as typed and is reported', () => {
    const src = talk('See :splatt{src="x.sog"} now.');
    const { tree, warnings } = parseTalk(src, FILE, opts);
    expect(textOf(tree)).toBe('See :splatt{src="x.sog"} now.');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ file: FILE, line: lineOf(src, ':splatt') });
    expect(warnings[0].message).toContain(':splatt');
  });

  it('AF-3/4 an unknown line call prints as typed and is reported', () => {
    const src = talk('::unknownleaf{a=1}');
    const { tree, warnings } = parseTalk(src, FILE, opts);
    const para = allNodes(tree).find((n) => n.type === 'paragraph');
    expect(para && textOf(para)).toBe('::unknownleaf{a=1}');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, '::unknownleaf'));
    expect(warnings[0].message).toContain('::unknownleaf');
  });
});

describe('AF-4 attributes are checked against the table', () => {
  it('AF-4/1 an attribute the component does not have is reported and dropped', () => {
    const { tree, warnings } = read('::chart{scr="rmse.json"}');
    const [chart] = elements(tree, 'Chart');
    expect(attr(chart, 'scr')).toBeUndefined();
    expect(warnings.some((w) => w.message.includes('scr'))).toBe(true);
  });

  it('AF-4/2 a missing required attribute is reported', () => {
    const src = talk('::chart{}');
    const { warnings } = parseTalk(src, FILE, opts);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, '::chart'));
    expect(warnings[0].message).toMatch(/"src" is required/);
  });

  it('AF-4/3 a value outside the choices is reported with the choices', () => {
    const { warnings } = read(':::compare{mode=wipee}\n![a](a.png)\n:::');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('mode');
    expect(warnings[0].message).toContain('slider');
    expect(warnings[0].message).toContain('wipe');
  });

  it('AF-4/4 a number that is not a number is reported', () => {
    const { warnings } = read('::splat{src="media/g.ply" height=tall}');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toMatch(/height.*number/);
  });

  it('AF-4/5 a yes/no value is nothing, true or false', () => {
    const bad = read('::video{src="media/v.mp4" autoplay=maybe}');
    expect(bad.warnings).toHaveLength(1);
    expect(bad.warnings[0].message).toContain('autoplay');
    expect(read('::video{src="media/v.mp4" autoplay}').warnings).toEqual([]);
    expect(read('::video{src="media/v.mp4" autoplay=false}').warnings).toEqual([]);
  });

  it('AF-4/6 a default reaches the component as text', () => {
    // Defaults are filled by the media pass a build runs, not by the shared pass check reads.
    const { tree } = runRules(talk('::splat{src="media/g.ply"}'), 'deck', codeRoot({ 'talks/demo/media/g.ply': '' }));
    expect(attr(elements(tree, 'Splat')[0], 'height')).toBe('480');
  });

  it('AF-4 values reach the component as the text master wrote', () => {
    const { tree } = read('::splat{src="media/g.ply" height=300}');
    expect(attr(elements(tree, 'Splat')[0], 'height')).toBe('300');
  });
});

describe('AF-16 one table of names', () => {
  it('AF-16/1 without a table given, the library table is read', () => {
    // The first component of the table, as the scenario says, in its own form.
    const first = LIBRARY[0];
    expect(first, 'the library table is empty').toBeDefined();
    const required = first.attributes.filter((a) => a.required).map((a) => `${a.name}="x"`);
    const call = first.form === 'leaf' ? `::${first.name}{${required.join(' ')}}` : `:::${first.name}{${required.join(' ')}}\n![a](a.png)\n:::`;
    const { tree } = parseTalk(talk(call), FILE);
    expect(elements(tree, first.component)).toHaveLength(1);
  });
});

describe('CC-17 a comparison\'s sync', () => {
  const VIDEOS = '![A](a.mp4)\n![B](b.mp4)';
  it('CC-17/16 sync=false under the divider is reported on its line', () => {
    for (const call of [`:::compare{sync=false}\n${VIDEOS}\n:::`, `:::compare{mode=wipe sync=false}\n${VIDEOS}\n:::`]) {
      const src = talk(`## A\n\n${call}`);
      const { warnings } = parseTalk(src, FILE, { registry: LIBRARY });
      expect(warnings, call).toEqual([expect.objectContaining({ line: lineOf(src, ':::compare'), message: expect.stringContaining('side by side or in a grid') })]);
    }
  });

  it('CC-16 items that do not fit the mode are reported on the block\'s line, with the card\'s words', () => {
    const cases: [string, string][] = [
      [`:::compare{mode=slider}\n${VIDEOS}\n![C](c.mp4)\n:::`, 'A divider compares two pictures or two videos; this one has three videos. Write mode=grid, or leave the mode out.'],
      [':::compare{mode=wipe}\n![A](a.png)\n![B](b.mp4)\n:::', 'A divider compares two pictures or two videos; this one has a picture and a video. Write mode=grid, or leave the mode out.'],
      [':::compare{mode=wipe}\n![A](a.png)\n::chart[B]{src="b.json"}\n:::', 'A divider compares two pictures or two videos; this one has a picture and a chart. Write mode=grid, or leave the mode out.'],
      [':::compare\n![A](a.png)\n:::', 'A comparison needs two items or more; this one has one.'],
      [':::compare{columns=0}\n![A](a.png)\n![B](b.png)\n![C](c.png)\n:::', '"columns" is a whole number from 1 up; this one is 0.'],
    ];
    for (const [call, card] of cases) {
      const src = talk(`## A\n\n${call}`);
      const messages = parseTalk(src, FILE, { registry: LIBRARY }).warnings.filter((w) => w.line === lineOf(src, ':::compare')).map((w) => w.message);
      expect(messages, call).toContain(`this comparison shows a card instead of its items: ${card}`);
    }
    // What today's rules took draws as it did, and what they refused is a grid now: any number, any mix.
    for (const fine of [
      `:::compare\n${VIDEOS}\n:::`,
      `:::compare{mode=grid}\n${VIDEOS}\n:::`,
      ':::compare\n![A](a.png)\n![B](b.png)\n![C](c.png)\n![D](d.png)\n![E](e.png)\n![F](f.png)\n![G](g.png)\n:::',
      ':::compare{mode=side}\n![A](a.png)\n![B](b.mp4)\n:::',
      ':::compare{columns=3}\n::chart[Ours]{src="a.json"}\n::chart[Baseline]{src="b.json"}\n::svg[Arrow]{src="c.svg"}\n![Photo](d.png)\n:::',
      ':::compare\n::splat[30k]{src="a.ply"}\n::splat[60k]{src="b.ply"}\n::pointcloud[LiDAR]{src="c.pcd"}\n::html[Widget]{src="w.html"}\n:::',
    ]) {
      expect(parseTalk(talk(`## A\n\n${fine}`), FILE, { registry: LIBRARY }).warnings, fine).toEqual([]);
    }
  });

  it('CC-16 pasted items in a comparison are reported in the card\'s words, quoted or not', () => {
    // The card's own words, as the deck and the page show them.
    const PASTED = `this comparison shows a card instead of its items: ${PASTED_ITEMS}`;
    const pasted = (n: number) => Array.from({ length: n }, (_, i) => `<video src="v${i}.mp4" data-src="v${i}.mp4"></video>`).join('\n');
    // Written without quotes, a pasted address is an item too.
    const bare = talk('## A\n\n:::compare{mode=side}\n<video src=a.mp4></video>\n<video src=b.mp4></video>\n:::');
    expect(parseTalk(bare, FILE, { registry: LIBRARY }).warnings.map((w) => w.message)).toEqual([PASTED]);
    const three = talk(`## A\n\n:::compare{sync=false}\n${pasted(3)}\n:::`);
    expect(parseTalk(three, FILE, { registry: LIBRARY }).warnings.map((w) => w.message)).toEqual([
      expect.stringContaining(PASTED),
    ]);
    // A card is all the deck shows, so no sync line comes with it.
    const two = talk(`## A\n\n:::compare{sync=false}\n${pasted(2)}\n:::`);
    expect(parseTalk(two, FILE, { registry: LIBRARY }).warnings.map((w) => w.message)).toEqual([PASTED]);
  });

  it('CC-16 every item the comparison takes for one not written as an image line or a call of the talk\'s files gets the card\'s words', () => {
    const CARD = `this comparison shows a card instead of its items: ${PASTED_ITEMS}`;
    for (const items of [
      // An image line naming a web address, or a file outside talks/: the reading rules leave it a plain picture.
      '![A](https://e.org/a.png)\n![B](b.png)',
      '![A](../../a.png)\n![B](b.png)',
      // A call naming a web address, or a file outside talks/.
      '::video[A]{src="https://e.org/a.mp4"}\n::video[B]{src="b.mp4"}',
      '::chart[A]{src="../../a.json"}\n::chart[B]{src="b.json"}',
    ]) {
      const src = talk(`## A\n\n:::compare\n${items}\n:::`);
      const messages = parseTalk(src, FILE, { registry: LIBRARY }).warnings.filter((w) => w.line === lineOf(src, ':::compare'));
      expect(messages.map((w) => w.message), items).toEqual([CARD]);
    }
    // The calls a comparison takes, naming files of the talk, are its own items.
    expect(parseTalk(talk('## A\n\n:::compare\n::video[A]{src="a.mp4"}\n::video[B]{src="b.mp4"}\n:::'), FILE, { registry: LIBRARY }).warnings).toEqual([]);
    // The card names each of them.
    expect(PASTED_ITEMS).toMatch(/web address/);
    expect(PASTED_ITEMS).toMatch(/component/);
    expect(PASTED_ITEMS).toMatch(/talks\//);
  });

  it('CC-16 a picture written //host/… in a comparison is a web address and gets the card\'s words', () => {
    const src = talk('## A\n\n:::compare\n![A](//cdn.example.org/a.png)\n![B](b.png)\n:::');
    expect(parseTalk(src, FILE, { registry: LIBRARY }).warnings.map((w) => w.message)).toEqual([
      `this comparison shows a card instead of its items: ${PASTED_ITEMS}`,
    ]);
  });

  it('CC-16 pictures written by reference are the comparison\'s own items, as image lines are', () => {
    const src = talk('## A\n\n:::compare\n![A][a]\n![B][b]\n:::\n\n[a]: a.png\n[b]: b.png');
    expect(parseTalk(src, FILE, { registry: LIBRARY }).warnings).toEqual([]);
    const three = talk('## A\n\n:::compare{mode=slider}\n![A][a]\n![B][a]\n![C][a]\n:::\n\n[a]: a.png');
    expect(parseTalk(three, FILE, { registry: LIBRARY }).warnings.map((w) => w.message)).toEqual([
      'this comparison shows a card instead of its items: A divider compares two pictures or two videos; this one has three pictures. Write mode=grid, or leave the mode out.',
    ]);
  });

  it('CC-16 words in pasted HTML that only look like an address are no item', () => {
    const src = talk('## A\n\n:::compare\n![A](a.png)\n![B](b.png)\n<p title="src=old.png">src=new.png</p>\n:::');
    expect(parseTalk(src, FILE, { registry: LIBRARY }).warnings).toEqual([]);
  });

  it('CC-16 an address inside a pasted HTML comment is no item', () => {
    const src = talk('## A\n\n:::compare\n![A](a.png)\n<!-- <img src="old.png"> -->\n![B](b.png)\n:::');
    expect(parseTalk(src, FILE, { registry: LIBRARY }).warnings).toEqual([]);
  });

  it('CC-17 sync=false on a comparison without a video is reported as applying to videos only', () => {
    const src = talk(`## A\n\n:::compare{sync=false}\n![A](a.png)\n![B](b.png)\n:::`);
    expect(parseTalk(src, FILE, { registry: LIBRARY }).warnings).toEqual([
      expect.objectContaining({ line: lineOf(src, ':::compare'), message: 'sync applies to videos only: this comparison holds none, so sync=false changes nothing' }),
    ]);
    // A picture and a video side by side: the video plays on its own, nothing to report.
    const mixed = talk(`## A\n\n:::compare{mode=side sync=false}\n![A](a.mp4)\n![B](b.png)\n:::`);
    expect(parseTalk(mixed, FILE, { registry: LIBRARY }).warnings).toEqual([]);
  });

  it('CC-17/15 sync=false side by side or in a grid is no problem', () => {
    for (const call of [`:::compare{mode=side sync=false}\n${VIDEOS}\n:::`, `:::compare{sync=false}\n${VIDEOS}\n![C](c.mp4)\n:::`]) {
      expect(parseTalk(talk(`## A\n\n${call}`), FILE, { registry: LIBRARY }).warnings, call).toEqual([]);
    }
  });
});
