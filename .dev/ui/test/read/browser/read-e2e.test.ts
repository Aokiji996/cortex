// One run of the whole: the real hub (its built page, its coordinator routes, its forwarding of `/v1/papers`), the real
// papers service beside it, a script in Orca's place that records what the hub sends, a stand-in for Zotero's local
// API, and `console.py` as a task's agent and the coordinator run it. On free ports, with stores and a workspace of
// their own: nothing here reaches a service that is somebody's own.
//
// The page's path: the coordinator names its terminal (`hub coordinator`), master starts a task in the Console, the
// hub sends the coordinator its line through Orca, the task's agent takes it and sends a preview (`console.py`), master
// decides in the page, the coordinator gets the decision's line, the agent reads the decision and reports, and the
// page shows the report. The chat path: the coordinator makes a task (`console.py ask`), and it shows on the page.
// Then `cortex service check` is run against the two.
//
// The binaries: `HUB_BIN` and `CORTEX_PAPERS_BIN`, else `.dev/bin/hub` and `.dev/bin/cortex-papers`; skipped where one
// is missing, or no `python3` runs `console.py`.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { closeChrome, DIST, flat, until, withPage, type Hub } from '../../harness.ts';
import { papersBin, ZoteroStandIn } from '../stack.ts';

const here = dirname(fileURLToPath(import.meta.url)), dev = resolve(here, '..', '..', '..', '..');
const hubBin = (() => { const b = process.env.HUB_BIN ? resolve(process.env.HUB_BIN) : join(dev, 'bin', 'hub'); return existsSync(b) ? b : ''; })();
const cortexBin = join(dev, 'bin', 'cortex');
const python = process.env.CORTEX_READ_PYTHON || 'python3';
const consolePy = join(dev, 'harness', 'read', 'skill', 'console', 'scripts', 'console.py');
const hasPython = spawnSync(python, ['-c', 'import json'], { stdio: 'ignore' }).status === 0;
const skip = !hubBin ? 'no hub is built: run .dev/service/build.sh go, or name one with HUB_BIN'
  : !papersBin() ? 'no papers service is built: run .dev/service/build.sh go, or name one with CORTEX_PAPERS_BIN'
  : !hasPython ? `no ${python} to run console.py` : false;
const NOT_OURS = new Set([46500, 46600, 46601, 8945, 23119]);

let dir = '', hubUrl = '', papersUrl = '', calls = '';
let zotero: ZoteroStandIn;
const children: ChildProcess[] = [];
const logs = { hub: '', papers: '' };

const freePort = () => new Promise<number>((done, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); });
});

/** What the script in Orca's place was called with: one list of arguments per call. */
const orcaCalls = (): string[][] => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n----\n').filter((c) => c.trim()).map((c) => c.replace(/^\n/, '').split('\n')) : []);
/** The lines the hub sent to the coordinator's terminal: each call's `--to` and `--body`. */
const sent = (): { to: string; subject: string; body: string }[] => orcaCalls().filter((c) => c.includes('--body')).map((c) => ({ to: c[c.indexOf('--to') + 1]!, subject: c[c.indexOf('--subject') + 1]!, body: c[c.indexOf('--body') + 1]! }));

/** `console.py` as an agent runs it: its answer as JSON; a refusal throws with the service's words. */
function consoleRun(...args: string[]): any {
  const out = spawnSync(python, ['-s', consolePy, ...args], { encoding: 'utf8', env: { ...process.env, CORTEX_PAPERS_URL: papersUrl } });
  if (out.status !== 0) throw new Error(`console.py ${args.join(' ')} ended ${out.status}: ${out.stderr}`);
  return out.stdout.trim() ? JSON.parse(out.stdout) : null;
}

