// CC-5 keys, served paths and the index.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  diagramKey,
  diagramServedPaths,
  readCacheIndex,
  servedPath,
  stillKey,
  stillServedPath,
  writeCacheIndex,
} from '../../src/cache';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pp-cache-'));
  mkdirSync(join(root, 'talks', 't', 'media'), { recursive: true });
  mkdirSync(join(root, 'talks', 'other', 'media'), { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('CC-5 keys, served paths and the index', () => {
  test('CC-5/1 a diagram key that does not move', () => {
    const code = 'flowchart LR\n  a --> b';
    expect(diagramKey('mermaid', code)).toBe('c610812bbc239386');
    expect(diagramKey('d2', code)).toBe('b61539bceea5a2c8');
  });

  test('CC-5/2 a still key ignores attribute order and follows every value', () => {
    const a = stillKey('splat', { src: 'media/garden.ply', view: 'front.json' });
    const b = stillKey('splat', { view: 'front.json', src: 'media/garden.ply' });
    const c = stillKey('splat', { src: 'media/garden.ply', view: 'back.json' });
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    expect(stillKey('pointcloud', { src: 'media/garden.ply', view: 'front.json' })).not.toBe(a);
  });

  test('CC-5/3 an original is served from its talk', () => {
    expect(servedPath(root, 't', 'media/garden.ply')).toBe('talks/t/media/garden.ply');
    expect(servedPath(root, 't', './plot.png')).toBe('talks/t/plot.png');
  });

  test('CC-5/4 a file of another talk is served from that talk', () => {
    expect(servedPath(root, 't', '../other/media/x.ply')).toBe('talks/other/media/x.ply');
  });

  test('CC-5/5 a converted file is served from the build products', () => {
    writeCacheIndex(root, 't', {
      shown: { 'media/garden.ply': 'cache/t/shown/t/media/garden.sog' },
      diagrams: {},
      stills: {},
    });
    expect(servedPath(root, 't', 'media/garden.ply')).toBe('cache/t/shown/t/media/garden.sog');
    expect(servedPath(root, 't', './media/garden.ply')).toBe('cache/t/shown/t/media/garden.sog');
  });

  test('CC-5/6 a path out of the talks is refused, naming it', () => {
    expect(() => servedPath(root, 't', '../../etc/passwd')).toThrow(/\.\.\/\.\.\/etc\/passwd/);
  });

  test('CC-5/7 a talk not built has an empty index', () => {
    expect(readCacheIndex(root, 't')).toEqual({ shown: {}, diagrams: {}, stills: {} });
  });

  test('CC-5/7 an index written is read back', () => {
    const index = { shown: { 'a.mp4': 'cache/t/shown/t/a.mp4' }, diagrams: { k: { light: 'l', dark: 'd' } }, stills: { s: 'cache/t/stills/s.png' } };
    writeCacheIndex(root, 't', index);
    expect(readCacheIndex(root, 't')).toEqual(index);
  });

  test('CC-5 the fixed paths of pictures', () => {
    const code = 'flowchart LR\n  a --> b';
    expect(diagramServedPaths('t', diagramKey('mermaid', code))).toEqual({
      light: 'cache/t/diagrams/c610812bbc239386-light.svg',
      dark: 'cache/t/diagrams/c610812bbc239386-dark.svg',
    });
    expect(stillServedPath('t', '0123456789abcdef')).toBe('cache/t/stills/0123456789abcdef.png');
  });

  test('CC-5/8 a block\'s still key follows its content', () => {
    const a = stillKey('compare', {}, '![A](a.png)\n![B](b.png)');
    const b = stillKey('compare', {}, '![A](a.png)\n![C](c.png)');
    expect(a).not.toBe(b);
    expect(stillKey('compare', {}, '![A](a.png)\n![B](b.png)')).toBe(a);
  });

  test('CC-5/5 a converted file of another talk is served from the build products', () => {
    writeCacheIndex(root, 't', {
      shown: { '../other/media/x.mp4': 'cache/t/shown/other/media/x.mp4' },
      diagrams: {},
      stills: {},
    });
    expect(servedPath(root, 't', '../other/media/x.mp4')).toBe('cache/t/shown/other/media/x.mp4');
    expect(servedPath(root, 't', './../other/media/x.mp4')).toBe('cache/t/shown/other/media/x.mp4');
  });
});
