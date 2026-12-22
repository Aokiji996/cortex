import { describe, expect, it } from 'vitest';
import { locateAnchor, makeAnchor } from '../src/review/anchor.ts';

const lines = ['import a', '', 'function f() {', '  return 1;', '}', '', 'function g() {', '  return 2;', '}'];

describe('makeAnchor', () => {
  it('names the lines from 1 and quotes them, in the contract\'s shape', () => {
    expect(makeAnchor(lines, 2, 4)).toEqual({ lines: [3, 5], quote: 'function f() {\n  return 1;\n}', prefix: 'import a ', suffix: ' function g() { return 2; }' });
  });
  it('takes the nearest line with text into a passage of blank lines only, so the comment has a text to follow', () => {
    expect(makeAnchor(['a', '', 'b'], 1, 1)).toEqual({ lines: [1, 2], quote: 'a\n', suffix: ' b' });
    expect(makeAnchor(['a', '', '', '', 'b'], 2, 3)).toEqual({ lines: [1, 4], quote: 'a\n\n\n', suffix: ' b' });
    // at the top of a file there is none above: the one below
    expect(makeAnchor(['', '', 'b'], 0, 0)).toEqual({ lines: [1, 3], quote: '\n\nb' });
    // a file of blank lines only has none
    expect(makeAnchor(['', ''], 1, 1)).toEqual({ lines: [2, 2], quote: '' });
  });
  it('writes the words around as the page does: blanks folded, none at the file\'s start, 32 characters, none for a passage without text', () => {
    const long = ['first   line\twith  blanks', '    indented', 'x'.repeat(50), 'the passage', 'y'.repeat(50)];
    const a = makeAnchor(long, 3, 3);
    expect(a.prefix).toBe(`${'x'.repeat(31)} `);
    expect(a.suffix).toBe(` ${'y'.repeat(31)}`);
    expect(a.prefix).toHaveLength(32);
    // blanks and line ends are one space each, and the file's start has none
    expect(makeAnchor(long, 1, 1).prefix).toBe('first line with blanks ');
    expect(makeAnchor(long, 0, 0).prefix).toBeUndefined();
    // the last line of a file has nothing after it
    expect(makeAnchor(['a', 'b'], 1, 1)).toEqual({ lines: [2, 2], quote: 'b', prefix: 'a ' });
    // a file of blank lines only: no text, nothing around
    expect(makeAnchor(['', '  ', ''], 1, 1)).toEqual({ lines: [2, 2], quote: '  ' });
  });
  it('quotes at most 20 lines of a long passage', () => {
    const long = Array.from({ length: 100 }, (_, i) => `line ${i}`);
    const a = makeAnchor(long, 0, 99);
    expect(a.lines).toEqual([1, 100]);
    expect(a.quote!.split('\n')).toHaveLength(20);
  });
});

describe('locateAnchor', () => {
  const anchor = makeAnchor(lines, 6, 8);
  const sure = { outdated: false, unsure: false };

  it('finds the passage where it was', () => {
    expect(locateAnchor(lines, anchor)).toEqual({ start: 6, end: 8, ...sure });
  });
  it('follows the passage when lines were added above it', () => {
    expect(locateAnchor(['// new', '// new', ...lines], anchor)).toEqual({ start: 8, end: 10, ...sure });
  });
  it('follows it when only its indentation changed', () => {
    expect(locateAnchor(['x', ...lines.map((l) => '    ' + l)], anchor)).toEqual({ start: 7, end: 9, ...sure });
  });
  it('says outdated when the passage is gone, and stays inside the file', () => {
    expect(locateAnchor(['a', 'b'], anchor)).toEqual({ start: 1, end: 1, outdated: true, unsure: false });
  });
  it('puts no anchor, and an anchor that names nothing, on the first line', () => {
    expect(locateAnchor(lines, undefined)).toEqual({ start: 0, end: 0, ...sure });
    expect(locateAnchor(lines, {} as any)).toEqual({ start: 0, end: 0, ...sure });
  });
  it('keeps an anchor with lines and no quote at its line numbers, and says that this is all it goes by', () => {
    expect(locateAnchor(lines, { lines: [3, 4] })).toEqual({ start: 2, end: 3, outdated: false, unsure: true, byNumber: true });
    expect(locateAnchor(lines, { lines: [2, 2], quote: '' })).toEqual({ start: 1, end: 1, outdated: false, unsure: true, byNumber: true });
  });
  it('reads lines that are not two whole numbers from 1 as no lines', () => {
    expect(locateAnchor(lines, { lines: [0, 2] as any, quote: 'function g() {' })).toEqual({ start: 6, end: 6, ...sure });
    expect(locateAnchor(lines, { lines: 'x' as any, quote: '' })).toEqual({ start: 0, end: 0, ...sure });
    // a last line before the first is the first
    expect(locateAnchor(lines, { lines: [4, 2], quote: '  return 1;' })).toEqual({ start: 3, end: 3, ...sure });
  });

  describe('a passage that is not at its lines any more and whose text does not say where it is', () => {
    it('one of several equal lines: the nearest is shown, and it says it is not sure', () => {
      const before = ['function a() {', '  if (x) {', '    one();', '  }', '  two();', '}', '', 'function b() {', '  three();', '}'];
      const after = ['function a() {', '  if (x) {', '    one();', '  }', '  NEW1();', '  NEW2();', '  NEW3();', '  two();', '}', '', 'function b() {', '  three();', '}'];
      const at = locateAnchor(after, makeAnchor(before, 5, 5));
      expect(at).toMatchObject({ outdated: false, unsure: true });
      // (the one followed by the words that followed it: function b)
      expect(at.start).toBe(8);
      // with no words around, the nearest to its old lines
      const bare = locateAnchor(after, { lines: [6, 6], quote: '}' });
      expect(bare).toMatchObject({ outdated: false, unsure: true });
      expect(after[bare.start]).toBe('  }');
    });
    it('a longer passage found once elsewhere is that passage', () => {
      const before = ['a', 'const total = items.reduce((sum, i) => sum + i.price, 0);', 'b'];
      expect(locateAnchor(['x', 'y', 'z', ...before], makeAnchor(before, 1, 1))).toEqual({ start: 4, end: 4, ...sure });
      const two = makeAnchor(['if (a) {', '  b();'], 0, 1);
      expect(locateAnchor(['x', 'if (a) {', '  b();'], two)).toEqual({ start: 1, end: 2, ...sure });
    });
    it('a comment on a blank line follows the line it took in', () => {
      const blank = makeAnchor(['a', '', 'b'], 1, 1);
      expect(locateAnchor(['a', '', 'b'], blank)).toEqual({ start: 0, end: 1, ...sure });
      // (the words after it, " b", say where it is)
      expect(locateAnchor(['n1', 'n2', 'a', '', 'b'], blank)).toEqual({ start: 2, end: 3, ...sure });
      expect(locateAnchor(['n1', 'n2', 'a', '', 'c'], blank)).toEqual({ start: 2, end: 3, outdated: false, unsure: true });
      expect(locateAnchor(['n1', 'n2', 'b'], blank)).toEqual({ start: 0, end: 1, outdated: true, unsure: false });
    });
  });

  it('an anchor with a quote and no lines is on the passage its quote names', () => {
    expect(locateAnchor(['a', 'b', 'the target passage', 'd'], { quote: 'the target passage' } as any)).toEqual({ start: 2, end: 2, ...sure });
    expect(locateAnchor(['x', 'same', 'y', 'same'], { quote: 'same' } as any)).toEqual({ start: 1, end: 1, outdated: false, unsure: true });
    expect(locateAnchor(['x', 'y'], { quote: 'gone' } as any)).toEqual({ start: 0, end: 0, outdated: true, unsure: false });
  });
});

