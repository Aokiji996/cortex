// part.sh installs the part's packages with npm ci, which empties node_modules first. A part whose
// node_modules is a link, or lies outside the checkout the script runs in, is never installed: a
// worktree linked to the main checkout's install once had that install emptied by it.
// The script runs here in a checkout of its own, with an npm and a node that only leave a mark.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'part.sh');

let dir: string, root: string, part: string, other: string, bin: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'part-sh-'));
  root = join(dir, 'checkout');
  part = join(root, '.dev', 'present', 'part');
  other = join(dir, 'main', 'part');
  bin = join(dir, 'bin');
  for (const d of [part, join(root, '.dev', 'present', 'components', 'src'), join(other, 'node_modules'), bin]) mkdirSync(d, { recursive: true });
  copyFileSync(SCRIPT, join(root, '.dev', 'present', 'part.sh'));
  writeFileSync(join(other, 'node_modules', 'kept'), 'the other checkout\'s install');
  // npm ci and node build.mjs as marks: the build leaves the manifest the script asks for.
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD" > "${dir}/npm-ran"\n`);
  writeFileSync(join(bin, 'node'), '#!/bin/sh\nmkdir -p dist && echo {} > dist/manifest.json\n');
  for (const f of ['npm', 'node']) chmodSync(join(bin, f), 0o755);
  spawnSync('git', ['init', '-q'], { cwd: root });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = () => spawnSync('bash', [join(root, '.dev', 'present', 'part.sh')], {
  encoding: 'utf8',
  env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
});

test('a node_modules that is a link stops the script with one line, and nothing is installed', () => {
  symlinkSync(join(other, 'node_modules'), join(part, 'node_modules'));
  const r = run();
  expect(r.status).toBe(1);
  expect(r.stderr.trim().split('\n')).toHaveLength(1);
  expect(r.stderr).toMatch(/node_modules is a link to .*main\/part\/node_modules; npm ci would empty what it leads to/);
  expect(existsSync(join(dir, 'npm-ran'))).toBe(false);
  expect(existsSync(join(other, 'node_modules', 'kept'))).toBe(true);
});

test('a part folder that leads outside the checkout stops the script too', () => {
  rmSync(part, { recursive: true });
  symlinkSync(other, part);
  const r = run();
  expect(r.status).toBe(1);
  expect(r.stderr.trim().split('\n')).toHaveLength(1);
  expect(r.stderr).toMatch(/outside this checkout/);
  expect(existsSync(join(dir, 'npm-ran'))).toBe(false);
  expect(existsSync(join(other, 'node_modules', 'kept'))).toBe(true);
});

test('a node_modules of the checkout\'s own, or none yet, is installed and built', () => {
  for (const own of [false, true]) {
    if (own) mkdirSync(join(part, 'node_modules'));
    rmSync(join(dir, 'npm-ran'), { force: true });
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/built from \.dev\/present\/components/);
    expect(existsSync(join(dir, 'npm-ran'))).toBe(true);
  }
});
