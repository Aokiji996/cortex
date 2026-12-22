// The static server an export carries: files whole or in parts, nothing outside its folders, no
// Markdown file, no folder listing.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MARKDOWN_FILE, contentType, createStaticServer, parseRange, resolveRequest } from '../src/serve';
import { isMarkdownFile } from '@present/components/cache';
import { writeExportServer } from '../src/export';

let root: string;
let server: Server | undefined;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'present-serve-'));
});
afterEach(async () => {
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
  rmSync(root, { recursive: true, force: true });
});

/** Writes a file under the root, making its folders. */
function put(rel: string, content: string | Buffer = ''): string {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** A 10,000-byte file whose byte i is i mod 251, so any slice is recognisable. */
function bytes(n = 10_000): Buffer {
  return Buffer.from(Array.from({ length: n }, (_, i) => i % 251));
}

/** A raw GET that leaves the path as written (fetch would normalise `..` away). */
function rawGet(url: string, path: string): Promise<{ status: number; body: string }> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    request({ hostname, port, path, method: 'GET' }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    })
      .on('error', reject)
      .end();
  });
}

/** Serves the root's `site` folder at `/` and its `files` folder at `/files/`, as an export's folders are served. */
async function serve(): Promise<string> {
  server = createStaticServer([
    { prefix: '/', dir: join(root, 'site') },
    { prefix: '/files/', dir: join(root, 'files') },
  ]);
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

describe('the static server', () => {
  test('it serves each folder in place under its address', async () => {
    put('site/index.html', 'home');
    put('site/26-12-21/index.html', 'page');
    put('files/demo/media/plot.png', 'png');
    const url = await serve();

    expect(await (await fetch(url)).text()).toBe('home');
    expect(await (await fetch(new URL('26-12-21/', url))).text()).toBe('page');
    expect(await (await fetch(new URL('files/demo/media/plot.png', url))).text()).toBe('png');
  });

  test('a request for part of a file gets that part (206)', async () => {
    const data = bytes();
    put('files/demo/media/run.mp4', data);
    const url = await serve();

    const res = await fetch(new URL('files/demo/media/run.mp4', url), { headers: { Range: 'bytes=1000-1999' } });
    const body = Buffer.from(await res.arrayBuffer());

    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 1000-1999/10000');
    expect(body.equals(data.subarray(1000, 2000))).toBe(true);
  });

  test('a whole file says it can be sent in parts', async () => {
    put('files/demo/media/run.mp4', bytes());
    const url = await serve();

    const res = await fetch(new URL('files/demo/media/run.mp4', url));

    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-length')).toBe('10000');
  });

  test('a range past the end of the file is refused (416)', async () => {
    put('files/demo/media/run.mp4', bytes());
    const url = await serve();

    const res = await fetch(new URL('files/demo/media/run.mp4', url), { headers: { Range: 'bytes=20000-' } });

    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */10000');
  });

  test.each(['/files/../secret.txt', '/files/%2e%2e/secret.txt', '/files/..%2fsecret.txt', '/files/..%5csecret.txt', '/../secret.txt', '/%2e%2e/%2e%2e/secret.txt'])(
    'the path %s outside the served folders is not found',
    async (path) => {
      put('secret.txt', 'outside');
      put('site/index.html', 'home');
      const url = await serve();

      const res = await rawGet(url, path);
      expect(res.status).toBe(404);
      expect(res.body).not.toContain('outside');
    },
  );

  test.each(['/files/demo/26-12-21.md', '/files/demo/NOTES.MD', '/files/demo/notes.m%64', '/files/demo/./26-12-21.md', '/files/other/../demo/26-12-21.md', '/files/demo/notes.markdown', '/files/demo/notes.mdx'])(
    'the Markdown file %s is never sent',
    async (path) => {
      for (const name of ['26-12-21.md', 'NOTES.MD', 'notes.md', 'notes.markdown', 'notes.mdx']) put(`files/demo/${name}`, 'private');
      const url = await serve();

      const res = await rawGet(url, path);
      expect(res.status).toBe(404);
      expect(res.body).not.toContain('private');
    },
  );

  test('a file or a folder whose name starts with a dot is never sent', async () => {
    put('site/.cortex-progress-export', 'mark');
    put('site/.hidden/x.txt', 'hidden');
    put('site/x.txt', 'shown');
    const url = await serve();

    expect((await fetch(new URL('.cortex-progress-export', url))).status).toBe(404);
    expect((await fetch(new URL('.hidden/x.txt', url))).status).toBe(404);
    expect(await (await fetch(new URL('x.txt', url))).text()).toBe('shown');
  });

  test('a folder asked for without its trailing slash is redirected to it', async () => {
    put('site/26-12-21/index.html', 'page');
    const url = await serve();

    const res = await fetch(new URL('26-12-21?x=1', url), { redirect: 'manual' });

    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/26-12-21/?x=1');
  });

  test('a folder is its index page, and a folder without one is not listed', async () => {
    put('files/demo/media/plot.png', 'png');
    const url = await serve();

    const res = await fetch(new URL('files/demo/media/', url));

    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('plot.png');
  });

  test('anything but GET and HEAD is refused', async () => {
    put('site/index.html', 'home');
    const url = await serve();

    expect((await fetch(url, { method: 'POST', body: 'x' })).status).toBe(405);
    const head = await fetch(url, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('4');
  });

  test.each([
    ['a.mp4', 'video/mp4'],
    ['a.webm', 'video/webm'],
    ['a.html', 'text/html; charset=utf-8'],
    ['a.js', 'text/javascript; charset=utf-8'],
    ['a.json', 'application/json; charset=utf-8'],
    ['a.svg', 'image/svg+xml'],
    ['a.wasm', 'application/wasm'],
    ['a.ply', 'application/octet-stream'],
    ['a.unknown', 'application/octet-stream'],
  ])('%s is sent as %s', (file, type) => {
    expect(contentType(file)).toBe(type);
  });
});

describe('reading a request', () => {
  const mounts = [
    { prefix: '/', dir: '/srv/site' },
    { prefix: '/talks/', dir: '/srv/talks' },
  ];

  test('the longest prefix wins', () => {
    expect(resolveRequest(mounts, '/talks/a/b.png')).toBe('/srv/talks/a/b.png');
    expect(resolveRequest(mounts, '/cache/a/diagrams/')).toBe('/srv/site/cache/a/diagrams/index.html');
  });

  test('a Markdown file names no file', () => {
    expect(resolveRequest(mounts, '/talks/a/talk.md')).toBeUndefined();
    expect(resolveRequest(mounts, '/talks/a/talk%2Emd')).toBeUndefined();
  });

  test('a Markdown file under another ending names no file', () => {
    for (const path of ['/talks/a/notes.markdown', '/talks/a/notes.MDX', '/talks/a/notes.mdx', '/talks/a/notes.Markdown']) {
      expect(resolveRequest(mounts, path), path).toBeUndefined();
    }
  });

  test('the server\'s Markdown rule is the library\'s', () => {
    const samples = ['a/talk.md', 'a/NOTES.MARKDOWN', 'a/p.mdx', 'a/talk.md.', 'a/talk.md ', 'a/plot.png', 'a/md', 'a/x.mdown', 'a/a.md.png'];
    const edges = ['a/talk.md/', 'a/talk/', 'a/talk.md\0', 'a/talk.md\0.png', 'a/../talk.md', 'a/talk.md/..', '..', 'a/.md', 'a/talk.MD..'];
    for (const path of [...samples, ...edges]) {
      expect(MARKDOWN_FILE.test(path), path).toBe(isMarkdownFile(path));
    }
  });

  test('a name starting with a dot names no file', () => {
    expect(resolveRequest(mounts, '/.cortex-progress-export')).toBeUndefined();
    expect(resolveRequest(mounts, '/talks/a/.git/config')).toBeUndefined();
    expect(resolveRequest(mounts, '/talks/a/x.y.png')).toBe('/srv/talks/a/x.y.png');
  });

  test('an escape names no file', () => {
    expect(resolveRequest(mounts, '/talks/../site/x')).toBeUndefined();
    expect(resolveRequest(mounts, '/%2e%2e/etc/passwd')).toBeUndefined();
    expect(resolveRequest(mounts, '/a%00b')).toBeUndefined();
  });

  test.each([
    ['bytes=0-99', { start: 0, end: 99 }],
    ['bytes=9990-', { start: 9990, end: 9999 }],
    ['bytes=-10', { start: 9990, end: 9999 }],
    ['bytes=9000-20000', { start: 9000, end: 9999 }],
    ['bytes=10000-', 'unsatisfiable'],
    ['bytes=50-10', 'unsatisfiable'],
    ['bytes=0-1,5-6', undefined],
    ['items=0-1', undefined],
    [undefined, undefined],
  ])('the range %s of a 10,000-byte file', (header, expected) => {
    expect(parseRange(header, 10_000)).toEqual(expected);
  });
});

describe('the export\'s opening command', () => {
  test('the export’s serve.mjs is plain JavaScript using only Node’s own modules', () => {
    const file = writeExportServer(root);
    expect(file).toBe(join(root, 'serve.mjs'));
    const source = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const imports = [...source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm), ...source.matchAll(/import\(\s*['"]([^'"]+)['"]/g)].map(
      (m) => m[1],
    );

    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((m) => !m.startsWith('node:'))).toEqual([]);
    expect(source).not.toMatch(/\binterface\s+\w+\s*\{|:\s*(string|number|boolean)\b\s*[,)=;]/);
  });
});
