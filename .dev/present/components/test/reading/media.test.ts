import { describe, expect, it } from 'vitest';
import { diagramKey, stillKey } from '../../src/cache';
import { DIAGRAM_COMPONENT, IMAGE_COMPONENT } from '../../src/reading';
import { allNodes, attr, codeRoot, elements, lineOf, runRules, talk } from './fixtures';

const CODE = 'flowchart TD\n  A --> B';

describe('AF-11 paths and media', () => {
  it('AF-11/1 a media path reaches the component as its served path', () => {
    const root = codeRoot({ 'talks/demo/media/garden.ply': '' });
    for (const target of ['deck', 'docs'] as const) {
      const { tree } = runRules(talk('::splat{src="media/garden.ply"}'), target, root);
      const [splat] = elements(tree, 'Splat');
      expect(attr(splat, 'src')).toBe('talks/demo/media/garden.ply');
    }
  });

  it('AF-11/2 a data file is packed: imported beside the talk and given as the content', () => {
    const root = codeRoot({ 'talks/demo/rmse.json': '{"data":[]}' });
    const { tree } = runRules(talk('::chart{src="rmse.json"}'), 'docs', root);
    const esm = allNodes(tree).filter((n) => n.type === 'mdxjsEsm');
    expect(esm).toHaveLength(1);
    const decl = esm[0].data?.estree?.body?.[0];
    expect(decl?.type).toBe('ImportDeclaration');
    expect(decl.source.value).toBe('./rmse.json');
    const local = decl.specifiers[0].local.name;
    const src = attr(elements(tree, 'Chart')[0], 'src');
    expect(src?.type).toBe('mdxJsxAttributeValueExpression');
    expect(src.value).toBe(local);
    expect(src.data?.estree).toBeDefined();
  });

  it('AF-11/2 a path attribute is never packed, even a .json viewpoint', () => {
    const root = codeRoot({ 'talks/demo/media/garden.ply': '' });
    const { tree } = runRules(talk('::splat{src="media/garden.ply" view="front.json"}'), 'deck', root);
    expect(allNodes(tree).filter((n) => n.type === 'mdxjsEsm')).toEqual([]);
    expect(attr(elements(tree, 'Splat')[0], 'view')).toBe('talks/demo/front.json');
  });

  it('AF-11/3 an image becomes the image component with its served path, caption and title', () => {
    const root = codeRoot({ 'talks/demo/baseline.png': '' });
    const { tree } = runRules(talk('![Baseline](baseline.png "The baseline")'), 'deck', root);
    expect(allNodes(tree).some((n) => n.type === 'image')).toBe(false);
    const [img] = elements(tree, IMAGE_COMPONENT);
    expect(attr(img, 'src')).toBe('talks/demo/baseline.png');
    expect(attr(img, 'alt')).toBe('Baseline');
    expect(attr(img, 'title')).toBe('The baseline');
  });

  it('AF-11/4 a web address is left as written', () => {
    const src = talk('![logo](https://example.org/logo.png)\n\n::video{src="https://example.org/v.mp4"}');
    const { tree } = runRules(src, 'docs');
    expect(elements(tree, IMAGE_COMPONENT)).toEqual([]);
    expect(allNodes(tree).find((n) => n.type === 'image')?.url).toBe('https://example.org/logo.png');
    expect(attr(elements(tree, 'Video')[0], 'src')).toBe('https://example.org/v.mp4');
  });

  it('AF-2/5 a block component\'s label still reaches it after the build fills its defaults and files, in both styles', () => {
    const root = codeRoot({ 'talks/demo/a.png': '', 'talks/demo/b.png': '' });
    for (const target of ['deck', 'docs'] as const) {
      const { tree } = runRules(talk(':::compare[Before/after]\n![Baseline](a.png)\n![Ours](b.png)\n:::'), target, root);
      expect(attr(elements(tree, 'Compare')[0], 'label')).toBe('Before/after');
    }
  });

  it('AF-11/5 the talk is found from the file when the build does not name it', () => {
    const root = codeRoot({ 'talks/demo/media/garden.ply': '' });
    const { tree, messages } = runRules(talk('::splat{src="media/garden.ply"}'), 'docs', root, { nameTalk: false });
    expect(attr(elements(tree, 'Splat')[0], 'src')).toBe('talks/demo/media/garden.ply');
    expect(messages).toEqual([]);
  });

  it('AF-11/6 a component with a still picture receives its fixed address', () => {
    const root = codeRoot({ 'talks/demo/media/garden.ply': '' });
    const { tree } = runRules(talk('::splat{src="media/garden.ply" height=300}'), 'deck', root);
    const key = stillKey('splat', { src: 'media/garden.ply', height: '300' });
    expect(attr(elements(tree, 'Splat')[0], 'still')).toBe(`cache/demo/stills/${key}.png`);
    const frame = runRules(talk('::html{src="widget.html"}'), 'deck', codeRoot({ 'talks/demo/widget.html': '' })).tree;
    expect(attr(elements(frame, 'HtmlFrame')[0], 'still')).toBeUndefined();
  });

  it('AF-11/7 a block component\'s still key includes its content', () => {
    const root = codeRoot({ 'talks/demo/a.png': '', 'talks/demo/b.png': '', 'talks/demo/c.png': '' });
    const inner1 = '![Baseline](a.png)\n![Ours](b.png)';
    const inner2 = '![Baseline](a.png)\n![Other](c.png)';
    const { tree } = runRules(talk(`:::compare\n${inner1}\n:::\n\n:::compare\n${inner2}\n:::`), 'deck', root);
    const stills = elements(tree, 'Compare').map((c) => attr(c, 'still'));
    expect(stills).toEqual([
      `cache/demo/stills/${stillKey('compare', {}, inner1)}.png`,
      `cache/demo/stills/${stillKey('compare', {}, inner2)}.png`,
    ]);
    expect(stills[0]).not.toBe(stills[1]);
  });

  it('AF-11/8 a file outside talks/ is reported once and left unlinked', () => {
    const root = codeRoot({ 'notes/x.md': '' });
    const src = talk('::splat{src="media/garden.ply"}\n\n![a](a.png)');
    const { tree, messages } = runRules(src, 'docs', root, { nameTalk: false, path: 'notes/x.md' });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('talks');
    expect(attr(elements(tree, 'Splat')[0], 'src')).toBe('media/garden.ply');
  });

  it('AF-11/9 pasted HTML loads its files from where the media is served', () => {
    const root = codeRoot({ 'talks/demo/fig/x.png': '', 'talks/demo/paper.pdf': '' });
    const html = '<div><img src="fig/x.png"> <a href=\'paper.pdf\'>p</a> <a href="https://example.org/a">w</a> <img src="/abs.png"> <a href="#top">t</a></div>';
    const values = (base?: string) =>
      allNodes(runRules(talk(html), 'docs', root, base ? { mediaBase: base } : {}).tree)
        .filter((n) => n.type === 'html')
        .map((n) => n.value)
        .join('');
    expect(values('/media/')).toBe(
      '<div><img src="/media/talks/demo/fig/x.png"> <a href=\'/media/talks/demo/paper.pdf\'>p</a> <a href="https://example.org/a">w</a> <img src="/abs.png"> <a href="#top">t</a></div>',
    );
    expect(values()).toContain('<img src="/talks/demo/fig/x.png">');
  });

  it('AF-11/9 pasted HTML keeps an address\'s query and fragment, and leaves a Markdown file as written', () => {
    const root = codeRoot({ 'talks/demo/fig/x.png': '', 'talks/demo/my paper.pdf': '', 'talks/demo/notes.md': '' });
    const html = '<div><img src="fig/x.png?v=2"> <a href="my%20paper.pdf#page=3">p</a> <a href="notes.md">n</a></div>';
    const value = allNodes(runRules(talk(html), 'docs', root, { mediaBase: '/media/' }).tree)
      .filter((n) => n.type === 'html')
      .map((n) => n.value)
      .join('');
    expect(value).toBe(
      '<div><img src="/media/talks/demo/fig/x.png?v=2"> <a href="/media/talks/demo/my%20paper.pdf#page=3">p</a> <a href="notes.md">n</a></div>',
    );
  });

  it('AF-11/9 pasted HTML leaves a link to a folder as written, and escapes an apostrophe of a file\'s address', () => {
    const root = codeRoot({ "talks/demo/it's.pdf": '', 'talks/demo/media/a.png': '', 'talks/beta/talk.md': '' });
    const html = '<div><a href=\'it%27s.pdf\'>p</a> <a href="../beta/">b</a> <a href="../beta">b</a> <a href="media">m</a></div>';
    const value = allNodes(runRules(talk(html), 'docs', root, { mediaBase: '/media/' }).tree)
      .filter((n) => n.type === 'html')
      .map((n) => n.value)
      .join('');
    expect(value).toBe(
      '<div><a href=\'/media/talks/demo/it%27s.pdf\'>p</a> <a href="../beta/">b</a> <a href="../beta">b</a> <a href="media">m</a></div>',
    );
  });

  it('AF-11/9 pasted HTML written without quotes loads its files from where the media is served too, its comments untouched', () => {
    const root = codeRoot({ 'talks/demo/fig/x.png': '', 'talks/demo/paper.pdf': '' });
    const html = '<div><img src=fig/x.png> <a href=paper.pdf>p</a> <img data-src=fig/x.png> <!-- <img src="fig/x.png"> --></div>';
    const value = allNodes(runRules(talk(html), 'docs', root, { mediaBase: '/media/' }).tree)
      .filter((n) => n.type === 'html')
      .map((n) => n.value)
      .join('');
    expect(value).toBe('<div><img src="/media/talks/demo/fig/x.png"> <a href="/media/talks/demo/paper.pdf">p</a> <img data-src=fig/x.png> <!-- <img src="fig/x.png"> --></div>');
  });

  it('AF-11/9 pasted HTML rewrites the attributes of its tags only, never words inside a value or between tags', () => {
    const root = codeRoot({ 'talks/demo/paper.pdf': '', 'talks/beta/talk.md': '' });
    const html = '<div><span title="go href=paper.pdf now">t</span> src=paper.pdf <pre>&lt;a href="paper.pdf"&gt;</pre> <a class="x" href=paper.pdf>p</a></div>';
    const value = allNodes(runRules(talk(html), 'docs', root, { mediaBase: '/media/' }).tree)
      .filter((n) => n.type === 'html')
      .map((n) => n.value)
      .join('');
    expect(value).toBe('<div><span title="go href=paper.pdf now">t</span> src=paper.pdf <pre>&lt;a href="paper.pdf"&gt;</pre> <a class="x" href="/media/talks/demo/paper.pdf">p</a></div>');
  });

  it('AF-11/9 an address written without quotes keeps an = of its query or fragment', () => {
    const root = codeRoot({ 'talks/demo/paper.pdf': '' });
    const html = '<div><a href=paper.pdf#page=2>p</a></div>';
    const value = allNodes(runRules(talk(html), 'docs', root, { mediaBase: '/media/' }).tree)
      .filter((n) => n.type === 'html')
      .map((n) => n.value)
      .join('');
    expect(value).toBe('<div><a href="/media/talks/demo/paper.pdf#page=2">p</a></div>');
  });

  it('AF-11/3 a picture written by reference becomes the image component as an image line does, its definition gone', () => {
    const root = codeRoot({ 'talks/demo/baseline.png': '' });
    const src = talk('Text.\n\n![Baseline][base]\n\n![Again][BASE]\n\n[base]: baseline.png "The baseline"');
    for (const target of ['deck', 'docs'] as const) {
      const { tree, messages } = runRules(src, target, root);
      expect(allNodes(tree).filter((n) => ['image', 'imageReference', 'definition'].includes(n.type))).toEqual([]);
      const images = elements(tree, IMAGE_COMPONENT);
      expect(images.map((i) => [attr(i, 'src'), attr(i, 'alt'), attr(i, 'title'), attr(i, 'line')])).toEqual([
        ['talks/demo/baseline.png', 'Baseline', 'The baseline', String(lineOf(src, '![Baseline]'))],
        ['talks/demo/baseline.png', 'Again', 'The baseline', String(lineOf(src, '![Again]'))],
      ]);
      expect(messages).toEqual([]);
    }
  });

  it('AF-11/3 a definition a link uses too stays for the link', () => {
    const root = codeRoot({ 'talks/demo/baseline.png': '' });
    const { tree } = runRules(talk('![Baseline][b] and [the file][b]\n\n[b]: baseline.png'), 'docs', root);
    expect(elements(tree, IMAGE_COMPONENT)).toHaveLength(1);
    expect(allNodes(tree).filter((n) => n.type === 'definition').map((n) => n.identifier)).toEqual(['b']);
  });

  it('AF-11/4 a picture or a path written //host/… is a web address, left as written', () => {
    const src = talk('![cdn](//cdn.example.org/logo.png)\n\n::video{src="//cdn.example.org/v.mp4"}');
    for (const target of ['deck', 'docs'] as const) {
      const { tree, messages } = runRules(src, target);
      expect(elements(tree, IMAGE_COMPONENT)).toEqual([]);
      expect(allNodes(tree).find((n) => n.type === 'image')?.url).toBe('//cdn.example.org/logo.png');
      expect(attr(elements(tree, 'Video')[0], 'src')).toBe('//cdn.example.org/v.mp4');
      expect(messages).toEqual([]);
    }
  });

  it('AF-11/3 an image\'s query and fragment are not part of its served path', () => {
    const root = codeRoot({ 'talks/demo/fig.png': '' });
    const { tree } = runRules(talk('![x](fig.png?v=2#a)'), 'deck', root);
    expect(attr(elements(tree, IMAGE_COMPONENT)[0], 'src')).toBe('talks/demo/fig.png');
  });

  it('AF-11/2 a data file that leaves talks/ is reported on its line and not packed', () => {
    const root = codeRoot({ 'outside.json': '{"data":[]}' });
    const src = talk('## A\n\n::chart{src="../../outside.json"}');
    const { tree, messages } = runRules(src, 'deck', root);
    expect(messages).toEqual([expect.stringContaining('../../outside.json leaves the talks folder')]);
    expect(allNodes(tree).filter((n) => n.type === 'mdxjsEsm')).toEqual([]);
    expect(attr(elements(tree, 'Chart')[0], 'src')).toBe('../../outside.json');
  });

  it('AF-11/2 a data file that does not exist is given as its served path, never packed, in both styles', () => {
    // Packed, the deck's and the page's bundler stopped the build on the missing file, so the
    // chart's not-found card (CC-12) never showed.
    const root = codeRoot({});
    for (const target of ['deck', 'docs'] as const) {
      const { tree } = runRules(talk('## A\n\n::chart{src="missing.json"}'), target, root);
      expect(allNodes(tree).filter((n) => n.type === 'mdxjsEsm')).toEqual([]);
      expect(attr(elements(tree, 'Chart')[0], 'src')).toBe('talks/demo/missing.json');
    }
  });

  it('AF-11/10 every component is given its line in the talk file', () => {
    const root = codeRoot({ 'talks/demo/media/garden.ply': '', 'talks/demo/plot.png': '' });
    const src = talk('## A\n\n::splat{src="media/garden.ply"}\n\n![p](plot.png)\n\n```mermaid\n' + CODE + '\n```');
    for (const target of ['deck', 'docs'] as const) {
      const { tree } = runRules(src, target, root);
      expect(attr(elements(tree, 'Splat')[0], 'line')).toBe(String(lineOf(src, '::splat')));
      expect(attr(elements(tree, IMAGE_COMPONENT)[0], 'line')).toBe(String(lineOf(src, 'plot.png')));
      expect(attr(elements(tree, DIAGRAM_COMPONENT)[0], 'line')).toBe(String(lineOf(src, '```mermaid')));
    }
    const key = stillKey('splat', { src: 'media/garden.ply' });
    expect(attr(elements(runRules(src, 'deck', root).tree, 'Splat')[0], 'still')).toBe(`cache/demo/stills/${key}.png`);
  });

  it('AF-11/10 the line counts the frontmatter the docs site strips', () => {
    const full = talk('## A\n\n::splat{src="media/garden.ply"}');
    const body = full.slice(full.indexOf('## A'));
    const root = codeRoot({ 'talks/demo/talk.md': full, 'talks/demo/media/garden.ply': '' });
    const { tree } = runRules(body, 'docs', root);
    expect(attr(elements(tree, 'Splat')[0], 'line')).toBe(String(lineOf(full, '::splat')));
  });

  it('AF-11/10 a written line is not taken and not reported', () => {
    const root = codeRoot({ 'talks/demo/media/garden.ply': '' });
    const src = talk('::splat{src="media/garden.ply" line=99}');
    const { tree, messages } = runRules(src, 'deck', root);
    expect(attr(elements(tree, 'Splat')[0], 'line')).toBe(String(lineOf(src, '::splat')));
    expect(messages).toEqual([]);
  });

  it('AF-11/11 the images of a block component are its own parts', () => {
    const root = codeRoot({ 'talks/demo/a.png': '', 'talks/demo/b.png': '' });
    const { tree } = runRules(talk(':::compare\n![Baseline](a.png)\n![Ours](b.png)\n:::'), 'deck', root);
    const [compare] = elements(tree, 'Compare');
    expect(compare.children.map((n: any) => [n.type, n.name, attr(n, 'src')])).toEqual([
      ['mdxJsxFlowElement', IMAGE_COMPONENT, 'talks/demo/a.png'],
      ['mdxJsxFlowElement', IMAGE_COMPONENT, 'talks/demo/b.png'],
    ]);
  });
});

