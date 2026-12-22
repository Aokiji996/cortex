// A throwaway code root with one talk, for the build-step tests: talks/<talk>/talk.md and the
// fixture files it names, copied in.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'components', 'fixtures');

export interface TalkRoot {
  root: string;
  talk: string;
  /** Absolute path of a file of the talk. */
  file(rel: string): string;
  remove(): void;
}

/**
 * Makes a code root holding one talk.
 *
 * @param source - The talk file's text.
 * @param files - Talk-relative path → fixture file name to copy there.
 */
export function makeTalk(source: string, files: Record<string, string> = {}): TalkRoot {
  const root = mkdtempSync(join(tmpdir(), 'pp-build-'));
  const talk = 't';
  const dir = join(root, 'talks', talk);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'talk.md'), source);
  for (const [rel, fixture] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    copyFileSync(join(FIXTURES, fixture), join(dir, rel));
  }
  return {
    root,
    talk,
    file: (rel) => join(dir, rel),
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