before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), 'cortex-read-e2e-'));
  const ws = join(dir, 'ws'), repo = join(ws, '01-projects', 'library'), home = join(dir, 'home');
  mkdirSync(join(repo, 'openspec', 'papers'), { recursive: true });
  mkdirSync(join(ws, '00-brain', '02-papers', 'anchors'), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(repo, 'openspec', 'project.md'), '# library\n');
  writeFileSync(join(repo, 'openspec', 'papers', 'depth2025.md'), '---\ncitekey: depth2025\nitem_key: DEPTH001\n---\n# Multi-view depth\n\n## Core components\n\n- cost volume\n\n## Contents\n\n### Problem\n\nDepth from a few views.\n\n## Paper state\n\n- ai_score: 7\n- code_url: None\n');
  const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
  for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-q', '--no-verify', '-m', 'start']]) execFileSync('git', a, { cwd: repo, env });
  calls = join(dir, 'orca-calls');
  const orca = join(dir, 'orca');
  writeFileSync(orca, `#!/bin/sh\n{ for a in "$@"; do printf '%s\\n' "$a"; done; echo ----; } >> ${calls}\n`);
  chmodSync(orca, 0o755);
  zotero = await new ZoteroStandIn().start();
  zotero.set([{ key: 'COLL0001', name: '3DV' }], [{ key: 'DEPTH001', title: 'Multi-view depth', citekey: 'depth2025', pdf: 'PDF00001', collections: ['COLL0001'], date: '2025' }]);

  const papersPort = await freePort();
  papersUrl = `http://127.0.0.1:${papersPort}`;
  const hubEnv = Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'HUB_URL' && k !== 'ORCA_TERMINAL_HANDLE'));
  const hub = spawn(hubBin, ['serve', '--addr', '127.0.0.1:0', '--var', join(dir, 'var'), '--workspace', ws, '--settings', join(dir, 'none'), '--ui', DIST, '--papers', papersUrl,
    '--orca', orca, '--latexmk', '', '--notify-after', '1h', '--notify-platform', 'http://127.0.0.1:9'], { cwd: ws, env: hubEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  children.push(hub);
  hub.stderr!.on('data', (b: Buffer) => { logs.hub += b.toString('utf8'); });
  hubUrl = await until(() => {
    if (hub.exitCode !== null) throw new Error(`the hub failed to start: ${logs.hub}`);
    try { return (JSON.parse(readFileSync(join(dir, 'var', 'engine.json'), 'utf8')) as { url: string }).url.replace(/\/+$/, ''); } catch { return ''; }
  }, 'the hub says its address', 20000);
  const papers = spawn(papersBin(), ['serve', '--addr', `127.0.0.1:${papersPort}`, '--var', join(dir, 'papers-var'), '--zotero-api', zotero.url, '--exclude', '',
    '--papers-dir', join(repo, 'openspec', 'papers'), '--upkeep-dir', join(ws, '00-brain', '02-papers'), '--engine', hubUrl, '--every', '1s'], { stdio: ['ignore', 'ignore', 'pipe'] });
  children.push(papers);
  papers.stderr!.on('data', (b: Buffer) => { logs.papers += b.toString('utf8'); });
  await until(() => {
    if (papers.exitCode !== null) throw new Error(`cortex-papers failed to start: ${logs.papers}`);
    return /\bserve\b.*?\baddr=http:/.test(logs.papers);
  }, 'the papers service says its address', 20000);
  for (const u of [hubUrl, papersUrl]) if (NOT_OURS.has(Number(new URL(u).port))) throw new Error(`refusing to test against ${u}`);
});

