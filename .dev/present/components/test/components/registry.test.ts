// CC-1 the name table, CC-2 reading a call's attributes.
import { describe, expect, test } from 'vitest';
import { COMPONENTS } from '../../src/components';
import { findComponent, readAttributes, readProps, REGISTRY, type ComponentSpec } from '../../src/registry';

const P = 'path';
const N = 'number';
const B = 'boolean';
const S = 'string';

// name → form, still, [attribute, type, required, default]
const TABLE: Record<string, { form: 'leaf' | 'container'; component: string; still: boolean; attrs: [string, unknown, boolean, string | undefined][] }> = {
  chart: { form: 'leaf', component: 'Chart', still: true, attrs: [['src', 'data', true, undefined], ['height', N, false, '420'], ['caption', S, false, undefined]] },
  svg: { form: 'leaf', component: 'Svg', still: false, attrs: [['src', P, true, undefined], ['caption', S, false, undefined]] },
  html: { form: 'leaf', component: 'Html', still: false, attrs: [['src', P, true, undefined], ['height', N, false, '480'], ['caption', S, false, undefined]] },
  splat: { form: 'leaf', component: 'Splat', still: true, attrs: [['src', P, true, undefined], ['view', P, false, undefined], ['height', N, false, '540'], ['caption', S, false, undefined]] },
  pointcloud: {
    form: 'leaf', component: 'PointCloud', still: true,
    attrs: [['src', P, true, undefined], ['view', P, false, undefined], ['points', N, false, '2000000'], ['size', N, false, undefined], ['color', S, false, undefined], ['height', N, false, '540'], ['caption', S, false, undefined]],
  },
  video: { form: 'leaf', component: 'Video', still: true, attrs: [['src', P, true, undefined], ['start', N, false, '0'], ['autoplay', B, false, 'false'], ['loop', B, false, 'false'], ['caption', S, false, undefined]] },
  compare: {
    form: 'container', component: 'Compare', still: true,
    attrs: [['mode', { oneOf: ['slider', 'wipe', 'side', 'grid'] }, false, undefined], ['position', N, false, '50'], ['start', N, false, '0'], ['sync', B, false, 'true'], ['link', B, false, 'true'], ['columns', N, false, undefined], ['height', N, false, undefined], ['caption', S, false, undefined]],
  },
};

function spec(name: string): ComponentSpec {
  const s = findComponent(name);
  if (!s) throw new Error(`no ${name} in the table`);
  return s;
}

// The edit distance between two names, for the one-letter rule.
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

describe('CC-1 the name table', () => {
  test('CC-1/1 the seven names, with their forms, attributes and components', () => {
    expect(REGISTRY.map((s) => s.name).sort()).toEqual(Object.keys(TABLE).sort());
    for (const [name, row] of Object.entries(TABLE)) {
      const s = spec(name);
      expect(s.form, name).toBe(row.form);
      expect(s.component, name).toBe(row.component);
      expect(s.description.length, `${name} description`).toBeGreaterThan(0);
      expect(s.attributes.map((a) => [a.name, a.type, a.required ?? false, a.default]), name).toEqual(row.attrs);
      for (const a of s.attributes) expect(a.description.length, `${name}.${a.name}`).toBeGreaterThan(0);
      expect(COMPONENTS[row.component], `${row.component} exported`).toBeTypeOf('function');
    }
  });

  test('CC-1/2 a name is found only when written exactly', () => {
    expect(findComponent('chart')?.component).toBe('Chart');
    expect(findComponent('Chart')).toBeUndefined();
  });

  test('CC-1/3 no name is a typo away from a box or a block', () => {
    const reserved = ['note', 'tip', 'info', 'warning', 'danger', 'caution', 'speaker', 'steps', 'deck-only', 'docs-only'];
    expect(REGISTRY.length).toBe(7);
    for (const s of REGISTRY) for (const r of reserved) expect(distance(s.name, r), `${s.name} vs ${r}`).toBeGreaterThan(1);
  });

  test('CC-1/5 which calls draw 3D', () => {
    expect(REGISTRY.filter((s) => s.webgl).map((s) => s.name).sort()).toEqual(['pointcloud', 'splat']);
  });

  test('CC-1/4 which calls take a still picture', () => {
    expect(REGISTRY.filter((s) => s.still).map((s) => s.name).sort()).toEqual(['chart', 'compare', 'pointcloud', 'splat', 'video']);
    expect(REGISTRY.filter((s) => !s.still).map((s) => s.name).sort()).toEqual(['html', 'svg']);
  });
});

