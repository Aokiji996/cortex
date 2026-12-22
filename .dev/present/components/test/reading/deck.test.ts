import { describe, expect, it } from 'vitest';
import { attr, lineOf, runRules, talk, textOf } from './fixtures';

const slides = (src: string) => (runRules(src, 'deck').tree.children as any[]).filter((n) => n.type !== 'mdxjsEsm');
const titleOf = (slide: any) => {
  const h = slide.children.find((n: any) => n.type === 'heading');
  return h ? textOf(h) : null;
};

describe('AF-7 the slide cut', () => {
  it('AF-7/1 headings and breaks open slides, the break itself dropped', () => {
    const s = slides(talk('# Results\n\n## A\n\nText a.\n\n---\n\nText b.\n\n## B\n\nText c.'));
    expect(s.every((n) => n.type === 'mdxJsxFlowElement' && n.name === 'Slide')).toBe(true);
    expect(s.map(titleOf)).toEqual(['Results', 'A', null, 'B']);
    expect(textOf(s[2])).toBe('Text b.');
    expect(s.flatMap((n) => n.children).some((n: any) => n.type === 'thematicBreak')).toBe(false);
  });

  it('AF-7/2 empty slides are dropped', () => {
    const s = slides(talk('## A\n\nText a.\n\n---\n\n---\n\nText b.\n\n---'));
    expect(s.map(titleOf)).toEqual(['A', null]);
    expect(s.every((n) => n.children.length > 0)).toBe(true);
  });

  it('AF-7/3 a # slide is marked as a section title slide, a ## slide is not', () => {
    const [section, slide] = slides(talk('# Results\n\n## A'));
    expect(attr(section, 'data-section')).not.toBeUndefined();
    expect(attr(slide, 'data-section')).toBeUndefined();
  });

  it('AF-7/4 deeper headings stay on their slide', () => {
    const s = slides(talk('## A\n\n### Detail\n\nText.'));
    expect(s).toHaveLength(1);
    expect(s[0].children.map((n: any) => n.type === 'heading' && n.depth)).toContain(3);
  });

  it('AF-7/5 settings reach the slide', () => {
    const [slide] = slides(talk('## Results {background=#123456 transition=fade}'));
    expect(attr(slide, 'data-background-color')).toBe('#123456');
    expect(attr(slide, 'data-transition')).toBe('fade');
  });

  it('AF-7/6 content before the first heading is a slide of its own', () => {
    const s = slides(talk('Opening words.\n\n## A'));
    expect(s.map(titleOf)).toEqual([null, 'A']);
    expect(textOf(s[0])).toBe('Opening words.');
    expect(slides(talk('## A\n\nText.'))).toHaveLength(1);
  });

  it('AF-7/7 every slide carries the line that opened it', () => {
    const src = talk('Opening words.\n\n## A\n\nText a.\n\n---\n\nText b.');
    const s = slides(src);
    expect(s.map((n) => attr(n, 'line'))).toEqual([
      String(lineOf(src, 'Opening words.')),
      String(lineOf(src, '## A')),
      String(src.split('\n').indexOf('---', 3) + 1),
    ]);
  });

  it('AF-7 the frontmatter never appears on a slide', () => {
    const { tree } = runRules(talk('## A'), 'deck');
    expect(JSON.stringify(tree)).not.toContain('"yaml"');
    expect(textOf(tree)).not.toContain('title: Demo');
  });
});
