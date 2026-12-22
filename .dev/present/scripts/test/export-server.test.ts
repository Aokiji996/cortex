import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writeExportServer } from '../src/export';

// An export folder's own server, run as master runs it: `node serve.mjs` in the folder.
let dir: string;
let child: ChildProcess | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'present-export-server-'));
});
afterEach(() => {
  child?.kill();
  child = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** Writes a file under a folder, making its folders. */
function put(root: string, rel: string, content: string | Buffer = ''): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

async function freePort(): Promise<number> {
  const s = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const { port } = s.address() as { port: number };
  await new Promise((r) => s.close(r));
  return port;
}

/** Runs `node serve.mjs` in the folder (with `--port` when given) and waits for the address it prints. */
function open(port?: number): Promise<string> {
  const args = port === undefined ? [] : ['--port', String(port)];
  // No type stripping, as on a computer whose Node cannot run TypeScript.
  child = spawn(process.execPath, ['--no-experimental-strip-types', 'serve.mjs', ...args], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let out = '';
    child!.stdout!.on('data', (chunk) => {
      out += chunk;
      const m = /http:\/\/127\.0\.0\.1:\d+\//.exec(out);
      if (m) resolve(m[0]);
    });
    child!.stderr!.on('data', (chunk) => (out += chunk));
    child!.on('exit', (code) => reject(new Error(`serve.mjs exited ${code}: ${out}`)));
    setTimeout(() => reject(new Error(`no address within 10 s: ${out}`)), 10_000);
  });
}

test('node serve.mjs in an export folder serves the site and its files, and seeks video', async () => {
  writeExportServer(dir);
  put(dir, 'index.html', 'home');
  put(dir, '26-12-21/index.html', 'page');
  const video = Buffer.from(Array.from({ length: 50_000 }, (_, i) => i % 251));
  put(dir, 'talks/demo/media/run.mp4', video);
  const port = await freePort();

  const url = await open(port);

  expect(url).toBe(`http://127.0.0.1:${port}/`);
  expect(await (await fetch(url)).text()).toBe('home');
  expect(await (await fetch(new URL('26-12-21/', url))).text()).toBe('page');
  const part = await fetch(new URL('talks/demo/media/run.mp4', url), { headers: { Range: 'bytes=40000-40999' } });
  expect(part.status).toBe(206);
  expect(Buffer.from(await part.arrayBuffer()).equals(video.subarray(40000, 41000))).toBe(true);
});

test('without --port the export opens on port 4321', async () => {
  writeExportServer(dir);
  put(dir, 'index.html', 'home');

  const url = await open();

  expect(url).toBe('http://127.0.0.1:4321/');
  expect(await (await fetch(url)).text()).toBe('home');
});

test('asked for any free port (--port 0), the export server prints the port it took', async () => {
  writeExportServer(dir);
  put(dir, 'index.html', 'home');

  const url = await open(0);

  expect(url).not.toBe('http://127.0.0.1:0/');
  expect(await (await fetch(url)).text()).toBe('home');
});

test('the export server sends no Markdown file, in any case or encoding, and not the export\'s mark', async () => {
  writeExportServer(dir);
  put(dir, 'talks/demo/26-12-21.md', 'private');
  put(dir, 'talks/demo/NOTES.MD', 'private');
  put(dir, 'talks/demo/notes.markdown', 'private');
  put(dir, 'talks/demo/notes.mdx', 'private');
  put(dir, '.cortex-progress-export', 'private');
  put(dir, 'talks/demo/plot.png', 'png');
  const url = await open(await freePort());

  for (const path of ['talks/demo/26-12-21.md', 'TALKS/demo/26-12-21.md', 'talks/demo/NOTES.MD', 'talks/demo/notes.md', 'talks/demo/26-12-21.m%64', '%74alks/demo/26-12-21%2Emd', 'talks/demo/notes.markdown', 'talks/demo/NOTES.MDX', '.cortex-progress-export']) {
    const res = await fetch(new URL(path, url));
    expect(res.status, path).toBe(404);
    expect(await res.text(), path).not.toContain('private');
  }
  expect(await (await fetch(new URL('talks/demo/plot.png', url))).text()).toBe('png');
});
