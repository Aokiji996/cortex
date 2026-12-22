// The site build's lock when two builds find a killed build's lock at the same moment. Two real
// build commands spend about a second starting before they reach the lock, so they almost never
// meet there; here the other build takes the lock over at the one moment that matters, between
// this build reading the stale lock and taking it, every time. No Docusaurus run: a build that
// gets past the lock stops where it would start writing.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { buildSite } from '../src/build';
import { makePagesRoot, pagesOf, removeRoot } from './helpers/fixture';

/** The lock being raced for, and what the other build does when this one reads it. */
const race = vi.hoisted(() => ({ lock: '', meanwhile: undefined as (() => void) | undefined }));
/** What a build that got past the lock throws, where it would start writing the site. */
const PAST_THE_LOCK = 'went past the lock';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  // The read returns what was in the lock when it was read; the other build acts right after.
  const readFileSync = ((file: Parameters<typeof actual.readFileSync>[0], ...rest: unknown[]) => {
    const read = (actual.readFileSync as (...args: unknown[]) => unknown)(file, ...rest);
    if (file === race.lock && race.meanwhile !== undefined) {
      const meanwhile = race.meanwhile;
      race.meanwhile = undefined;
      meanwhile();
    }
    return read;
  }) as typeof actual.readFileSync;
  const mkdirSync = ((dir: Parameters<typeof actual.mkdirSync>[0], ...rest: unknown[]) => {
    if (String(dir).endsWith('.building')) throw new Error(PAST_THE_LOCK);
    return (actual.mkdirSync as (...args: unknown[]) => unknown)(dir, ...rest);
  }) as typeof actual.mkdirSync;
  return { ...actual, readFileSync, mkdirSync, default: { ...actual, readFileSync, mkdirSync } };
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  race.lock = '';
  race.meanwhile = undefined;
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

/** A running process standing for the other build. */
function otherBuild(): ChildProcess {
  const child = spawn('sleep', ['600'], { stdio: 'ignore' });
  cleanups.push(() => child.kill('SIGKILL'));
  return child;
}

test('a build that reads a stale lock while another build takes it over gives way', async () => {
  const root = makePagesRoot();
  cleanups.push(() => removeRoot(root));
  const outDir = join(root, '.cache', 'stale');
  const lock = `${outDir}.lock`;
  // A lock naming process ids above the kernel's largest: its build is gone.
  writeFileSync(lock, '4194305\n4194306');
  const other = otherBuild();
  race.lock = lock;
  race.meanwhile = () => {
    // The other build takes the stale lock over, its own lock written whole.
    writeFileSync(`${lock}.other`, String(other.pid));
    renameSync(`${lock}.other`, lock);
  };

  await expect(buildSite({ pages: pagesOf(root), outDir })).rejects.toThrow(
    `Another build of the site is still writing ${outDir} (process ${other.pid})`,
  );
  expect(race.meanwhile, 'the build never read the stale lock').toBeUndefined();
  // The other build's lock is left as it wrote it, and nothing of this build is left behind.
  expect(readFileSync(lock, 'utf8')).toBe(String(other.pid));
  expect(existsSync(outDir)).toBe(false);
  expect(readdirSync(join(root, '.cache')).sort()).toEqual(['alpha', 'stale.lock']);
});
