import { describe, expect, it } from 'vitest';
import { SLIDE_SETTINGS, parseTalk } from '../../src/reading';
import { FILE, REGISTRY, allNodes, lineOf, runRules, talk, textOf } from './fixtures';

const read = (src: string) => parseTalk(src, FILE, { registry: REGISTRY });
const headings = (tree: any) => allNodes(tree).filter((n) => n.type === 'heading');

describe('AF-6 slide settings at the end of a heading', () => {
  it('AF-6 accepts background and transition', () => {
    expect(SLIDE_SETTINGS.map((s) => s.name).sort()).toEqual(['background', 'transition']);
    const transition = SLIDE_SETTINGS.find((s) => s.name === 'transition');
    expect(transition?.type).toEqual({ oneOf: ['none', 'fade', 'slide', 'convex', 'concave', 'zoom'] });
  });

  it('AF-6/1 settings are read and taken off the heading', () => {
    const { tree, warnings } = read(talk('## Results {background=#123456}'));
    const [h] = headings(tree);
    expect(textOf(h)).toBe('Results');
    expect(warnings).toEqual([]);
    const [slide] = runRules(talk('## Results {background=#123456}'), 'deck').tree.children as any[];
    expect(slide.attributes.find((a: any) => a.name === 'data-background-color')?.value).toBe('#123456');
  });

  it('AF-6/2 braces that are not settings stay, and so do braces on deeper headings', () => {
    const { tree, warnings } = read(talk('## The set {0, 1}\n\n## Empty {a=}\n\n### Detail {background=red}'));
    expect(headings(tree).map(textOf)).toEqual(['The set {0, 1}', 'Empty {a=}', 'Detail {background=red}']);
    expect(warnings).toEqual([]);
  });

  it('AF-6/3 an unknown setting is reported and still taken off', () => {
    const src = talk('## Results {backgrund=#123456}');
    const { tree, warnings } = read(src);
    expect(textOf(headings(tree)[0])).toBe('Results');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ file: FILE, line: lineOf(src, 'backgrund') });
    expect(warnings[0].message).toContain('backgrund');
  });

  it('AF-6/4 a transition outside the list is reported with the choices', () => {
    const src = talk('## Results {transition=spin}');
    const { warnings } = read(src);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, 'transition=spin'));
    expect(warnings[0].message).toContain('transition');
    expect(warnings[0].message).toContain('fade');
  });
});

describe('AF-8 the line above ---', () => {
  it('AF-8/1 a line of text directly above --- is reported on the --- line', () => {
    const src = talk('## Slide\n\nA line of text\n---\n\nNext.');
    const { warnings } = read(src);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].line).toBe(lineOf(src, 'A line of text') + 1);
    expect(warnings[0].message).toMatch(/blank line above "?---"?/);
  });

  it('AF-8/2 a --- with a blank line above is not reported', () => {
    expect(read(talk('## Slide\n\nA line of text\n\n---\n\nNext.')).warnings).toEqual([]);
  });
});
