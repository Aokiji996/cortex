import { describe, expect, it } from 'vitest';
import { parseTalk, projectLine, splitProject } from '../../src/reading';
import { FILE, REGISTRY } from './fixtures';

const opts = { registry: REGISTRY };

describe('AF-1 the frontmatter', () => {
  it('AF-1/1 reads the shared keys and the style blocks', () => {
    const src = [
      '---',
      'title: Fisheye VGGT',
      'author: master',
      'date: 2026-11-02',
      'deck: { theme: light }',
      'docs: { sidebar_position: 3 }',
      '---',
      '',
      'Text.',
    ].join('\n');
    const { frontmatter, warnings } = parseTalk(src, FILE, opts);
    expect(frontmatter.title).toBe('Fisheye VGGT');
    expect(frontmatter.author).toBe('master');
    expect(frontmatter.date).toBe('2026-11-02');
    expect(frontmatter.deck).toEqual({ theme: 'light' });
    expect(frontmatter.docs).toEqual({ sidebar_position: 3 });
    expect(warnings).toEqual([]);
  });

  it('AF-1/2 reports a talk without a frontmatter on line 1', () => {
    const { warnings } = parseTalk('Just text.\n', FILE, opts);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ file: FILE, line: 1 });
    expect(warnings[0].message).toMatch(/no title/);
  });

  it('AF-1/2 reports a frontmatter without a title on line 1', () => {
    const { frontmatter, warnings } = parseTalk('---\nauthor: master\n---\n\nText.\n', FILE, opts);
    expect(frontmatter.title).toBe('');
    expect(warnings.map((w) => [w.line, /no title/.test(w.message)])).toEqual([[1, true]]);
  });

  it('AF-1/3 reports an unreadable frontmatter instead of throwing', () => {
    const read = () => parseTalk('---\ntitle: [unclosed\n---\n\nText.\n', FILE, opts);
    expect(read).not.toThrow();
    const { warnings } = read();
    expect(warnings.some((w) => /frontmatter/.test(w.message) && w.file === FILE)).toBe(true);
  });
});

describe('AF-2 the project line', () => {
  it('AF-2/1 reads a project, and a project with its subproject, without a problem', () => {
    const one = parseTalk('---\ntitle: T\nproject: _depth\n---\n\nText.\n', FILE, opts);
    const two = parseTalk('---\ntitle: T\nproject: _depth/data_gen\n---\n\nText.\n', FILE, opts);
    expect(one.frontmatter.project).toBe('_depth');
    expect(two.frontmatter.project).toBe('_depth/data_gen');
    expect([...one.warnings, ...two.warnings]).toEqual([]);
  });

  it('AF-2/1 a talk without the line has no project and no problem', () => {
    const { frontmatter, warnings } = parseTalk('---\ntitle: T\n---\n\nText.\n', FILE, opts);
    expect(frontmatter.project).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it.each([
    ['a/b/c', /"a\/b\/c" has more than two levels/],
    ['a//b', /"a\/\/b" has an empty level/],
    ['/a', /"\/a" has an empty level/],
    ['"my project"', /"my project" has a character other than ASCII letters, digits, - or _/],
    ['', /"project" in the frontmatter is empty/],
    ['[a, b]', /"project" in the frontmatter must be text/],
  ])('AF-2/2 the malformed value %j is reported on its line in plain words, and the talk has no project', (value, words) => {
    const { frontmatter, warnings } = parseTalk(`---\ntitle: T\nproject: ${value}\n---\n\nText.\n`, FILE, opts);
    expect(frontmatter.project).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ file: FILE, line: 3 });
    expect(warnings[0].message).toMatch(words);
    expect(warnings[0].message).toMatch(/project: <project> or project: <project>\/<subproject>/);
  });
});

describe('AF-3 the project rule', () => {
  it('AF-3/1 splits a project into its project and subproject', () => {
    expect(splitProject('_depth/data_gen')).toEqual({ project: '_depth', subproject: 'blender_data_gen' });
    expect(splitProject('_depth')).toEqual({ project: '_depth' });
  });

  it('AF-3/2 writes the line so the frontmatter reads it back as the same text', () => {
    for (const value of ['_depth/data_gen', '2026', '1e3', 'true', 'null', '-x']) {
      const line = projectLine(value);
      expect(line).toMatch(/^project: /);
      expect(parseTalk(`---\ntitle: T\n${line}\n---\n`, FILE, opts).frontmatter.project).toBe(value);
    }
    expect(projectLine('_depth/data_gen')).toBe('project: _depth/data_gen');
  });
});
