// A scratch project for the tests, laid out as the hub finds one: the project's repository at
// `<top>/ws/01-projects/demo`, whose `main` holds src/a.ts and an `openspec` folder, and a worktree
// `w1` on branch w1 outside the workspace, at `<top>/orca/workspaces/demo/w1`, as Orca makes them,
// that changes src/a.ts and adds src/d.ts. A second worktree `w2` beside it, on branch w2, adds
// src/n.ts: what is another worktree's stays out of w1's review.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface TestRepo {
  /** The scratch folder that holds the workspace and the worktrees. */
  top: string;
  /** The project's repository: its main checkout. */
  dir: string;
  /** The worktree w1's folder. */
  w1: string;
  /** The worktree w2's folder. */
  w2: string;
  git(...args: string[]): string;
  /** Adds another worktree of the repository, at `at` (by default beside w1), on a branch of its name. */
  worktree(name: string, at?: string): string;
  /** Writes a file under `at` (the repository by default). */
  write(file: string, content: string, at?: string): void;
  remove(): void;
}

export const A_MAIN = 'export function a() {\n  return 1;\n}\n';
export const A_W1 = 'export function a() {\n  const one = 1;\n  const two = 2;\n  return one + two;\n}\n';
export const D_W1 = 'export const d = 4;\n';
export const N_W2 = 'export const n = 9;\n';

export function makeRepo(): TestRepo {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-')));
  const dir = path.join(top, 'ws/01-projects/demo');
  const worktrees = path.join(top, 'orca/workspaces/demo');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(worktrees, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, encoding: 'utf8' });
  const write = (file: string, content: string, at = dir) => {
    fs.mkdirSync(path.dirname(path.join(at, file)), { recursive: true });
    fs.writeFileSync(path.join(at, file), content);
  };
  git('init', '-q', '-b', 'main');
  write('src/a.ts', A_MAIN);
  write('README.md', '# Scratch\n');
  write('openspec/project.md', '# Scratch\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const worktree = (name: string, at = path.join(worktrees, name)) => {
    git('worktree', 'add', '-q', '-b', name, at);
    return at;
  };
  const w1 = worktree('w1');
  write('src/a.ts', A_W1, w1);
  write('src/d.ts', D_W1, w1);
  const w2 = worktree('w2');
  write('src/n.ts', N_W2, w2);
  return {
    top,
    dir,
    w1,
    w2,
    git,
    worktree,
    write,
    remove() {
      fs.rmSync(top, { recursive: true, force: true });
    },
  };
}
