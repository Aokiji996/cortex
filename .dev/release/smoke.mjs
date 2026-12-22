// One review round on an installed Cortex, on Linux, macOS or Windows: the page answers, a project
// is made, an agent takes a worktree of it, its files wait, the user approves and sends, the agent
// reads that, and the worktree goes without taking anything of the workspace with it.
//
//   node .dev/release/smoke.mjs        in the workspace; its services must run
//
// It makes a project named smoke-<time> in 01-projects and removes it at the end. It is for a
// fresh workspace, such as a test machine's.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cortex = join(root, '.dev', 'bin', process.platform === 'win32' ? 'cortex.exe' : 'cortex');
const hub = `http://127.0.0.1:${process.env.CORTEX_PORT ?? 46600}`;
const name = `smoke-${Date.now().toString(36)}`;
const project = join(root, '01-projects', name);
const outside = realpathSync(mkdtempSync(join(tmpdir(), 'cortex-smoke-')));
const worktree = join(outside, 'w1');

function run(program, ...args) {
  const out = spawnSync(program, args, { encoding: 'utf8' });
  assert.equal(out.status, 0, `${basename(program)} ${args.join(' ')}: ${out.error ?? ''}\n${out.stdout}${out.stderr}`);
  return out.stdout.trim();
}
const git = (...args) => run('git', '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.invalid', ...args);
async function call(method, path, body, headers = {}) {
  const r = await fetch(hub + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const text = await r.text();
  assert.equal(r.status, 200, `${method} ${path}: HTTP ${r.status} ${text}`);
  return r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
}
const tool = (what, args) => call('POST', `/v1/mcp/${what}`, { client: 'cc', args }, { 'x-hub-client': 'mcp' });
async function until(what, look) {
  for (const end = Date.now() + 20_000; ;) {
    const v = await look();
    if (v) return v;
    assert.ok(Date.now() < end, `it did not come: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const step = (text) => console.log(`ok   ${text}`);

const kept = () => readdirSync(join(root, '.claude', 'skills')).sort().join();
const skills = kept();
try {
  assert.match(await call('GET', '/'), /<!doctype html>/i);
  step('the page');

  Object.assign(process.env, { GIT_AUTHOR_NAME: 'smoke', GIT_AUTHOR_EMAIL: 'smoke@example.invalid', GIT_COMMITTER_NAME: 'smoke', GIT_COMMITTER_EMAIL: 'smoke@example.invalid' });
  run(cortex, 'new', name, '--no-orca', '--no-vault');
  git('-C', project, 'worktree', 'add', '-q', '-b', 'w1', worktree);
  run(cortex, 'link', worktree);
  assert.ok(lstatSync(join(worktree, '.claude')).isSymbolicLink(), '.claude is a link');
  assert.ok(existsSync(join(worktree, '.claude', 'skills', 'cortex', 'SKILL.md')), 'the skills are read through it');
  assert.equal(git('-C', worktree, 'status', '--porcelain'), '', 'a linked worktree is clean');
  step('a project, its worktree and its links');

  const { agent } = await tool('take', { dir: worktree });
  writeFileSync(join(worktree, 'openspec', 'note.md'), '# A note\n\nOne line.\n');
  writeFileSync(join(worktree, 'main.py'), 'print("smoke")\n');
  const items = () => call('GET', `/v1/projects/${name}/items`);
  const note = await until('both files wait', async () => {
    const list = await items();
    return list.length === 2 && list.every((i) => i.state === 'needs_review') && list.find((i) => i.item === 'w1:openspec/note.md');
  });
  step(`${agent} holds it, and its two files wait, no other`);

  await call('POST', `/v1/projects/${name}/approve`, { item: note.item, hash: note.hash });
  await call('POST', `/v1/projects/${name}/send`, {});
  const read = await tool('read', { agent });
  assert.ok(read.approved.some((a) => a.item === note.item), `the agent reads the approval: ${JSON.stringify(read)}`);
  step('an approval, sent and read');

  git('-C', project, 'worktree', 'remove', '--force', worktree);
  run(cortex, 'unlink', worktree);
  assert.equal(kept(), skills, 'the workspace keeps what the links led to');
  step('the worktree is gone, the workspace whole');
} finally {
  for (const dir of [outside, project]) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
await until('the project leaves the hub', async () => (await call('GET', '/v1/projects')).every((p) => p.id !== name || !p.there));
console.log('Cortex works here.');
