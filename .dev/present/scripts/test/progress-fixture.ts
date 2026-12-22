// A progress project in a temporary folder, for the tests of the check and the export: a git
// repository with merged pages of the project `demo`, its media folder outside git, and a folder
// releases go to.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** The component library's test files. */
export const FIXTURES = join(import.meta.dirname, '..', '..', 'components', 'test', 'components', 'fixtures');

export interface ProgressProject {
  /** The temporary folder holding everything. */
  top: string;
  /** The progress project's main checkout. */
  repo: string;
  /** The folder releases go to. */
  release: string;
  /** A folder for the export's working files. */
  work: string;
  /** Writes a file of the checkout, making its folders. */
  put(rel: string, content: string | Buffer): string;
  /** Copies one of the library's test files into the checkout. */
  copy(fixture: string, rel: string): void;
  /** Runs git in the checkout. */
  git(...args: string[]): string;
  /** Commits everything that is not ignored. */
  commit(message?: string): void;
  remove(): void;
}

/** Makes an empty progress project: a repository whose `.gitignore` leaves out `media`. */
export function makeProgressProject(): ProgressProject {
  const top = mkdtempSync(join(tmpdir(), 'present-progress-'));
  const repo = join(top, 'progress');
  const release = join(top, 'release');
  mkdirSync(repo);
  mkdirSync(release);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const put = (rel: string, content: string | Buffer) => {
    const file = join(repo, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    return file;
  };
  git('init', '-q', '-b', 'main');
  put('.gitignore', '/media\n');
  return {
    top,
    repo,
    release,
    work: join(top, 'work'),
    put,
    copy: (fixture, rel) => {
      mkdirSync(dirname(join(repo, rel)), { recursive: true });
      copyFileSync(join(FIXTURES, fixture), join(repo, rel));
    },
    git,
    commit: (message = 'pages') => {
      git('add', '-A');
      git('commit', '-q', '-m', message);
    },
    remove: () => rmSync(top, { recursive: true, force: true }),
  };
}
