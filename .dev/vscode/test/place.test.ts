// Finding the worktree a window shows: its folder matched against the folders the hub lists for
// each project's worktrees, links resolved on both sides.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project, Worktree } from '../src/hub/types.ts';
import { fileOf, findPlace, itemOf, relOf, samePlace, splitItem, within, type Listed } from '../src/review/place.ts';
import { noReviewWords } from '../src/review/worktree.ts';
import { makeRepo, type TestRepo } from './repo.ts';

const project = (id: string, repo: string): Project => ({ id, repo, docs: path.join(repo, 'openspec'), there: true, priority: 0, held: 0 });
const worktree = (name: string, at: string): Worktree => ({
  name,
  path: at,
  branch: name,
  head: '',
  holder: null,
  openspec: [],
  waits: 0,
  commented: 0,
  approved: 0,
  held: 0,
  unread: 0,
  unread_since: '',
  settled: false,
});

describe('findPlace', () => {
  let repo: TestRepo;
  let demo: Listed;
  let other: Listed;
  beforeAll(() => {
    repo = makeRepo();
    demo = { project: project('demo', repo.dir), worktrees: [worktree('w1', repo.w1)] };
    const otherRepo = path.join(repo.top, 'ws/01-projects/other');
    fs.mkdirSync(path.join(otherRepo, 'src'), { recursive: true });
    other = { project: project('other', otherRepo), worktrees: [] };
  });
  afterAll(() => repo?.remove());

  const placed = (folders: string[], listed: Listed[] = [other, demo]) => {
    const found = findPlace(folders, listed);
    return found.is === 'worktree' ? found.place : undefined;
  };

  it("is a worktree for its top, wherever it lies: outside the workspace, as Orca makes them", () => {
    expect(within(repo.dir, repo.w1)).toBeUndefined(); // (the worktree is not under the repository)
    expect(findPlace([repo.w1], [other, demo])).toEqual({ is: 'worktree', place: { project: 'demo', worktree: 'w1', root: repo.w1, opened: repo.w1, inside: '' } });
  });

  it('is a worktree for a folder inside it, with where that folder lies in it', () => {
    const src = path.join(repo.w1, 'src');
    expect(placed([src])).toEqual({ project: 'demo', worktree: 'w1', root: repo.w1, opened: src, inside: 'src' });
    fs.mkdirSync(path.join(repo.w1, 'src/deep/er'), { recursive: true });
    expect(placed([path.join(repo.w1, 'src/deep/er')])?.inside).toBe('src/deep/er');
  });

  it('follows a link on the window\'s side: to the worktree\'s top, and to a folder inside it', () => {
    const link = path.join(repo.top, 'link-to-w1');
    fs.symlinkSync(repo.w1, link);
    expect(placed([link])).toEqual({ project: 'demo', worktree: 'w1', root: repo.w1, opened: link, inside: '' });
    expect(placed([path.join(link, 'src')])).toMatchObject({ worktree: 'w1', inside: 'src' });
    const inner = path.join(repo.top, 'link-to-src');
    fs.symlinkSync(path.join(repo.w1, 'src'), inner);
    expect(placed([inner])).toEqual({ project: 'demo', worktree: 'w1', root: repo.w1, opened: inner, inside: 'src' });
  });

  it('follows a link on the hub\'s side, and spells the root as the hub does', () => {
    const spelled = path.join(repo.top, 'orca-link');
    fs.symlinkSync(path.join(repo.top, 'orca'), spelled);
    const linked = path.join(spelled, 'workspaces/demo/w1');
    const listed = [{ project: demo.project, worktrees: [worktree('w1', linked)] }];
    expect(placed([repo.w1], listed)).toEqual({ project: 'demo', worktree: 'w1', root: linked, opened: repo.w1, inside: '' });
    expect(placed([linked], listed)).toMatchObject({ worktree: 'w1', root: linked, opened: linked });
  });

  it('is the main checkout, never reviewed, for a project\'s repository and any folder inside it', () => {
    expect(findPlace([repo.dir], [other, demo])).toEqual({ is: 'main', project: 'demo', folder: repo.dir });
    expect(findPlace([path.join(repo.dir, 'src')], [demo])).toEqual({ is: 'main', project: 'demo', folder: path.join(repo.dir, 'src') });
    expect(findPlace([path.join(repo.dir, 'openspec')], [demo])).toMatchObject({ is: 'main', project: 'demo' });
    const link = path.join(repo.top, 'link-to-main');
    fs.symlinkSync(repo.dir, link);
    expect(findPlace([link], [demo])).toEqual({ is: 'main', project: 'demo', folder: link });
    expect(noReviewWords(findPlace([repo.dir], [demo]), 1)).toBe("This window's folder is the main checkout of demo: the main checkout is not reviewed; open a worktree.");
  });

  it('is a worktree, not the main checkout, for a worktree that lies inside the repository\'s folder', () => {
    const inner = repo.worktree('w3', path.join(repo.dir, '.worktrees/w3'));
    const listed = [{ project: demo.project, worktrees: [...demo.worktrees, worktree('w3', inner)] }];
    expect(placed([inner], listed)).toMatchObject({ worktree: 'w3', root: inner });
    expect(placed([path.join(inner, 'src')], listed)).toMatchObject({ worktree: 'w3', inside: 'src' });
    // a checkout below the repository that the hub does not list is no part of the main checkout either
    expect(findPlace([inner], [demo])).toEqual({ is: 'none' });
    expect(findPlace([path.join(inner, 'src')], [demo])).toEqual({ is: 'none' });
  });

  it('is nothing for a foreign folder: outside every project, a folder that holds worktrees, one that is not there, and with no project', () => {
    for (const folder of [repo.top, path.join(repo.top, 'orca/workspaces/demo'), path.join(repo.top, 'ws'), path.join(repo.top, 'not-there'), '/']) {
      expect(findPlace([folder], [other, demo])).toEqual({ is: 'none' });
    }
    expect(findPlace([repo.w1], [])).toEqual({ is: 'none' });
    expect(findPlace([], [demo])).toEqual({ is: 'none' });
    expect(noReviewWords({ is: 'none' }, 1)).toBe("This window's folder is no worktree of any project.");
    expect(noReviewWords({ is: 'none' }, 0)).toBe('This window has no folder open.');
    expect(noReviewWords(findPlace([repo.w1], [demo]), 1)).toBeUndefined();
  });

  it('is nothing for a worktree whose folder is gone', () => {
    const gone = path.join(repo.top, 'orca/workspaces/demo/gone');
    expect(findPlace([gone], [{ project: demo.project, worktrees: [worktree('gone', gone)] }])).toEqual({ is: 'none' });
  });

  it('takes the first of the window\'s folders that lies in a worktree; a main checkout only when none does', () => {
    expect(placed([repo.top, repo.dir, repo.w1])?.worktree).toBe('w1');
    expect(findPlace([repo.top, other.project.repo, repo.dir], [other, demo])).toMatchObject({ is: 'main', project: 'other' });
  });

  it('of two worktrees that hold the folder, takes the inner one', () => {
    const outer = repo.worktree('outer');
    const nested = repo.worktree('nested', path.join(outer, 'nested'));
    const listed = [{ project: demo.project, worktrees: [worktree('nested', nested), worktree('outer', outer)] }];
    expect(placed([path.join(nested, 'src')], listed)).toMatchObject({ worktree: 'nested', inside: 'src' });
    expect(placed([path.join(outer, 'src')], listed)).toMatchObject({ worktree: 'outer', inside: 'src' });
  });

  it('tells two places apart by their worktree and by the window\'s folder', () => {
    const at = placed([repo.w1])!;
    expect(samePlace(at, placed([repo.w1]))).toBe(true);
    expect(samePlace(at, placed([path.join(repo.w1, 'src')]))).toBe(false);
    expect(samePlace(at, undefined)).toBe(false);
    expect(samePlace(undefined, undefined)).toBe(true);
  });
});

