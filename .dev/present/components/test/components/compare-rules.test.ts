// The rules of a comparison of any items (master: "any numbers comparision"): which layout it takes, how many columns,
// what is still refused and in which words, when sync=false holds, and which ranges linked charts share.
import { describe, expect, test } from 'vitest';
import { sharedRanges } from '../../src/components/compare/link';
import { autoColumns, checkItems, compareLayout, compareSyncProblem, type CompareKind } from '../../src/registry';

const of = (...kinds: CompareKind[]) => kinds.map((kind) => ({ kind }));

describe('the layout of a comparison', () => {
  test('two pictures or two videos take the divider, as before; anything else the grid; a mode written decides', () => {
    expect(compareLayout(['image', 'image'])).toBe('divider');
    expect(compareLayout(['video', 'video'])).toBe('divider');
    expect(compareLayout(['image', 'video'])).toBe('grid');
    expect(compareLayout(['image', 'image', 'image'])).toBe('grid');
    expect(compareLayout(['chart', 'chart'])).toBe('grid');
    expect(compareLayout(['splat', 'splat'])).toBe('grid');
    expect(compareLayout(['video', 'video', 'video'])).toBe('grid');
    expect(compareLayout(['image', 'image'], 'grid')).toBe('grid');
    expect(compareLayout(['image', 'image'], 'side')).toBe('side');
    expect(compareLayout(['video', 'video'], 'wipe')).toBe('divider');
  });

  test('the columns follow the count (two up to four, as a grid of videos had), and the width bounds them', () => {
    expect([2, 3, 4, 5, 6, 9, 10, 40].map((n) => autoColumns(n))).toEqual([2, 2, 2, 3, 3, 3, 4, 4]);
    expect(autoColumns(10, 1000)).toBe(4);
    expect(autoColumns(10, 500)).toBe(2);
    expect(autoColumns(10, 100)).toBe(1);
    expect(autoColumns(1)).toBe(1);
  });
});

describe('what a comparison refuses, in plain words', () => {
  test('fewer than two items', () => {
    expect(checkItems(of('image'))).toBe('A comparison needs two items or more; this one has one.');
    expect(checkItems([])).toBe('A comparison needs two items or more; this one has zero.');
  });

  test('the divider over anything but two pictures or two videos', () => {
    expect(checkItems(of('image', 'image', 'image'), 'slider')).toBe('A divider compares two pictures or two videos; this one has three pictures. Write mode=grid, or leave the mode out.');
    expect(checkItems(of('chart', 'chart'), 'wipe')).toMatch(/this one has two charts\./);
    expect(checkItems(of('image', 'svg', 'html'), 'slider')).toMatch(/this one has a picture, an SVG and an HTML file\./);
    expect(checkItems(of('splat', 'pointcloud'), 'slider')).toMatch(/this one has a splat and a point cloud\./);
  });

  test('a number of columns that is not a whole number from 1', () => {
    expect(checkItems(of('image', 'image'), 'grid', 0)).toBe('"columns" is a whole number from 1 up; this one is 0.');
    expect(checkItems(of('image', 'image'), 'grid', 2.5)).toBe('"columns" is a whole number from 1 up; this one is 2.5.');
  });

  test('no number of items is too many, and any kinds share a grid', () => {
    expect(checkItems(of(...Array.from({ length: 30 }, () => 'image' as const)))).toBeUndefined();
    expect(checkItems(of('image', 'video', 'chart', 'svg', 'html', 'splat', 'pointcloud'), 'grid', 3)).toBeUndefined();
    expect(checkItems(of('image', 'image'), 'slider')).toBeUndefined();
    expect(checkItems(of('video', 'video'), 'side')).toBeUndefined();
  });
});

describe('sync=false', () => {
  test('holds for videos outside the divider, a mix with other items included; is reported under the divider and without a video', () => {
    expect(compareSyncProblem(true, undefined, ['image', 'image'])).toBeUndefined();
    expect(compareSyncProblem(false, 'side', ['video', 'video'])).toBeUndefined();
    expect(compareSyncProblem(false, undefined, ['video', 'video', 'video'])).toBeUndefined();
    expect(compareSyncProblem(false, undefined, ['video', 'chart'])).toBeUndefined();
    expect(compareSyncProblem(false, undefined, ['video', 'video'])).toMatch(/under the divider the videos stay synced/);
    expect(compareSyncProblem(false, 'grid', ['image', 'chart'])).toMatch(/sync applies to videos only/);
    // No item known: the mode alone judges.
    expect(compareSyncProblem(false, 'grid', [])).toBeUndefined();
    expect(compareSyncProblem(false, undefined, [])).toMatch(/under the divider/);
  });
});

describe('linked charts', () => {
  test('share the ranges of their axes and their return to the whole, nothing else', () => {
    expect(
      sharedRanges({
        'xaxis.range[0]': 1,
        'xaxis.range[1]': 4,
        'yaxis2.range': [0, 2],
        'xaxis.autorange': true,
        dragmode: 'zoom',
        'title.text': 'x',
        'xaxis.title.text': 'step',
      }),
    ).toEqual({ 'xaxis.range[0]': 1, 'xaxis.range[1]': 4, 'yaxis2.range': [0, 2], 'xaxis.autorange': true });
  });
});