describe('CC-2 reading a call\'s attributes', () => {
  test('CC-2/1 typed values with defaults', () => {
    const r = readAttributes(spec('video'), { src: 'media/run.mp4', autoplay: '' });
    expect(r.problems).toEqual([]);
    expect(r.values).toEqual({ src: 'media/run.mp4', autoplay: true, start: 0, loop: false });
  });

  test('CC-2/2 a number that is not one', () => {
    const r = readAttributes(spec('chart'), { src: 'rmse.json', height: 'tall' });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0].attribute).toBe('height');
    expect(r.problems[0].message).toMatch(/"height"/);
    expect(r.problems[0].message).toMatch(/a number/);
    expect(r.values.height).toBe(420);
  });

  test('CC-2/7 wipe and slider both name the divider layout', () => {
    for (const mode of ['wipe', 'slider']) {
      const r = readAttributes(spec('compare'), { mode });
      expect(r.problems).toEqual([]);
      expect(r.values.mode).toBe(mode);
    }
  });

  test('CC-2/3 a choice outside its list', () => {
    const r = readAttributes(spec('compare'), { mode: 'stack' });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0].attribute).toBe('mode');
    expect(r.problems[0].message).toMatch(/"mode"/);
    expect(r.problems[0].message).toMatch(/slider, wipe, side, grid/);
    expect(r.values.mode).toBeUndefined();
  });

  test('CC-2/4 an unknown and a missing attribute', () => {
    const r = readAttributes(spec('splat'), { scr: 'media/garden.ply' });
    expect(r.problems).toContainEqual({ attribute: 'scr', message: expect.stringMatching(/splat has no attribute "scr"/) });
    expect(r.problems).toContainEqual({ attribute: 'src', message: expect.stringMatching(/"src" is required/) });
    expect(r.values.scr).toBeUndefined();
  });

  test('CC-2/6 a yes/no written otherwise is a problem; bare and false are not', () => {
    const r = readAttributes(spec('video'), { src: 'a.mp4', autoplay: 'maybe' });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0].attribute).toBe('autoplay');
    expect(r.problems[0].message).toMatch(/"autoplay"/);
    expect(r.values.autoplay).toBe(false);
    expect(readAttributes(spec('video'), { src: 'a.mp4', autoplay: '' }).problems).toEqual([]);
    expect(readAttributes(spec('video'), { src: 'a.mp4', autoplay: 'false' }).problems).toEqual([]);
  });

  test('CC-2/5 a component reads text and typed props alike', () => {
    const fromTalk = readProps('video', { src: 'talks/t/a.mp4', autoplay: '', loop: 'false', start: '1.5', still: 'cache/t/stills/k.png', line: '7' });
    const fromCode = readProps('video', { src: 'talks/t/a.mp4', autoplay: true, loop: false, start: 1.5 });
    expect(fromTalk).toEqual({ src: 'talks/t/a.mp4', autoplay: true, loop: false, start: 1.5 });
    expect(fromCode).toEqual(fromTalk);
  });

  test('CC-2/8 packed content of a data attribute is kept as it is', () => {
    const figure = { data: [{ type: 'bar' }], layout: {} };
    expect(readProps('chart', { src: figure, height: '300' })).toEqual({ src: figure, height: 300 });
    expect(readProps('chart', { src: 'talks/t/rmse.json' })).toEqual({ src: 'talks/t/rmse.json', height: 420 });
  });
});