after(async () => {
  await closeChrome();
  for (const c of children) {
    if (c.exitCode !== null) continue;
    const gone = new Promise<void>((done) => c.once('exit', () => done()));
    c.kill('SIGTERM');
    await gone;
  }
  await zotero?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const jobRow = (page: Page, id: number) => page.locator(`.work-job[data-read-row="${id}"]`);
const status = (page: Page, id: number, text: string) => jobRow(page, id).locator('.work-job-head .work-state').filter({ hasText: new RegExp(`^${text}$`) }).waitFor();

test('a task from the page to its report through the real hub and papers service, and a task from the coordinator\'s session', { skip }, () => withPage({ url: hubUrl } as unknown as Hub, ['#/read/console'] as const, async (o) => {
  const page = o.page;
  // the library of Zotero joined with the project's read, through the hub
  await page.locator('.work-card').nth(6).waitFor();
  await page.locator('[data-coordinator="none"]').waitFor();
  // the coordinator's session names its terminal with the hub's own command; the page hears it
  const named = spawnSync(hubBin, ['coordinator', '--project', 'library', '--terminal', 'term-e2e', '--url', hubUrl], { encoding: 'utf8' });
  assert.equal(named.status, 0, named.stderr);
  await page.locator('[data-coordinator="named"]').getByText('Coordinator: named, at terminal term-e2e', { exact: true }).waitFor();

  // master starts a task; the hub sends the coordinator its line through Orca
  const card = page.locator('.work-card').filter({ has: page.locator('summary b').getByText('Resolve venues', { exact: true }) });
  await card.locator('summary').click();
  const form = card.getByRole('form', { name: 'Start Resolve venues', exact: true });
  await form.getByRole('checkbox', { name: 'Multi-view depth' }).check();
  await form.getByRole('button', { name: 'Start', exact: true }).click();
  const job = await until(() => consoleRun('open', '--project', 'library')?.[0] as { id: number } | undefined, 'the service made the task');
  await status(page, job.id, 'Asked for');
  const first = await until(() => sent()[0], 'Orca was called with the line');
  assert.deepEqual(first, { to: 'term-e2e', subject: 'hub: a line for the coordinator of library', body: `Console job ${job.id} · Resolve venues: DEPTH001 · asked` });
  assert.deepEqual(consoleRun('lines', '--project', 'library').lines, [], 'the line was carried: none waits for the coordinator\'s look');

  // the task's agent, started by the coordinator, takes the job and sends its preview
  const agent = `library/j-${job.id}`;
  const took = consoleRun('take', '--job', String(job.id), '--agent', agent);
  assert.equal(took.state, 'running');
  await status(page, job.id, 'Running');
  consoleRun('line', '--job', String(job.id), '--agent', agent, '--text', '1 of 1 venues looked up');
  await jobRow(page, job.id).locator('[data-line]').getByText('1 of 1 venues looked up', { exact: true }).waitFor();
  const rows = join(dir, 'rows.json');
  writeFileSync(rows, JSON.stringify([{ id: 'DEPTH001', text: 'Set Venue: CVPR 2025 on Multi-view depth', link: 'zotero://select/library/items/DEPTH001' }, { id: 'OTHER001', text: 'Set Venue: ICCV 2025 on another paper' }]));
  assert.equal(consoleRun('preview', '--job', String(job.id), '--agent', agent, '--rows', rows).state, 'waiting');
  await status(page, job.id, 'Waits for you');

  // master unticks a row and approves; the coordinator gets the decision's line; the agent reads exactly the ticked rows
  const row = jobRow(page, job.id);
  await row.getByRole('checkbox', { name: 'Tick Set Venue: ICCV 2025 on another paper', exact: true }).uncheck();
  await row.locator('button[data-preview-approve]').click();
  await status(page, job.id, 'Running');
  await until(() => sent().length === 2, 'Orca was called with the decision\'s line');
  assert.equal(sent()[1]!.body, `Console job ${job.id} · Resolve venues: DEPTH001 · preview approved, 1 row`);
  const selected = join(dir, 'selected.json');
  const looked = consoleRun('look', '--job', String(job.id), '--agent', agent, '--selected-out', selected);
  assert.equal(looked.decision.decision, 'approved');
  assert.deepEqual(JSON.parse(readFileSync(selected, 'utf8')), ['DEPTH001']);
  consoleRun('report', '--job', String(job.id), '--agent', agent, '--text', 'Wrote 1 Venue line to Zotero.', '--link', 'Multi-view depth=zotero://select/library/items/DEPTH001');
  await status(page, job.id, 'Done');
  await row.locator('.work-report').getByText('Wrote 1 Venue line to Zotero.').waitFor();
  assert.equal(await row.locator('.work-report').getByRole('link', { name: 'Multi-view depth' }).getAttribute('href'), 'zotero://select/library/items/DEPTH001');

  // the chat path: the coordinator makes a task master asked for in words; it shows on the page, and no line is sent
  const chat = consoleRun('ask', '--project', 'library', '--kind', 'search', '--input', JSON.stringify({ guidance: 'depth from few views' }));
  assert.equal(chat.state, 'asked');
  await status(page, chat.id, 'Asked for');
  assert.equal(flat(await jobRow(page, chat.id).locator('.work-job-toggle strong').textContent()), 'Search for papers');
  assert.equal(sent().length, 2, 'its maker is the one a line would tell');

  // the Library through the real hub: Zotero's paper joined with the project's read, which opens as the merged file
  await page.evaluate(() => { location.hash = '#/read/library'; });
  const paper = page.locator('tr[data-read-row="DEPTH001"]');
  await paper.waitFor();
  assert.equal(await paper.getAttribute('data-state'), 'read');
  assert.equal(flat(await paper.locator('[data-cell="Core components"]').textContent()), 'cost volume');
  await paper.locator('[data-cell="Note"] a[data-link="read"]').click();
  await page.locator('.review .doc-body').getByText('Depth from a few views.').waitFor();
  // a read asked for from the page reaches the coordinator's terminal as well
  await page.evaluate(() => { location.hash = '#/read/library/DEPTH001'; });
  await page.locator('section[data-paper="DEPTH001"] button[data-read]').getByText('Ask for a new note', { exact: true }).click();
  await until(() => sent().length === 3, 'Orca was called with the page\'s line');
  assert.equal(sent()[2]!.body, 'Read page · read again depth2025 (Zotero key DEPTH001): Multi-view depth');
}));

test('cortex service check says both answer and the hub passes /v1/papers on', { skip: skip || !existsSync(cortexBin) && 'no .dev/bin/cortex: run .dev/service/build.sh go' }, () => {
  const env = { ...process.env, CORTEX_PORT: new URL(hubUrl).port, CORTEX_PAPERS_PORT: new URL(papersUrl).port };
  const out = spawnSync(cortexBin, ['service', 'check', '--root', resolve(dev, '..')], { encoding: 'utf8', env });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /cortex-hub answers: version /);
  assert.match(out.stdout, /cortex-hub-papers answers: index ok, 1 papers, 1 reads; the hub passes \/v1\/papers on to it/);
});
