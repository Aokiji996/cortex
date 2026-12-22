// The reading entry is the Node-safe one: the builds load it in Node, so it must re-export the
// library's KaTeX options and must never pull in a stylesheet.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KATEX_OPTIONS as LIBRARY_OPTIONS } from '../../src/components/math';
import * as reading from '../../src/reading';

const ENTRY = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/reading/index.ts');

/** Every file the entry imports by a relative path, followed through the whole graph. */
function localImports(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  if (!/\.tsx?$/.test(file)) return seen;
  for (const [, spec] of readFileSync(file, 'utf8').matchAll(/(?:import|export)[^'"]*?from\s+['"](\.[^'"]+)['"]|import\s+['"](\.[^'"]+)['"]/g)) {
    if (!spec) continue;
    const base = join(dirname(file), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((p) => existsSync(p) && !p.endsWith('/'));
    localImports(found ?? base, seen);
  }
  return seen;
}

describe('the reading entry', () => {
  it('re-exports the library KaTeX options the builds typeset with', () => {
    expect((reading as Record<string, unknown>).KATEX_OPTIONS).toBe(LIBRARY_OPTIONS);
  });

  it('loads no stylesheet and no component file', () => {
    const files = [...localImports(ENTRY)];
    expect(files.filter((f) => f.endsWith('.css') || f.endsWith('.tsx'))).toEqual([]);
    for (const file of files.filter((f) => /\.tsx?$/.test(f))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/import\s+['"][^'"]+\.css['"]/);
    }
  });
});