describe('the files of a place', () => {
  const top = { root: '/hub/w1', opened: '/win/w1', inside: '' };
  const inner = { root: '/hub/w1', opened: '/win/src', inside: 'src' };

  it('names a file as the window spells it where it lies under the window\'s folder, else under the worktree\'s', () => {
    expect(fileOf(top, 'src/a.ts')).toBe(path.normalize('/win/w1/src/a.ts'));
    expect(fileOf(inner, 'src/a.ts')).toBe(path.normalize('/win/src/a.ts'));
    expect(fileOf(inner, 'src/deep/b.ts')).toBe(path.normalize('/win/src/deep/b.ts'));
    expect(fileOf(inner, 'lib/c.ts')).toBe(path.normalize('/hub/w1/lib/c.ts'));
    expect(fileOf(inner, 'srcs/c.ts')).toBe(path.normalize('/hub/w1/srcs/c.ts'));
  });

  it('reads a file on disk as a path from the worktree\'s top, however it is spelled', () => {
    expect(relOf(top, '/win/w1/src/a.ts')).toBe('src/a.ts');
    expect(relOf(top, '/hub/w1/src/a.ts')).toBe('src/a.ts');
    expect(relOf(inner, '/win/src/a.ts')).toBe('src/a.ts');
    expect(relOf(inner, '/win/src')).toBe('src');
    expect(relOf(inner, '/hub/w1/lib/c.ts')).toBe('lib/c.ts');
    expect(relOf(top, '/win/w1')).toBeUndefined();
    expect(relOf(top, '/elsewhere/a.ts')).toBeUndefined();
  });
});

describe('items and paths', () => {
  it('splits an item at its first colon', () => {
    expect(splitItem('w1:src/a.ts')).toEqual({ worktree: 'w1', rel: 'src/a.ts' });
    expect(splitItem('w1:src/a:b.ts')).toEqual({ worktree: 'w1', rel: 'src/a:b.ts' });
    expect(splitItem('no-colon')).toEqual({ worktree: '', rel: 'no-colon' });
    expect(itemOf({ worktree: 'w1' }, 'src/a.ts')).toBe('w1:src/a.ts');
  });
  it('says where a path lies in a folder', () => {
    expect(within('/a', '/a/b/c')).toBe('b/c');
    expect(within('/a', '/a/..notes')).toBe('..notes');
    expect(within('/a', '/a')).toBeUndefined();
    expect(within('/a', '/b')).toBeUndefined();
    expect(within('/a', '/a/../b')).toBeUndefined();
  });
});
