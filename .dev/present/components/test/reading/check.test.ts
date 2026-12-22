import { describe, expect, it, vi } from 'vitest';
import { checkTalkSource, parseTalk } from '../../src/reading';
import { FILE, REGISTRY, lineOf, talk } from './fixtures';

const check = (src: string) => checkTalkSource(src, FILE, { registry: REGISTRY });

describe('AF-14 the reading half of check', () => {
  it('AF-14/1 problems come back in line order, each naming the talk file', () => {
    const src = talk('## A\n\n:::speeker\nSecret\n:::\n\n## B\n\nSee :splatt{src="x"} now.');
    const swapped = talk('## A\n\nSee :splatt{src="x"} now.\n\n## B\n\n:::speeker\nSecret\n:::');
    for (const s of [src, swapped]) {
      const warnings = check(s);
      expect(warnings).toHaveLength(2);
      expect(warnings.map((w) => w.line)).toEqual([...warnings.map((w) => w.line)].sort((a, b) => a - b));
      expect(warnings.every((w) => w.file === FILE)).toBe(true);
    }
    expect(check(swapped)[0].line).toBe(lineOf(swapped, ':splatt'));
  });

  it('AF-14/2 an equation KaTeX cannot typeset is reported', () => {
    const src = talk('The value $\\notacommand$ here.');
    const warnings = check(src);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, 'notacommand'));
    expect(warnings[0].message).toMatch(/cannot be typeset/);
  });

  it('AF-14/3 a stray dollar sign is reported, an equation is not', () => {
    const src = talk('It costs $5 and $10.');
    const warnings = check(src);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, 'costs'));
    expect(warnings[0].message).toContain('\\$');
    expect(check(talk('Area grows as $x^2$.'))).toEqual([]);
  });

  it('AF-14/4 check never throws', () => {
    expect(Array.isArray(check(''))).toBe(true);
    expect(Array.isArray(check(':::\n::{}\n:[]{\n$$\n---\n{=}\n## {a=}\n:::x{'))).toBe(true);
  });

  it('AF-14 the reading warnings are part of check', () => {
    const warnings = check(talk('## Results {backgrund=#123456}\n\nA line\n---\n\n::chart{}'));
    expect(warnings.map((w) => w.message).join('\n')).toMatch(/backgrund[\s\S]*---[\s\S]*src/);
  });

  it('AF-14 the equation check prints nothing; a % that hides the rest of an equation is a problem on its line', () => {
    const printed = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    try {
      const src = talk('A share of $50%$ here.\n\nThe letter $é$ here, a snowman $☃$, a $\\message{hi}$ and a $\\show\\x$.\n\n$$\nx % y\n$$');
      const warnings = check(src);
      expect(printed.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0, 0]);
      expect(warnings.map((w) => w.line)).toEqual([lineOf(src, '50%'), lineOf(src, '$$')]);
      for (const w of warnings) expect(w.message).toContain('\\%');
    } finally {
      for (const spy of printed) spy.mockRestore();
    }
  });
});

describe('AF-14 a call whose settings cannot be read', () => {
  it('a block, a component or a one-line call whose braces cannot be read is reported on its line; the same name in prose, in code or well written is not', () => {
    const src = talk(
      '## A\n\n:::compare{mode=}\n![a](a.png)\n![b](b.png)\n:::\n\nSee :video{src=} here.\n\n::chart{src=c.json height=}\n\n' +
        'The compare step, `:video{src=}` in code, and :::note words.\n\n```\n::chart{src=}\n```\n\n:::compare{mode=wipe}\n![a](a.png)\n![b](b.png)\n:::',
    );
    const warnings = check(src).filter((w) => /cannot be read/.test(w.message));
    expect(warnings.map((w) => w.line)).toEqual([lineOf(src, ':::compare{mode=}'), lineOf(src, 'See :video'), lineOf(src, '::chart{src=c.json')]);
    expect(warnings[0].message).toBe('":::compare{…}" shows as text: its settings cannot be read; write each as name="value" or name=value');
  });
});

