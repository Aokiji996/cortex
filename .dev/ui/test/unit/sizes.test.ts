// The window's five sizes (src/layout.ts): one place says them. They cover every width with no gap and no overlap, and no
// stylesheet and no script of the page asks for another width of the window. A container query (`@container`) follows a
// pane, not the window, and keeps its own numbers. Three things beside the sizes are named here: the growth above 120em,
// a phone's height, which is at most 31.25em on its side, and the 87.5em from which a LaTeX source, its PDF and the
// comments stand beside each other, which src/layout.ts says as THREE_PANES and nothing else may write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { media, NARROW, SIZES, THREE_PANES, under } from '../../src/layout.ts';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..', '..'), SRC = join(UI, 'src'), LIBRARY = join(UI, '..', 'present', 'components', 'src');
/** Where a size begins, in em: the only widths of the window anything may ask for. */
const LIMITS = ['37.5em', '52.5em', '75em', '100em'];
const PHONE_ON_ITS_SIDE = '(height <= 31.25em) and (width <= 60em)';

/** Whether a media query of range conditions holds in a window of so many em. */
function holdsAt(query: string, width: number, height: number): boolean {
  const one = (c: string) => {
    const m = /^\((?:([\d.]+)em (<=?) )?(width|height)(?: (<=?|>=?) ([\d.]+)em)?\)$/.exec(c.trim());
    assert.ok(m, `not a range in em: ${c}`);
    const v = m[3] === 'width' ? width : height, cmp = (a: number, op: string, b: number) => (op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b);
    return (!m[1] || cmp(Number(m[1]), m[2]!, v)) && (!m[4] || cmp(v, m[4], Number(m[5])));
  };
  return query.split(',').some((q) => q.split(' and ').every(one));
}
const sizeAt = (px: number, high = 900) => SIZES.filter((s) => holdsAt(media[s], px / 16, high / 16));

test('the sizes begin at 600, 840, 1,200 and 1,600 px, and every width, a part of a pixel too, has exactly one', () => {
  for (const [px, size] of [[280, 'compact'], [599, 'compact'], [599.9, 'compact'], [600, 'medium'], [839, 'medium'], [839.9, 'medium'], [840, 'expanded'], [1199, 'expanded'], [1199.9, 'expanded'], [1200, 'large'],
    [1599, 'large'], [1600, 'extra'], [5000, 'extra']] as const) assert.deepEqual(sizeAt(px), [size], `${px} px`);
  for (let px = 200; px < 2000; px += 0.25) assert.equal(sizeAt(px).length, 1, `${px} px`);
});

test('a window at most 500 px high and 960 px wide is a phone on its side: compact goes before the size of its width', () => {
  for (const [w, h] of [[844, 390], [667, 375], [960, 500]] as const) assert.equal(sizeAt(w, h)[0], 'compact', `${w} x ${h}`);
  for (const [w, h] of [[961, 390], [844, 501]] as const) assert.deepEqual(sizeAt(w, h), ['expanded'], `${w} x ${h}`);
  assert.equal(holdsAt(NARROW, 844 / 16, 390 / 16), false, 'narrow is a word for the width alone');
});

test('the sizes in their order', () => {
  assert.equal(under('compact', 'medium') && under('medium', 'expanded') && under('expanded', 'large') && under('large', 'extra'), true);
  assert.equal(under('large', 'large') || under('extra', 'large'), false);
});

const files = (dir: string, ending: RegExp): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), ending) : ending.test(e.name) ? [join(dir, e.name)] : []));

/** What a stylesheet's media queries ask of the window's width that is none of the limits, in words. */
function strange(css: string): string[] {
  const out: string[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@media([^{]*)\{/g)) {
    const query = m[1]!.replaceAll(PHONE_ON_ITS_SIDE, '');
    for (const c of query.match(/\([^()]*\)/g) ?? []) {
      if (!/width/.test(c)) continue;
      const ok = LIMITS.some((l) => c === `(width < ${l})` || c === `(width >= ${l})`) || LIMITS.some((a) => LIMITS.some((b) => c === `(${a} <= width < ${b})`));
      if (!ok) out.push(c);
    }
  }
  return out;
}

test('no stylesheet asks for another width of the window: the page\'s, and the component library\'s drawn in it', () => {
  const all = [...files(SRC, /\.css$/), ...files(LIBRARY, /\.css$/)];
  assert.ok(all.length > 20, `${all.length} stylesheets`);
  assert.deepEqual(all.flatMap((f) => strange(readFileSync(f, 'utf8')).map((c) => `${relative(UI, f)}: ${c}`)), []);
  for (const c of ['@media (max-width:899px){', '@media (width < 860px){', '@media (width <= 52.5em){', '@media (min-width:1600px){', '@media (pointer:coarse) and (max-width:820px){', '@media (width < 53em){']) assert.equal(strange(c).length, 1, c);
  for (const c of ['@media (width < 52.5em){', '@media (pointer:coarse){', '@container main (width < 860px){', '@media (max-height:31.25em){', '/* @media (max-width:899px){ */']) assert.deepEqual(strange(c), [], c);
});

/** What a script asks of the window's width by itself, in words. */
function asks(script: string): string[] {
  const code = script.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  return [/\((?:min|max)-(?:device-)?width\b[^)]*\)/g, /\(\s*(?:[\d.]+(?:px|em|rem)\s*<=?\s*)?width\s*[<>]=?[^)]*\)/g, /\b(?:innerWidth|outerWidth|screen\.width|documentElement\.clientWidth)\s*[<>]=?\s*[\d.]+/g].flatMap((r) => code.match(r) ?? [])
    .filter((x) => !/^\(\s*width\s*[<>]=?\s*[a-z]/i.test(x));      // a script's own number of that name, not the window's
}

test('src/layout.ts asks for the sizes, for a narrow window, and for the room of three panes by its name: 87.5em, inside large', () => {
  assert.equal(THREE_PANES, '(width >= 87.5em)');
  assert.deepEqual([87.49, 87.5].map((em) => [holdsAt(THREE_PANES, em, 60), holdsAt(media.large, em, 60)]), [[false, true], [true, true]]);
  const said = new Set([...Object.values(media).flatMap((q) => q.match(/\([^()]*width[^()]*\)/g) ?? []), NARROW, THREE_PANES]);
  const all = asks(readFileSync(join(SRC, 'layout.ts'), 'utf8'));
  assert.ok(all.includes(THREE_PANES) && all.length >= 6, all.join());
  assert.deepEqual(all.filter((c) => !said.has(c)), []);
  assert.equal(strange('@media (width < 87.5em){').length, 1, 'no stylesheet writes it');
});

test('no script asks for a width of the window by itself: src/layout.ts alone', () => {
  const all = files(SRC, /\.tsx?$/).filter((f) => relative(SRC, f) !== 'layout.ts');
  assert.ok(all.length > 60, `${all.length} scripts`);
  assert.deepEqual(all.flatMap((f) => asks(readFileSync(f, 'utf8')).map((c) => `${relative(UI, f)}: ${c}`)), []);
  for (const c of ["matchMedia('(max-width:640px)')", 'matchMedia(`(width < ${n}px)`)', "matchMedia('(37.5em <= width < 52.5em)')", 'if (window.innerWidth < 900) x()']) assert.equal(asks(c).length, 1, c);
  assert.deepEqual(asks("matchMedia('(pointer:coarse)')"), []);
});
