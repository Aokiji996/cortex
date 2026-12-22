// CC-14: every internal name of a placed SVG made unique, its references rewritten.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { uniquifySvgIds } from '../../src/components/svg-ids';

const FIGURE = readFileSync(join(__dirname, 'fixtures', 'figure.svg'), 'utf8');

test('CC-14 ids are prefixed and every reference follows', () => {
  const out = uniquifySvgIds(FIGURE, 'pp-r1-');
  expect(out).toContain('id="pp-r1-arrow"');
  expect(out).toContain('url(#pp-r1-arrow)');
  expect(out).not.toMatch(/id="arrow"/);
  expect(out).not.toMatch(/url\(#arrow\)/);
});

test('CC-14 href, xlink:href and style references move; foreign references stay', () => {
  const svg = `<svg><defs><linearGradient id="g"/><path id="p"/></defs>
<style>#p { fill: url(#g); } .k { fill: url(#elsewhere); }</style>
<use href="#p"/><use xlink:href="#p"/><rect fill="url(#g)"/><rect fill="url(#elsewhere)"/></svg>`;
  const out = uniquifySvgIds(svg, 'x-');
  expect(out).toContain('id="x-g"');
  expect(out).toContain('id="x-p"');
  expect(out).toContain('href="#x-p"');
  expect(out).toContain('xlink:href="#x-p"');
  expect(out).toContain('#x-p { fill: url(#x-g); }');
  expect(out).toContain('url(#elsewhere)');
  expect(out).not.toContain('url(#x-elsewhere)');
});

test('CC-14 two placements of one SVG share no id', () => {
  const ids = (s: string) => [...s.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const a = ids(uniquifySvgIds(FIGURE, 'pp-a-'));
  const b = ids(uniquifySvgIds(FIGURE, 'pp-b-'));
  expect(a.length).toBeGreaterThan(0);
  expect(a.filter((id) => b.includes(id))).toEqual([]);
});
