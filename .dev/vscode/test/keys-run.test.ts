// The real key test's own check: what `pnpm run test:keys` does before it
// may press a key. Without a display of its own the run stops before VS Code starts, says why, and
// builds nothing; the display it picks, the windows it reads from one, and the proxy it counts the
// window's requests with. The run itself (test/host/cold.ts) opens a real VS Code and is by hand.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { chooseDisplay, KEYS_PY, middle, NO_DISPLAY, OFF_MASTERS_DESKTOP, offMastersDesktop, placeOf, SCREEN, servers, windowLines, workspacePython, XEPHYR_TITLE } from './host/display.ts';
import { APPROVE, DelayingProxy, SEND } from './host/proxy.ts';

const root = path.resolve(import.meta.dirname, '..');

describe('the display of the real key test', () => {
  it('is Xvfb when it is installed, off the screen', () => {
    const c = chooseDisplay({ xvfb: '/usr/bin/Xvfb', xephyr: '/usr/bin/Xephyr', display: ':0' });
    expect(c).toMatchObject({ server: 'Xvfb', bin: '/usr/bin/Xvfb', onScreen: false });
    expect('args' in c && c.args).toEqual(['-displayfd', '3', '-screen', '0', `${SCREEN.width}x${SCREEN.height}x24`, '-nolisten', 'tcp', '-noreset']);
  });

  it('is Xephyr otherwise, one window on the screen this shell is on, which takes no key of the screen for itself', () => {
    const c = chooseDisplay({ xephyr: '/usr/bin/Xephyr', display: ':0' });
    expect(c).toMatchObject({ server: 'Xephyr', bin: '/usr/bin/Xephyr', onScreen: true });
    expect('args' in c && c.args).toEqual(['-displayfd', '3', '-screen', `${SCREEN.width}x${SCREEN.height}`, '-no-host-grab', '-nolisten', 'tcp', '-noreset', '-title', XEPHYR_TITLE]);
  });

  it('is none without either, or with Xephyr and no screen to open its window on: the words say why', () => {
    expect(chooseDisplay({})).toEqual({ why: `${NO_DISPLAY} (neither Xvfb nor Xephyr is installed)` });
    expect(chooseDisplay({ display: ':0' })).toEqual({ why: `${NO_DISPLAY} (neither Xvfb nor Xephyr is installed)` });
    expect(chooseDisplay({ xephyr: '/usr/bin/Xephyr' })).toEqual({ why: `${NO_DISPLAY} (Xvfb is not installed, and Xephyr has no screen to open its window on (DISPLAY is not set))` });
    expect(NO_DISPLAY).toBe('no display of its own: install xvfb, or run where Xephyr can open a window');
  });

  it('finds the servers on the PATH, takes another one by name, and leaves one out on `none`', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-display-'));
    try {
      for (const name of ['Xvfb', 'Xephyr', 'other']) fs.writeFileSync(path.join(dir, name), '#!/bin/sh\n', { mode: 0o755 });
      fs.writeFileSync(path.join(dir, 'plain'), 'no program');
      expect(servers({ PATH: dir, DISPLAY: ':7' })).toEqual({ xvfb: path.join(dir, 'Xvfb'), xephyr: path.join(dir, 'Xephyr'), display: ':7' });
      expect(servers({ PATH: dir, XVFB_BIN: 'none', XEPHYR_BIN: path.join(dir, 'other') })).toEqual({ xvfb: undefined, xephyr: path.join(dir, 'other'), display: undefined });
      expect(servers({ PATH: '/nowhere', XVFB_BIN: path.join(dir, 'gone') })).toEqual({ xvfb: undefined, xephyr: undefined, display: undefined });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps the VS Code under test off master's input method and session bus", () => {
    const env = offMastersDesktop({ PATH: '/bin', GTK_IM_MODULE: 'fcitx', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' });
    expect(env).toEqual({ PATH: '/bin', ...OFF_MASTERS_DESKTOP });
    expect(env.XMODIFIERS).toBe('@im=none');
    expect(env.DBUS_SESSION_BUS_ADDRESS).toMatch(/^unix:path=\/dev\/null\//);
  });

  it('reads the windows of a display, and points at the middle of the largest window of VS Code', () => {
    const tree = [
      '',
      'xwininfo: Window id: 0x50d (the root window) (has no name)',
      '',
      '  Root window id: 0x50d (the root window) (has no name)',
      '  Parent window id: 0x0 (none)',
      '     3 children:',
      '     0x200003 "a.ts - w1 - Visual Studio Code": ("code" "Code")  1200x800+100+50  +100+50',
      '     0x200001 "code": ("code" "Code")  10x10+10+10  +10+10',
      '     0x400001 (has no name): ()  1x1+-1+-1  +-1+-1',
    ].join('\n');
    const lines = windowLines(tree);
    expect(lines).toHaveLength(3);
    expect(placeOf(lines[0])).toEqual({ width: 1200, height: 800, x: 100, y: 50 });
    expect(middle(lines)).toEqual({ x: 700, y: 450 });
    // No window of VS Code yet: the middle of the screen.
    expect(middle([lines[2]])).toEqual({ x: SCREEN.width / 2, y: SCREEN.height / 2 });
    expect(windowLines('xwininfo: error: unable to open display')).toEqual([]);
  });

  it("takes the Python that presses the keys from the workspace's uv, the newest, or the one named", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-python-'));
    try {
      for (const name of ['python3.9', 'python3.12', 'python3.11', 'pip3']) fs.writeFileSync(path.join(dir, name), '');
      expect(workspacePython({}, dir)).toBe(path.join(dir, 'python3.12'));
      expect(workspacePython({ HUB_REVIEW_PYTHON: path.join(dir, 'python3.9') }, dir)).toBe(path.join(dir, 'python3.9'));
      expect(workspacePython({ HUB_REVIEW_PYTHON: path.join(dir, 'gone') }, dir)).toBeUndefined();
      expect(workspacePython({}, path.join(dir, 'none'))).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('presses no key where no display opens', (ctx) => {
    const python = workspacePython();
    if (!python) return ctx.skip("the workspace's uv has no Python");
    const env = { ...process.env, DISPLAY: '' };
    delete (env as NodeJS.ProcessEnv).WAYLAND_DISPLAY;
    const asked = spawnSync(python, [KEYS_PY], { env, encoding: 'utf8' });
    expect(asked.status).not.toBe(0);
    const pressed = spawnSync(python, [KEYS_PY, '10', '10', 'a'], { env, encoding: 'utf8' });
    expect(pressed.status).not.toBe(0);
    expect(pressed.stderr).toContain('no display');
  });
});

// (The run needs an X display: on Windows there is none, and its stand-ins here are shell scripts.)
describe.skipIf(process.platform === 'win32')('pnpm run test:keys without a display of its own', () => {
  let dir = '';
  let fakeCode = '';
  let started = '';
  beforeAll(() => {
    // A VS Code that records that it was started: the run must never get that far.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-nodisplay-'));
    started = path.join(dir, 'started');
    fakeCode = path.join(dir, 'code');
    fs.mkdirSync(path.join(dir, 'bin'));
    for (const file of [fakeCode, path.join(dir, 'bin/code')]) fs.writeFileSync(file, `#!/bin/sh\necho "$@" >> '${started}'\n`, { mode: 0o755 });
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  afterEach(() => fs.rmSync(started, { force: true }));

  const vsixes = () => fs.readdirSync(root).filter((f) => f.endsWith('.vsix')).map((f) => `${f} ${fs.statSync(path.join(root, f)).mtimeMs}`);
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', path.join(root, 'test/host/cold.ts')], {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, VSCODE_BIN: fakeCode, HUB_REVIEW_KEYS: '', HUB_REVIEW_SHOTS: '', ...env },
    });

  it('stops before VS Code starts and says why, when neither Xvfb nor Xephyr is there', () => {
    const before = vsixes();
    const r = run({ XVFB_BIN: 'none', XEPHYR_BIN: 'none' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`Not run: ${NO_DISPLAY} (neither Xvfb nor Xephyr is installed).`);
    expect(fs.existsSync(started)).toBe(false);
    expect(r.stdout).not.toMatch(/✔|✗/);
    // (nothing was built either)
    expect(vsixes()).toEqual(before);
  });

  it('stops the same way with Xephyr and no screen to open its window on', () => {
    const r = run({ XVFB_BIN: 'none', XEPHYR_BIN: process.execPath, DISPLAY: '' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`Not run: ${NO_DISPLAY} (Xvfb is not installed, and Xephyr has no screen to open its window on (DISPLAY is not set)).`);
    expect(fs.existsSync(started)).toBe(false);
  });

  it('stops before VS Code starts when the display does not come up', () => {
    // (A package already built is named, so the run builds none, and a Python that is never run.
    // The display server is one that records its start and ends at once: it never comes up.)
    const vsix = path.join(dir, 'built.vsix');
    fs.writeFileSync(vsix, 'not opened: the run ends before it installs anything');
    const python = path.join(dir, 'python3');
    fs.writeFileSync(python, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const server = path.join(dir, 'Xvfb');
    const serverStarted = path.join(dir, 'display-started');
    fs.writeFileSync(server, `#!/bin/sh\necho started > '${serverStarted}'\nexit 1\n`, { mode: 0o755 });
    const r = run({ XVFB_BIN: server, XEPHYR_BIN: 'none', HUB_REVIEW_VSIX: vsix, HUB_REVIEW_PYTHON: python });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`Not run: ${NO_DISPLAY} (Xvfb did not start`);
    expect(fs.existsSync(serverStarted)).toBe(true);
    expect(fs.existsSync(started)).toBe(false);
    expect(r.stdout).not.toMatch(/✔|✗/);
  }, 120_000);

  it('says so when no case has that name, and starts nothing', () => {
    const r = run({ XVFB_BIN: process.execPath, XEPHYR_BIN: 'none', HUB_REVIEW_KEYS: 'no case is named so' });
    // (asked before the display)
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Not run: no case\'s name holds "no case is named so".');
    expect(fs.existsSync(started)).toBe(false);
  });
});

describe('the proxy the real key test counts by', () => {
  let upstream: http.Server;
  let target = '';
  const proxy = new DelayingProxy();
  beforeAll(async () => {
    upstream = http.createServer(async (req, res) => {
      if (req.url === '/v1/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('event: hello\ndata: {}\n\n');
        return; // (left open, as the hub's stream is)
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      res.writeHead(req.url?.startsWith('/v1/missing') ? 404 : 200, { 'Content-Type': 'application/json', 'X-Hub-Hash': 'abc' });
      res.end(JSON.stringify({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString('utf8') }));
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    target = `http://127.0.0.1:${(upstream.address() as net.AddressInfo).port}`;
    await proxy.start(target);
  });
  afterAll(async () => {
    await proxy.stop();
    upstream.closeAllConnections();
    await new Promise<void>((r) => upstream.close(() => r()));
  });
  afterEach(() => {
    proxy.delay = () => undefined;
  });

  it('passes a request on as it is, with its answer, its status and its headers, and keeps what was asked', async () => {
    const got = await fetch(`${proxy.url}/v1/projects/demo/items?kind=code`);
    expect(got.status).toBe(200);
    expect(got.headers.get('X-Hub-Hash')).toBe('abc');
    expect(await got.json()).toEqual({ method: 'GET', url: '/v1/projects/demo/items?kind=code', body: '' });
    const posted = await fetch(`${proxy.url}/v1/projects/demo/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: 'w1:src/a.ts', hash: 'h' }) });
    expect(await posted.json()).toEqual({ method: 'POST', url: '/v1/projects/demo/approve', body: '{"item":"w1:src/a.ts","hash":"h"}' });
    expect((await fetch(`${proxy.url}/v1/missing`)).status).toBe(404);
    expect(proxy.count('POST', APPROVE)).toBe(1);
    expect(proxy.count('POST', SEND)).toBe(0);
    expect(proxy.of('POST', APPROVE)[0]).toEqual({ method: 'POST', path: '/v1/projects/demo/approve', body: '{"item":"w1:src/a.ts","hash":"h"}' });
    expect(proxy.asked.map((a) => `${a.method} ${a.path}`)).toEqual(['GET /v1/projects/demo/items?kind=code', 'POST /v1/projects/demo/approve', 'GET /v1/missing']);
  });

  it('holds a request back for as long as it is told, and no other', async () => {
    proxy.delay = (asked) => (asked.method === 'POST' && SEND.test(asked.path) ? 300 : undefined);
    const began = Date.now();
    await (await fetch(`${proxy.url}/v1/projects/demo/items`)).text();
    const quick = Date.now() - began;
    await (await fetch(`${proxy.url}/v1/projects/demo/send`, { method: 'POST', body: '{}' })).text();
    const slow = Date.now() - began - quick;
    expect(quick).toBeLessThan(250);
    expect(slow).toBeGreaterThanOrEqual(290);
  });

  it("passes the event stream on as it comes: its first event arrives while the stream stays open", async () => {
    const stream = new AbortController();
    const res = await fetch(`${proxy.url}/v1/stream`, { signal: stream.signal });
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    const first = await res.body!.getReader().read();
    expect(Buffer.from(first.value!).toString('utf8')).toBe('event: hello\ndata: {}\n\n');
    stream.abort();
  });

  it('answers 502 in the hub\'s shape when the hub is gone', async () => {
    const lone = new DelayingProxy();
    const dead = http.createServer();
    await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r));
    const gone = `http://127.0.0.1:${(dead.address() as net.AddressInfo).port}`;
    await new Promise<void>((r) => dead.close(() => r()));
    try {
      await lone.start(gone);
      const res = await fetch(`${lone.url}/v1/projects`);
      expect(res.status).toBe(502);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('internal');
    } finally {
      await lone.stop();
    }
  });
});