describe('the words around a passage', () => {
  const sure = { outdated: false, unsure: false };
  const fn = (name: string, body: string) => [`def ${name}(x):`, `    return ${body}`, ''];
  // two equal passages: `def loss(x):` / `return x`, once under `# first` and once under `# second`
  const file = ['# first', ...fn('loss', 'x'), '# second', ...fn('loss', 'x'), '# end'];

  it('tells two equal passages apart by the words around', () => {
    const second = makeAnchor(file, 5, 6);
    expect(second.prefix).toMatch(/# second $/);
    // 40 lines added above: neither is at its old lines; the words around name the second
    const moved = [...Array.from({ length: 40 }, (_, i) => `# new ${i}`), ...file];
    expect(locateAnchor(moved, second)).toEqual({ start: 45, end: 46, ...sure });
    const first = makeAnchor(file, 1, 2);
    expect(locateAnchor(moved, first)).toEqual({ start: 41, end: 42, ...sure });
    // with no words around, the nearest to the old lines (the first, here), not sure
    const bare = { lines: second.lines, quote: second.quote };
    expect(locateAnchor(moved, bare)).toMatchObject({ start: 41, outdated: false, unsure: true });
  });

  it('finds a passage moved by 40 lines, sure', () => {
    const anchor = makeAnchor(file, 1, 2);
    const moved = [...Array.from({ length: 40 }, () => '    pass'), ...file.slice(0, 4), '# end'];
    expect(locateAnchor(moved, anchor)).toEqual({ start: 41, end: 42, ...sure });
  });

  it('places a passage whose lines changed between its prefix and suffix, outdated', () => {
    const anchor = makeAnchor(file, 5, 6); // the second loss
    // its lines changed; the first loss still reads as it did, but the words around it are not these
    const edited = ['# first', ...fn('loss', 'x'), '# second', 'def loss(y, z):', '    return y * z', '    # and more', '', '# end'];
    expect(locateAnchor(edited, anchor)).toEqual({ start: 5, end: 7, outdated: true, unsure: false, between: true });
    // its prefix or suffix not there once: its old lines, outdated
    expect(locateAnchor(['nothing', 'here', 'at all', 'x', 'y', 'z', 'w'], anchor)).toEqual({ start: 5, end: 6, outdated: true, unsure: false });
  });

  it('places a passage that is gone, with its words around still there, where it stood', () => {
    const anchor = makeAnchor(file, 5, 6);
    const removed = ['# first', ...fn('loss', 'x'), '# second', '', '# end'];
    expect(locateAnchor(removed, anchor)).toEqual({ start: 4, end: 4, outdated: true, unsure: false, between: true });
  });

  it("reads an anchor of the page's: words inside lines, with nth", () => {
    const text = ['alpha beta gamma', 'beta again: beta', 'omega'];
    // the second "beta" of line 2, as the page writes it
    expect(locateAnchor(text, { lines: [2, 2], quote: 'beta', prefix: 'beta gamma beta again: ', suffix: ' omega', nth: 2 })).toEqual({ start: 1, end: 1, ...sure });
    expect(locateAnchor(text, { lines: [2, 2], quote: 'beta', nth: 2 })).toEqual({ start: 1, end: 1, ...sure });
    // words over two lines
    expect(locateAnchor(text, { lines: [1, 2], quote: 'gamma beta again' })).toEqual({ start: 0, end: 1, ...sure });
    // moved: found by its words around
    const moved = ['new', 'new', ...text];
    expect(locateAnchor(moved, { lines: [1, 1], quote: 'gamma', prefix: 'alpha beta ', suffix: ' beta again' })).toEqual({ start: 2, end: 2, ...sure });
  });
});