describe('AF-12 diagrams', () => {
  it('AF-12/1 a diagram receives the fixed addresses of its pictures, built or not', () => {
    const key = diagramKey('mermaid', CODE);
    for (const target of ['deck', 'docs'] as const) {
      const { tree } = runRules(talk('```mermaid\n' + CODE + '\n```'), target);
      const [diagram] = elements(tree, DIAGRAM_COMPONENT);
      expect(attr(diagram, 'lang')).toBe('mermaid');
      expect(attr(diagram, 'light')).toBe(`cache/demo/diagrams/${key}-light.svg`);
      expect(attr(diagram, 'dark')).toBe(`cache/demo/diagrams/${key}-dark.svg`);
    }
  });

  it('AF-12/2 a d2 block is a diagram too', () => {
    const { tree } = runRules(talk('```d2\nx -> y\n```'), 'docs');
    const [diagram] = elements(tree, DIAGRAM_COMPONENT);
    expect(attr(diagram, 'lang')).toBe('d2');
    expect(attr(diagram, 'light')).toBe(`cache/demo/diagrams/${diagramKey('d2', 'x -> y')}-light.svg`);
  });

  it('AF-12/3 other code stays code', () => {
    const { tree } = runRules(talk('```python\nprint(1)\n```'), 'deck');
    expect(elements(tree, DIAGRAM_COMPONENT)).toEqual([]);
    expect(allNodes(tree).find((n) => n.type === 'code')?.lang).toBe('python');
  });
  it('a picture alone in its paragraph takes its words as its caption; one with a title, in a sentence or in a comparison does not', () => {
    const root = codeRoot({ 'talks/demo/a.png': '', 'talks/demo/b.png': '' });
    const src = talk(
      ['![The depth map](a.png)', '', '![Named](a.png "Its title")', '', 'In a sentence ![mark](a.png) it stands.', '', ':::compare', '![before](a.png)', '', '![after](b.png)', ':::'].join('\n'),
    );
    const { tree } = runRules(src, 'docs', root);
    expect(elements(tree, IMAGE_COMPONENT).map((i) => [attr(i, 'alt'), attr(i, 'title'), attr(i, 'caption')])).toEqual([
      ['The depth map', undefined, 'The depth map'],
      ['Named', 'Its title', undefined],
      ['mark', undefined, undefined],
      ['before', undefined, undefined],
      ['after', undefined, undefined],
    ]);
  });

  it('a diagram block takes the caption written after its language', () => {
    for (const [first, caption] of [
      ['```mermaid caption="From data to depth"', 'From data to depth'],
      ["```d2 caption='Two boxes'", 'Two boxes'],
      ['```mermaid caption=Pipeline', 'Pipeline'],
      ['```mermaid', undefined],
      ['```mermaid nocaption="x"', undefined],
    ] as const) {
      const { tree } = runRules(talk(`${first}\n${CODE}\n\`\`\``), 'docs');
      expect(attr(elements(tree, DIAGRAM_COMPONENT)[0], 'caption'), first).toBe(caption);
    }
  });
});