describe('authoring-format D18 a pasted script, style, text box or title left open', () => {
  const OPEN = [
    ['a style on its own line', '<style>.a{}'],
    ['a style inside a block of HTML', '<div><style>.a{}</div>'],
    ['a script', '<script>\nvar a = 1;'],
    ['a text box inside a sentence', 'A sentence <textarea>left open here.'],
    ['a title inside a block of HTML', '<div><title>t</div>'],
    ['an upper-case style', '<STYLE type="text/css">.a{}'],
  ] as const;

  for (const [what, html] of OPEN) {
    it(`authoring-format D18 ${what} is reported on its line, naming the tag that closes it`, () => {
      const src = talk(`## A\n\nBefore.\n\n${html}\n\n## B\n\nAfter.`);
      const warnings = check(src);
      expect(warnings).toHaveLength(1);
      const tag = /<(style|script|textarea|title)/i.exec(html)![1].toLowerCase();
      expect(warnings[0].line).toBe(lineOf(src, html.split('\n')[0]));
      expect(warnings[0].message).toContain(`</${tag}>`);
    });

    it(`authoring-format D18 ${what} is closed where its pasted HTML ends, so no build reads past it`, () => {
      const src = talk(`## A\n\n${html}\n\n## B\n\nAfter.`);
      const { tree } = parseTalk(src, FILE, { registry: REGISTRY });
      const tag = /<(style|script|textarea|title)/i.exec(html)![1].toLowerCase();
      const values: string[] = [];
      const walk = (node: { type: string; value?: string; children?: unknown[] }) => {
        if (node.type === 'html') values.push(node.value!);
        for (const child of (node.children ?? []) as (typeof node)[]) walk(child);
      };
      walk(tree as never);
      expect(values.join('')).toMatch(new RegExp(`</${tag}>`, 'i'));
    });
  }

  it('authoring-format D18 a style after a title left open is reported too, once the title is closed', () => {
    const src = talk('## A\n\n<div><title>left open</div>\n\n<style>.a{}');
    expect(check(src).map((w) => [w.line, w.message.slice(0, 7)])).toEqual([
      [lineOf(src, '<title>'), '<title>'],
      [lineOf(src, '<style>'), '<style>'],
    ]);
  });

  it('authoring-format D18 a closed one, a closed one across lines or tags, and one inside a comment are not reported', () => {
    for (const html of [
      '<style>.a{}</style>',
      '<script>\nvar a = 1;\n</script>',
      'A sentence <textarea>closed</textarea> here.',
      '<div><title>a\n\n</title></div>',
      '<div><style>\n.a{}\n\n.b{}\n</style></div>',
      '<div><textarea>\nline one\n\nline two\n</textarea></div>',
      '<!-- <style> left in a comment -->',
      'A `<style>` in code.',
    ]) {
      expect(check(talk(`## A\n\n${html}`)), html).toEqual([]);
    }
  });
});

describe('authoring-format D18 what the warning says follows a tag left open', () => {
  const HIDDEN = (tag: string) => `<${tag}> is never closed, so what follows it is hidden; close it with </${tag}>`;
  const SHOWN = (tag: string) => `<${tag}> is never closed; close it with </${tag}>`;
  const CASES = [
    // Their block of HTML runs on to the end of the talk, which stays hidden once closed there.
    ['a style on its own line', '<style>.a{}', HIDDEN('style')],
    ['a script on its own line', '<script>\nvar a = 1;', HIDDEN('script')],
    ['a text box on its own line', '<textarea>', HIDDEN('textarea')],
    ['a text box inside a sentence', 'A sentence <textarea>left open here.', HIDDEN('textarea')],
    ['a title inside a sentence', 'A sentence <title>left open here.', HIDDEN('title')],
    // Their block of HTML ends at the next blank line, where it is closed: what follows shows.
    ['an inline frame on its own line', '<iframe>', SHOWN('iframe')],
    ['a noscript on its own line', '<noscript>', SHOWN('noscript')],
    ['a title on its own line', '<title>', SHOWN('title')],
    ['an xmp on its own line', '<xmp>', SHOWN('xmp')],
    ['a noembed on its own line', '<noembed>', SHOWN('noembed')],
    ['a noframes on its own line', '<noframes>', SHOWN('noframes')],
    ['a style inside a block of HTML', '<div><style>.a{}</div>', SHOWN('style')],
    // An xmp shows its content as written.
    ['an xmp inside a sentence', 'A sentence <xmp>left open here.', SHOWN('xmp')],
  ] as const;

  for (const [what, html, message] of CASES) {
    it(`authoring-format D18 ${what}: "${message.split(';')[0]}"`, () => {
      expect(check(talk(`## A\n\nBefore.\n\n${html}\n\n## B\n\nAfter.`)).map((w) => w.message)).toEqual([message]);
    });
  }
});

describe('authoring-format D22 a pasted inline frame, xmp, noscript, noembed or noframes block left open', () => {
  for (const tag of ['iframe', 'xmp', 'noscript', 'noembed', 'noframes']) {
    it(`authoring-format D22 a pasted <${tag}> left open is reported on its line and closed where its pasted HTML ends`, () => {
      const html = `<div><${tag}>left open</div>`;
      const src = talk(`## A\n\nBefore.\n\n${html}\n\n## B\n\nAfter.`);
      const warnings = check(src);
      expect(warnings).toHaveLength(1);
      expect(warnings[0].line).toBe(lineOf(src, html));
      expect(warnings[0].message).toContain(`</${tag}>`);
      const { tree } = parseTalk(src, FILE, { registry: REGISTRY });
      const values: string[] = [];
      const walk = (node: { type: string; value?: string; children?: unknown[] }) => {
        if (node.type === 'html') values.push(node.value!);
        for (const child of (node.children ?? []) as (typeof node)[]) walk(child);
      };
      walk(tree as never);
      expect(values.join('')).toContain(`</${tag}>`);
    });

    it(`authoring-format D22 a pasted <${tag}> closed is not reported`, () => {
      expect(check(talk(`## A\n\n<div><${tag}>closed</${tag}></div>`))).toEqual([]);
    });
  }
});
