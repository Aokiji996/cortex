import { describe, expect, it } from 'vitest';
import { BLOCKS, BOXES, parseTalk } from '../../src/reading';
import { REGISTRY as LIBRARY } from '../../src/registry';
import { FILE, REGISTRY, allNodes, hasClass, lineOf, runRules, talk, textOf, withClass } from './fixtures';

/** Edit distance between two names. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

describe('AF-5 blocks', () => {
  it('AF-5/1 lists the four blocks and the five boxes, each described', () => {
    expect(BLOCKS.map((b) => b.name).sort()).toEqual(['deck-only', 'docs-only', 'speaker', 'steps']);
    expect(BOXES.map((b) => b.name).sort()).toEqual(['danger', 'info', 'note', 'tip', 'warning']);
    for (const b of [...BLOCKS, ...BOXES]) expect(b.description.trim()).not.toBe('');
  });

  it('AF-5/2 no block or component name is within one letter of a box name', () => {
    expect(BLOCKS.length, 'the block list is empty').toBeGreaterThan(0);
    expect(BOXES.length, 'the box list is empty').toBeGreaterThan(0);
    const names = [...BLOCKS.map((b) => b.name), ...LIBRARY.map((c) => c.name), ...REGISTRY.map((c) => c.name)];
    for (const name of names)
      for (const box of BOXES) expect(distance(name, box.name), `${name} vs ${box.name}`).toBeGreaterThan(1);
  });

  it('AF-5/3 an unknown block shows its contents in both styles and is reported', () => {
    const src = talk('## Slide\n\n:::speeker\nSecret notes\n:::');
    const { warnings } = parseTalk(src, FILE, { registry: REGISTRY });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ file: FILE, line: lineOf(src, ':::speeker') });
    expect(warnings[0].message).toContain(':::speeker');
    for (const target of ['deck', 'docs'] as const) {
      const { tree } = runRules(src, target);
      expect(textOf(tree)).toContain('Secret notes');
      expect(textOf(tree)).not.toContain(':::');
      expect(allNodes(tree).some((n) => n.type === 'containerDirective')).toBe(false);
    }
  });
});

describe('AF-9 notes, steps and the one-style blocks', () => {
  it('AF-9/1 notes go to the speaker view, not the page', () => {
    const src = talk('## Slide\n\nSaid aloud below.\n\n:::speaker\nMention the baseline.\n:::');
    const deck = runRules(src, 'deck').tree;
    const notes = allNodes(deck).filter((n) => n.data?.hName === 'aside' && hasClass(n, 'notes'));
    expect(notes).toHaveLength(1);
    expect(textOf(notes[0])).toBe('Mention the baseline.');
    const page = runRules(src, 'docs').tree;
    expect(textOf(page)).not.toContain('Mention the baseline.');
    expect(textOf(page)).toContain('Said aloud below.');
  });

  it('AF-9/2 steps reveal each bullet and each other block on its own click in the deck', () => {
    const src = talk('## Slide\n\n:::steps\n- First\n- Then\n\nA closing line.\n:::');
    const deck = runRules(src, 'deck').tree;
    const steps = withClass(deck, 'fragment');
    expect(steps.map((n) => [n.type, textOf(n)])).toEqual([
      ['listItem', 'First'],
      ['listItem', 'Then'],
      [steps[2]?.type, 'A closing line.'],
    ]);
    expect(steps[2]?.type).not.toBe('listItem');
    const page = runRules(src, 'docs').tree;
    expect(withClass(page, 'fragment')).toEqual([]);
    expect(textOf(page)).toBe('SlideFirstThenA closing line.');
    expect(allNodes(page).some((n) => n.type === 'containerDirective')).toBe(false);
  });

  it('AF-9/3 deck-only shows only in the deck, docs-only only on the page', () => {
    const src = talk('## Slide\n\n:::deck-only\nFor the room.\n:::\n\n:::docs-only\nFor the reader.\n:::');
    const deck = textOf(runRules(src, 'deck').tree);
    const page = textOf(runRules(src, 'docs').tree);
    expect([deck.includes('For the room.'), deck.includes('For the reader.')]).toEqual([true, false]);
    expect([page.includes('For the room.'), page.includes('For the reader.')]).toEqual([false, true]);
  });

  it('AF-9/4 boxes are titled boxes in the deck and the site boxes on the page', () => {
    const src = talk('## Slide\n\n:::note\nA note.\n:::\n\n:::tip[Remember]\nA tip.\n:::');
    const deck = runRules(src, 'deck').tree;
    const note = withClass(deck, 'present-box-note');
    const tip = withClass(deck, 'present-box-tip');
    expect(note).toHaveLength(1);
    expect(tip).toHaveLength(1);
    expect(hasClass(note[0], 'present-box')).toBe(true);
    expect(textOf(withClass(note[0], 'present-box-title')[0])).toBe('note');
    expect(textOf(withClass(tip[0], 'present-box-title')[0])).toBe('Remember');
    expect(textOf(note[0])).toContain('A note.');
    expect(textOf(tip[0]).split('Remember')).toHaveLength(2);
    const page = runRules(src, 'docs').tree;
    const boxes = allNodes(page).filter((n) => n.type === 'containerDirective');
    expect(boxes.map((n) => n.name)).toEqual(['note', 'tip']);
  });
});
