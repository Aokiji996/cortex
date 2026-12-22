// The real key test:   pnpm run test:keys
//
// The package as master has it, built by `pnpm run package`, is installed into an empty profile of
// the VS Code on this machine (/usr/share/code/code, or VSCODE_BIN), with workspace trust on, and
// its keys are pressed for real on an X display of the run's own. It talks to the fake hub
// (test/fake-hub.ts, started by this run on a free port) through a loopback proxy that counts its
// requests and can hold one back, and every decision is counted by that hub: what its list holds,
// how often it woke the worktree's holder, and what that holder has not read.
//
// The display. A key goes to the window under the pointer, so keys are pressed only on a display
// that is empty when the run starts. The run starts one (test/host/display.ts): Xvfb when it is
// installed, else Xephyr, which shows the display as one window on master's screen. Without either
// the run stops before VS Code starts and says why. The VS Code under test has no input method, no
// session bus and a home folder of its own, so nothing of master's desktop, profile or VS Code is
// reached. Under Xephyr a window opens on master's screen: the run is by hand, on master's word.
//
// What looks from inside the window is a second, test-only extension installed beside the package
// (test/host/probe): which file is in front, what the view lists, what master was told. It takes no
// decision: every approval, reject and Send of a run comes from a key.
//
//   HUB_REVIEW_KEYS=<part of a case's name>   that case alone
//   HUB_REVIEW_VSIX=<package>                 a package already built, in place of `pnpm run package`
//   HUB_REVIEW_SHOTS=<folder>                 a picture of the display there when a case fails (scrot, else xwd)
//   XVFB_BIN, XEPHYR_BIN                         another Xvfb or Xephyr, or `none`
//   HUB_REVIEW_PYTHON                         the Python that presses the keys (the workspace's uv has one)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { HubClient } from '../../src/hub/client.ts';
import type { Item } from '../../src/hub/types.ts';
import { KEYS_WHEN } from '../../src/review/keys.ts';
import { FakeHub } from '../fake-hub.ts';
import { makeRepo, type TestRepo } from '../repo.ts';
import { chooseDisplay, KEYS_PY, middle, NO_DISPLAY, noKeys, offMastersDesktop, onPath, servers, startDisplay, workspacePython, xwindows } from './display.ts';
import { LETTER_CASES } from './letters.ts';
import { APPROVE, COMMENTS, DelayingProxy, SEND } from './proxy.ts';

const root = path.resolve(import.meta.dirname, '../..');
const exe = process.env.VSCODE_BIN?.trim() || '/usr/share/code/code';
const cli = path.join(path.dirname(exe), 'bin/code');
const ID = 'cortex.hub-review';
const PROBE_ID = 'cortex-test.hub-review-probe';
const LINK = `vscode://${ID}/review?project=demo&worktree=w1`;
const NOT_FOUND = `The extension '${ID}' cannot be installed because it was not found`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const exited = (p: ChildProcess) => new Promise<void>((r) => (p.exitCode !== null || p.signalCode !== null ? r() : p.once('exit', () => r())));

/** Waits for a state, looking again every tenth of a second; answers whether it came. */
async function comes(ok: () => boolean | Promise<boolean>, seconds = 30): Promise<boolean> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    if (await ok()) return true;
    if (Date.now() >= end) return false;
    await sleep(100);
  }
}

/** How long master takes to see which file came to the front, at the least: a decision key follows the one before no sooner. */
const SEEN = 600;
/** How long a glance at the file in front takes, at the least: a key that only moves follows no sooner. */
const LOOK = 300;
/** The keys that type a text: a letter is its own key, a blank is the space bar. */
const typing = (text: string): string[] => [...text].map((c) => (c === ' ' ? 'space' : c));

/** What the probe says of the window it runs in (test/host/probe/extension.js). */
export interface Seen {
  error?: string;
  /** The review is active in the window. */
  ready: boolean;
  tab?: string;
  /** The tab in front is a diff. */
  diff: boolean;
  tabs: Array<{ group: number; label: string; active: boolean; kind: string }>;
  groups: number;
  focused: boolean;
  trusted: boolean;
  folders: string[];
  editor?: string;
  /** What the comment boxes hold. */
  drafts: string[];
  /** Where the keyboard was at the probe's key. */
  focus?: { where: string; at: number };
  told: string[];
  said: string[];
  connection?: string;
  place?: string;
  /** The file of the review in front. */
  front?: string;
  title?: string;
  description?: string;
  badge?: number;
  visible?: boolean;
  /** The view's files, each with the words behind its name. */
  rows?: Array<[string, string]>;
  waiting?: string[];
  /** The order of review. */
  order?: string[];
  unsent?: { comments: number; rejects: number; files: number; approvals: number };
  /** The status bar's line of keys. */
  keys?: string;
  clipboard?: string;
}

/** What the probe says of how a long line is drawn. */
export interface Wrapped {
  error?: string;
  tab?: string;
  diff: boolean;
  setting: { default?: string; user?: string; holds?: string };
  file?: string;
  longest?: number;
  rowEnd?: number;
}

export interface Ask {
  run?: Array<[string, ...unknown[]]>;
  select?: [number, number];
  box?: boolean;
  reveal?: string;
  terminal?: string;
  closeTerminals?: boolean;
  wait?: number;
  wrap?: boolean;
  /** Writes that into the clipboard. */
  copy?: string;
  /** Answers what the clipboard holds. */
  clipboard?: boolean;
}

/** One case's world: an empty profile with the package installed, a repository with the worktree w1, which the agent cc holds, a hub and the proxy before it. */
export interface Setup {
  repo: TestRepo;
  /** The worktree w1's folder: what the window has open. */
  wt: string;
  profile: string;
  hub: FakeHub;
  /** The hub itself, not through the proxy: what it holds is what counts. */
  direct: HubClient;
  /** What the window asked of the hub, and how long a request is held back. */
  proxy: DelayingProxy;
  /** The worktree's items as the hub holds them, by file. */
  items(): Promise<Map<string, Item>>;
  /** The files the hub holds as approved, sorted. */
  approved(): Promise<string[]>;
  /** How often the hub that the folder's own settings name was asked. */
  strayed(): number;
  /** Starts VS Code on this profile; it is ended with the case. */
  start(args: string[]): ChildProcess;
  /** Do VS Code's logs of this profile hold that text? */
  logged(text: string): boolean;
  /** How many windows VS Code has started in this profile. */
  windows(): number;
  /** Master's own settings, changed while VS Code runs. */
  set(settings: Record<string, unknown>): void;
  /** Asks the probe inside the window; nothing when it does not answer in time. */
  ask(said: Ask, seconds?: number): Promise<Seen | undefined>;
  askWrap(wait?: number): Promise<Wrapped | undefined>;
  /** What the window shows now; throws when the probe does not answer. */
  see(): Promise<Seen>;
  /** Waits until the window shows that; answers what it shows, and whether that came. */
  shows(ok: (seen: Seen) => boolean, seconds?: number): Promise<{ came: boolean; seen: Seen }>;
  /** Waits, as long as a start of VS Code may take, until the window lists `files` files of w1's review. */
  listed(files: number): Promise<{ came: boolean; seen?: Seen }>;
  /** A window on the worktree's folder with the review listed: `files` files. Answers what is wrong, if anything. */
  open(files: number): Promise<string | undefined>;
  /** Brings a file of the review to the front with the keyboard in its page, as a click on its row does. Answers what is wrong, if anything. */
  bring(rel: string): Promise<string | undefined>;
  /** Presses keys on the display, as master does (test/host/keys.py). */
  press(...keys: string[]): Promise<void>;
  /** Where the keyboard is now, asked by a key of the probe's own. */
  where(): Promise<string>;
  /** What the place the keyboard is in holds: all of it selected and copied, as master would. */
  copied(): Promise<string | undefined>;
  /** How many things master sent that the worktree's holder has not read, as the hub answers it. */
  unread(): Promise<number>;
}

export interface Case {
  name: string;
  /** Files of the worktree beside src/a.ts (changed) and src/d.ts (new), written before the hub lists them. */
  files?: Record<string, string>;
  /** Master's own settings, beside the run's. */
  settings?: Record<string, unknown>;
  /** Answers what went wrong, if anything did. */
  run(s: Setup): Promise<string | undefined>;
}

interface Run {
  vsix: string;
  probe: string;
  python: string;
  /** Where a picture of the display is written when a case fails (HUB_REVIEW_SHOTS); none: no picture. */
  shots?: string;
}

/** A picture of the run's display as it is now, for a case that failed: what the window showed. Answers the file, if one was written. */
function shot(run: Run, name: string): string | undefined {
  if (!run.shots) return undefined;
  fs.mkdirSync(run.shots, { recursive: true });
  const file = path.join(run.shots, `${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}`);
  if (onPath('scrot') && spawnSync('scrot', ['-o', `${file}.png`]).status === 0) return `${file}.png`;
  if (onPath('xwd') && spawnSync('xwd', ['-root', '-silent', '-out', `${file}.xwd`]).status === 0) return `${file}.xwd`;
  return undefined;
}

/**
 * What the run started and made, and has not ended or removed yet: every VS Code, the scratch
 * folders, and how its display is stopped. All of it ends with the run, also when the run is broken
 * off (Ctrl+C).
 */
const windows = new Set<ChildProcess>();
const scratch = new Set<string>();
let stopDisplay: (() => Promise<void>) | undefined;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => {
    for (const p of windows) {
      try {
        if (p.pid) process.kill(-p.pid, 'SIGKILL');
      } catch {
        // gone already
      }
    }
    void stopDisplay?.();
    setTimeout(() => {
      for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true });
      process.exit(130);
    }, 500);
  });
}

const walk = (d: string): string[] => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);

/** The environment of the VS Code under test: this process's (off master's desktop, on the run's display), without what a VS Code this was started from left in it, and with a home of its own. */
function windowEnv(profile: string, more: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (/^(VSCODE_|ELECTRON_|CHROME_)/.test(name)) delete env[name];
  const home = path.join(profile, 'home');
  const runtime = path.join(profile, 'run');
  for (const d of [home, path.join(home, '.config'), path.join(home, '.cache'), path.join(home, '.local/share')]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(runtime, { recursive: true, mode: 0o700 });
  return { ...env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_RUNTIME_DIR: runtime, ...more };
}

async function inProfile(run: Run, c: Case): Promise<string | undefined> {
  const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-keys-')));
  const probed = path.join(profile, 'probe');
  const user = path.join(profile, 'data/User');
  const userSettings = path.join(user, 'settings.json');
  const dirs = ['--user-data-dir', path.join(profile, 'data'), '--extensions-dir', path.join(profile, 'ext')];
  const repo = makeRepo();
  const wt = repo.w1;
  scratch.add(profile).add(repo.top);
  let strayed = 0;
  const decoy = http.createServer((_req, res) => (strayed++, res.writeHead(404).end()));
  await new Promise<void>((r) => decoy.listen(0, '127.0.0.1', r));
  const proxy = new DelayingProxy();
  const running: ChildProcess[] = [];
  const hub = new FakeHub();
  let asks = 0;
  let pointed = false;
  const quit = async (p: ChildProcess) => {
    if (p.exitCode === null && p.signalCode === null) p.kill('SIGTERM');
    await Promise.race([exited(p), sleep(15_000)]);
    // (whatever of its process group is left: a window's helpers never outlive the case)
    try {
      if (p.pid) process.kill(-p.pid, 'SIGKILL');
    } catch {
      // all gone
    }
  };
  try {
    const files = { ...c.files };
    for (const [file, content] of Object.entries(files)) repo.write(file, content.replaceAll('<decoy>', `http://127.0.0.1:${(decoy.address() as net.AddressInfo).port}`), wt);
    hub.addProject('demo', repo.dir);
    hub.take('demo', 'w1', 'cc', 'the test');
    // (The hub finds a worktree's changed files by itself, and none of a folder whose name starts
    // with a dot; the fake one is told each.)
    for (const file of new Set(['src/a.ts', 'src/d.ts', ...Object.keys(files).filter((name) => !name.startsWith('.'))])) hub.change('demo', `w1:${file}`);
    const direct = new HubClient(await hub.start());
    const url = await proxy.start(hub.url);
    const env = windowEnv(profile, { HUB_URL: url, HUB_REVIEW_PROBE: probed });
    fs.mkdirSync(user, { recursive: true });
    fs.mkdirSync(probed);
    fs.writeFileSync(
      userSettings,
      JSON.stringify({
        'hubReview.url': url,
        'hubReview.varDir': path.join(profile, 'var'),
        'security.workspace.trust.startupPrompt': 'never', // the window opens in Restricted Mode, as when master closes VS Code's question
        'extensions.confirmedUriHandlerExtensionIds': [ID], // VS Code's own "Allow this extension to open this URI?", answered once
        'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false,
        'extensions.ignoreRecommendations': true,
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        'workbench.startupEditor': 'none',
        'workbench.enableExperiments': false,
        'workbench.tips.enabled': false,
        // (nothing of VS Code's own beside the review: no chat, no git)
        'chat.commandCenter.enabled': false,
        'chat.disableAIFeatures': true,
        'workbench.secondarySideBar.defaultVisibility': 'hidden',
        'git.enabled': false,
        ...c.settings,
      }),
    );
    // The probe's key says where the keyboard is: of the rules that hold, the last one answers.
    const places: Array<[string, string?]> = [
      ['elsewhere'],
      ['a text', 'editorTextFocus'],
      ['a page of the review', "editorTextFocus && resourceScheme == 'hub-review'"],
      ['the keys of the review', KEYS_WHEN],
      ['Find', 'findInputFocussed'],
      ['the review view', "focusedView == 'hubReview.files'"],
      ['the command list', 'inQuickOpen'],
      ['a comment box', 'commentEditorFocused'],
    ];
    fs.writeFileSync(path.join(user, 'keybindings.json'), JSON.stringify(places.map(([args, when]) => ({ key: 'ctrl+shift+f9', command: 'hubReviewProbe.reportFocus', args, ...(when ? { when } : {}) }))));
    for (const [what, file] of [['package', run.vsix], ['probe', run.probe]] as const) {
      const install = spawnSync(cli, [...dirs, '--install-extension', file], { encoding: 'utf8', env });
      if (!/successfully installed/.test(install.stdout)) return `the ${what} was not installed: ${install.stdout}${install.stderr}`;
    }
    const installed = fs.readdirSync(path.join(profile, 'ext'));
    if (!installed.some((d) => d.startsWith(`${ID}-`)) || !installed.some((d) => d.startsWith(`${PROBE_ID}-`))) return `the profile does not hold the package and the probe: ${installed.join(', ')}`;

    const press = async (...keys: string[]): Promise<void> => {
      const at = middle(xwindows());
      const p = spawn(run.python, [KEYS_PY, String(at.x), String(at.y), ...(pointed ? ['--no-motion'] : []), ...keys], { stdio: ['ignore', 'ignore', 'pipe'] });
      pointed = true;
      let errors = '';
      p.stderr!.on('data', (d: Buffer) => (errors += d.toString()));
      await exited(p);
      if (p.exitCode !== 0) throw new Error(`the keys ${keys.join(' ')} were not pressed: ${errors.trim() || `the key presser ended with ${p.exitCode ?? p.signalCode}`}`);
    };
    const ask = async <T>(said: Ask, seconds = 30): Promise<T | undefined> => {
      const name = path.join(probed, String(++asks));
      fs.writeFileSync(`${name}.tmp`, JSON.stringify(said));
      fs.renameSync(`${name}.tmp`, `${name}.ask`);
      if (!(await comes(() => fs.existsSync(`${name}.json`), seconds))) {
        fs.rmSync(`${name}.ask`, { force: true });
        return undefined;
      }
      const answer = JSON.parse(fs.readFileSync(`${name}.json`, 'utf8')) as T;
      fs.rmSync(`${name}.json`, { force: true });
      return answer;
    };
    const s: Setup = {
      repo,
      wt,
      profile,
      hub,
      direct,
      proxy,
      strayed: () => strayed,
      async items() {
        return new Map((await direct.items('demo', 'w1')).map((i) => [i.item.slice(3), i]));
      },
      async approved() {
        return [...(await s.items())].filter(([, i]) => i.state === 'approved').map(([rel]) => rel).sort();
      },
      start(args) {
        const p = spawn(exe, [...dirs, '--skip-welcome', '--skip-release-notes', '--disable-gpu', '--password-store=basic', ...args], { stdio: 'ignore', env, detached: true });
        running.push(p);
        windows.add(p);
        void exited(p).then(() => windows.delete(p));
        return p;
      },
      logged: (text) => walk(path.join(profile, 'data/logs')).some((f) => fs.readFileSync(f, 'utf8').includes(text)),
      windows: () => new Set(walk(path.join(profile, 'data/logs')).filter((f) => path.basename(f) === 'renderer.log').map((f) => path.dirname(f))).size,
      set: (settings) => fs.writeFileSync(userSettings, JSON.stringify({ ...JSON.parse(fs.readFileSync(userSettings, 'utf8')), ...settings })),
      ask: (said, seconds) => ask<Seen>(said, seconds),
      askWrap: (wait) => ask<Wrapped>({ wrap: true, wait }),
      async see() {
        const seen = await ask<Seen>({});
        if (!seen) throw new Error('the window does not answer: the probe was asked and said nothing in 30 s');
        return seen;
      },
      async shows(ok, seconds = 30) {
        let seen = await s.see();
        const came = await comes(async () => ok(seen) || ok((seen = await s.see())), seconds);
        return { came, seen };
      },
      async listed(n) {
        let seen: Seen | undefined;
        const came = await comes(async () => !!(seen = (await ask<Seen>({}, 5)) ?? seen) && seen.ready && seen.connection === 'connected' && seen.place === 'demo w1' && (seen.rows?.length ?? 0) >= n, 120);
        return { came, seen };
      },
      async open(n) {
        s.start([wt]);
        const { came, seen } = await s.listed(n);
        if (s.logged(NOT_FOUND)) return 'VS Code answered that the extension was not found: it does not run in that window';
        if (!came) return `the window did not list the ${n} files of the review: ${seen ? JSON.stringify({ ready: seen.ready, connection: seen.connection, place: seen.place, rows: seen.rows, folders: seen.folders }) : 'the probe did not answer'}`;
        return undefined;
      },
      async bring(rel) {
        if (!(await ask<Seen>({ run: [['hubReview.openItem', rel]], wait: 300 }))) return 'the probe did not answer';
        const { came, seen } = await s.shows((x) => x.front === rel && !!x.editor?.startsWith('hub-review:'), 30);
        if (!came) return `${rel} did not come to the front: ${JSON.stringify({ front: seen.front, tab: seen.tab, editor: seen.editor, told: seen.told })}`;
        await sleep(400);
        const where = await s.where();
        return where === 'the keys of the review' ? undefined : `${rel} is in front, and the keyboard is not in its page: it is in ${where}`;
      },
      press,
      async where() {
        const before = (await s.see()).focus?.at ?? 0;
        await press('ctrl+shift+F9');
        const { came, seen } = await s.shows((x) => (x.focus?.at ?? 0) > before, 5);
        return came ? seen.focus!.where : 'no place of the window (the key did not reach it)';
      },
      async copied() {
        await ask<Seen>({ copy: '(nothing was copied)' });
        await press('ctrl+a', 'ctrl+c');
        await sleep(300);
        return (await ask<Seen>({ clipboard: true }))?.clipboard;
      },
      async unread() {
        return (await direct.worktrees('demo')).find((w) => w.name === 'w1')?.unread ?? 0;
      },
    };
    const wrong = await Promise.race([c.run(s), sleep(300_000).then(() => 'the case did not end within five minutes')]).catch((err) => `the case broke off: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    const picture = wrong ? shot(run, c.name) : undefined;
    return wrong && picture ? `${wrong} (the display then: ${picture})` : wrong;
  } catch (err) {
    return `the case broke off: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`;
  } finally {
    for (const p of running) await quit(p);
    await proxy.stop();
    await hub.stop().catch(() => {});
    decoy.close();
    repo.remove();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    for (const dir of [profile, repo.top]) scratch.delete(dir);
  }
}

// ---- the cases ------------------------------------------------------------------------------

const sixteen = (): Record<string, string> => Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`many/f${String(i + 1).padStart(2, '0')}.ts`, `export const v${i + 1} = ${i + 1};\n`]));
const f = (n: number) => `many/f${String(n).padStart(2, '0')}.ts`;

/**
 * A review with sixteen more files, the first of them in front with the keyboard in its page. (All
 * of one language: once one of them has been in front for a few seconds VS Code has that language's
 * tools up, and the next file comes to the front in a blink, as in a round that is under way.)
 */
async function sixteenToReview(s: Setup): Promise<string | undefined> {
  const wrong = (await s.open(18)) ?? (await s.bring(f(1)));
  if (wrong) return wrong;
  await sleep(3000);
  return undefined;
}

/** What the hub and the proxy hold of master's decisions, in words. */
async function decided(s: Setup): Promise<string> {
  return `${s.proxy.count('POST', APPROVE)} approve requests, ${s.proxy.count('POST', SEND)} Sends; the hub holds as approved: ${(await s.approved()).join(', ') || 'nothing'}`;
}

const LONG_LINE = `export const stops = [${Array.from({ length: 70 }, (_, i) => `'stop ${i + 100}'`).join(', ')}];`;

const CASES: Case[] = [
  {
    name: 'a cold start by the link, the folder not trusted: the review view lists the worktree\'s files',
    // (The folder carries settings of its own that name another hub: that hub must never hear from the review.)
    files: { '.vscode/settings.json': JSON.stringify({ 'hubReview.url': '<decoy>', 'hubReview.varDir': '/nowhere' }) },
    async run(s) {
      s.start(['--open-url', LINK]);
      const { came, seen } = await s.listed(2);
      if (s.logged(NOT_FOUND)) return 'VS Code answered that the extension was not found: it does not run in that window';
      if (!came || !seen) return `the link did not open the review of w1: ${seen ? JSON.stringify({ ready: seen.ready, place: seen.place, connection: seen.connection, rows: seen.rows, folders: seen.folders, told: seen.told }) : 'the window does not answer'}`;
      if (seen.trusted) return 'the folder counts as trusted: this case is of one that is not';
      if (seen.folders.join() !== s.wt) return `the window is not on the worktree's folder: ${seen.folders.join(', ')}`;
      if (s.windows() < 1) return 'VS Code recorded no window';
      const listed = (seen.rows ?? []).map(([rel]) => rel).sort();
      if (listed.join() !== 'src/a.ts,src/d.ts') return `the view lists ${listed.join(', ')}`;
      if (seen.title !== 'w1: code review' || seen.badge !== 2) return `the view is titled "${seen.title}" with the badge ${seen.badge}`;
      if (!(await s.shows((x) => x.visible === true, 20)).came) return 'the view is not shown';
      if (!s.proxy.asked.some((a) => a.method === 'GET' && /^\/v1\/projects\/demo\/items/.test(a.path))) return 'the window never asked the hub for the list';
      if (s.strayed()) return "the hub that the folder's own settings name was asked";
      return undefined;
    },
  },
  {
    name: 'the keys, pressed for real: j the next file, k the previous, h the diff and the file now, a approves (held), r rejects (not sent), and the same with Alt',
    files: { 'src/b.ts': 'export const b = 2;\n', 'src/c.ts': 'export const c = 3;\n', 'src/e.ts': 'export const e = 5;\n', 'src/f.ts': 'export const f = 6;\n' },
    async run(s) {
      const wrong = (await s.open(6)) ?? (await s.bring('src/a.ts'));
      if (wrong) return wrong;
      const first = await s.see();
      const order = first.order ?? [];
      const at = order.indexOf('src/a.ts');
      if (order.length !== 6 || at < 0) return `the order of review is ${order.join(', ')}`;
      const file = (k: number) => order[(at + k) % order.length];
      if (!first.diff) return 'src/a.ts, changed since the start of its branch, did not open as a diff';
      if (!/a approve · r reject · j next · k previous · h file now · s send/.test(first.keys ?? '')) return `the status bar does not name the keys: ${first.keys}`;
      const step = async (key: string, ok: (x: Seen) => boolean, what: string): Promise<string | undefined> => {
        // (A key follows the file it is pressed on by as long as master takes to see it, at the least.)
        await sleep(LOOK);
        await s.press(key);
        const { came, seen } = await s.shows(ok, 20);
        return came ? undefined : `${key}: ${what} (in front: ${seen.front}, ${seen.diff ? 'a diff' : 'no diff'}; said: ${seen.said.slice(-2).join(' | ')})`;
      };
      // h and Alt+H: the file now, and the diff again
      for (const key of ['h', 'alt+h']) {
        const now = await step(key, (x) => x.front === 'src/a.ts' && !x.diff, 'the file as it is now did not come in place of the diff');
        if (now) return now;
        const diff = await step(key, (x) => x.front === 'src/a.ts' && x.diff, 'the diff did not come back');
        if (diff) return diff;
      }
      // j, k and the same with Alt
      for (const [key, to] of [['j', 1], ['k', 0], ['alt+j', 1], ['alt+k', 0]] as const) {
        const moved = await step(key, (x) => x.front === file(to), `${file(to)} did not come to the front`);
        if (moved) return moved;
      }
      if (s.proxy.count('POST', APPROVE) || s.proxy.count('POST', SEND)) return `h, j and k decided: ${await decided(s)}`;
      // a: approved at the hub and held; the next file comes
      const a = await step('a', (x) => x.front === file(1), 'after the approval the next file did not come to the front');
      if (a) return a;
      if (!(await comes(async () => (await s.items()).get(file(0))?.state === 'approved', 20))) return `a did not approve ${file(0)}: ${await decided(s)}`;
      if ((await s.items()).get(file(0))?.held !== true) return `the hub does not hold the approval of ${file(0)} until the Send`;
      // r: rejected, not sent: the hub still has it in review
      await sleep(SEEN);
      const r = await step('r', (x) => x.front === file(2) && x.unsent?.rejects === 1, 'the reject was not kept, or the next file did not come to the front');
      if (r) return r;
      if ((await s.items()).get(file(1))?.state !== 'needs_review') return `r reached the hub before the Send: ${file(1)} is ${(await s.items()).get(file(1))?.state}`;
      await sleep(SEEN);
      const altA = await step('alt+a', (x) => x.front === file(3), 'after the approval by Alt+A the next file did not come to the front');
      if (altA) return altA;
      if (!(await comes(async () => (await s.items()).get(file(2))?.state === 'approved', 20))) return `Alt+A did not approve ${file(2)}: ${await decided(s)}`;
      await sleep(SEEN);
      const altR = await step('alt+r', (x) => x.front === file(4) && x.unsent?.rejects === 2, 'the reject by Alt+R was not kept, or the next file did not come to the front');
      if (altR) return altR;
      // k from the fifth file: round to the last one that waits
      const k = await step('k', (x) => x.front === file(5), 'k did not go round to the last file that waits');
      if (k) return k;
      const approved = await s.approved();
      if (approved.join() !== [file(0), file(2)].sort().join() || s.proxy.count('POST', APPROVE) !== 2) return `two approvals were pressed: ${await decided(s)}`;
      if (s.proxy.count('POST', SEND) || s.proxy.count('POST', COMMENTS)) return `something was sent without s: ${await decided(s)}`;
      return undefined;
    },
  },
  ...LETTER_CASES,
  {
    name: 'a held down for two seconds over sixteen waiting files: one approval by the hub\'s count, and a press of its own after it approves the next',
    files: sixteen(),
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      // the key goes down and stays down; the display repeats it, as a keyboard does
      await s.press('a~2');
      await sleep(2500);
      if ((await s.approved()).join() !== f(1) || s.proxy.count('POST', APPROVE) !== 1) return `one approval was held: ${await decided(s)}`;
      if ((await s.see()).front !== f(2)) return `the next file is not in front: ${(await s.see()).front}`;
      await s.press('a');
      if (!(await comes(async () => (await s.approved()).join() === [f(1), f(2)].join(), 10))) return `a press of its own did not approve the file in front: ${await decided(s)}`;
      await sleep(1000);
      return s.proxy.count('POST', APPROVE) === 2 ? undefined : `two approvals were pressed: ${await decided(s)}`;
    },
  },
  {
    name: 'a pressed twice, 60 ms apart: one approval (so close, the second press cannot be told from a held key)',
    files: sixteen(),
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      await s.press('a*2@60');
      await sleep(2500);
      if ((await s.approved()).join() !== f(1) || s.proxy.count('POST', APPROVE) !== 1) return `one approval was expected: ${await decided(s)}`;
      const seen = await s.see();
      return seen.front === f(2) ? undefined : `the next file is not in front: ${seen.front}`;
    },
  },
  {
    name: 'a pressed twice, 200 ms apart, the review moving on: two approvals',
    files: sixteen(),
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      await s.press('a*2@200');
      await sleep(3000);
      const seen = await s.see();
      if ((await s.approved()).join() !== [f(1), f(2)].join()) return `two files were to be approved: ${await decided(s)} (said: ${seen.said.slice(-3).join(' | ')})`;
      if (s.proxy.count('POST', APPROVE) !== 2) return `two approvals were pressed: ${await decided(s)}`;
      return seen.front === f(3) ? undefined : `the third file is not in front: ${seen.front}`;
    },
  },
  {
    name: 'a pressed three times, 400 ms apart, the review staying on the file: three approvals, none taken for a held key',
    files: sixteen(),
    // (The review stays on the file, so each decision is over as soon as the hub has answered: how
    // long the next file takes to come to the front on this display is no part of what is counted.)
    settings: { 'hubReview.nextAfterDecision': false },
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      await s.press('a*3@400');
      await sleep(2500);
      const asked = s.proxy.of('POST', APPROVE).map((a) => (JSON.parse(a.body) as { item?: string }).item);
      const seen = await s.see();
      if (asked.join() !== ['w1:' + f(1), 'w1:' + f(1), 'w1:' + f(1)].join()) return `the hub was asked for ${asked.length} approvals, not three of ${f(1)}: ${asked.join(', ') || 'none'} (said: ${seen.said.slice(-3).join(' | ')})`;
      if (seen.said.some((w) => /too quickly/.test(w))) return `a press was taken for a held key: ${seen.said.join(' | ')}`;
      if ((await s.approved()).join() !== f(1)) return `only ${f(1)} was to be approved: ${await decided(s)}`;
      return seen.front === f(1) ? undefined : `the review did not stay on the file: ${seen.front}`;
    },
  },
  {
    name: 'a held down for seven seconds while the hub takes two and a half to answer, the review staying on the file: one approval',
    files: sixteen(),
    settings: { 'hubReview.nextAfterDecision': false },
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      s.proxy.delay = (asked) => (asked.method === 'POST' && APPROVE.test(asked.path) ? 2500 : undefined);
      await s.press('a~7');
      await sleep(4000);
      s.proxy.delay = () => undefined;
      if (s.proxy.count('POST', APPROVE) !== 1 || (await s.approved()).join() !== f(1)) return `one approval was held: ${await decided(s)}`;
      if ((await s.see()).front !== f(1)) return `the review did not stay on the file: ${(await s.see()).front}`;
      // a press of its own is a decision of its own, at once
      await s.press('a');
      await sleep(3000);
      return s.proxy.count('POST', APPROVE) === 2 ? undefined : `after one more press: ${await decided(s)}`;
    },
  },
  {
    name: 'the hub answers a decision after 0.7 s; a, then the command list 250 ms later and words typed into it: one approval, the next file came at the key, and the words are in the command list',
    files: sixteen(),
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      const words = 'parse a rare jar';
      s.proxy.delay = (asked) => (asked.method === 'POST' && APPROVE.test(asked.path) ? 700 : undefined);
      await s.press('a', 'ms:250', 'ctrl+shift+p', 'ms:500', ...typing(words));
      await sleep(3000);
      s.proxy.delay = () => undefined;
      if (s.proxy.count('POST', APPROVE) !== 1 || (await s.approved()).join() !== f(1)) return `the only decision is the key's: ${await decided(s)}`;
      const seen = await s.see();
      if (seen.front !== f(2)) return `the next file did not come at the key: ${seen.front}`;
      const held = await s.copied();
      if (held !== `>${words}`) return `the words are not in the command list: it holds ${JSON.stringify(held)}`;
      await s.press('Escape');
      await sleep(500);
      if (s.proxy.count('POST', APPROVE) !== 1 || s.proxy.count('POST', SEND)) return `the words decided: ${await decided(s)}`;
      return (await s.see()).front === f(2) ? undefined : 'the next file is no longer in front';
    },
  },
  {
    name: 'a comment on lines, r on another file, then s with files still waiting: one Send by the hub\'s count, which wakes the worktree\'s holder once, and the window stays open while code is back with the agent',
    files: sixteen(),
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      // a: the first file approved, held
      await s.press('a');
      if (!(await s.shows((x) => x.front === f(2), 20)).came) return 'after the approval the next file did not come to the front';
      // a comment on the first line of the second, typed and added with Ctrl+Enter
      if (!(await s.ask({ select: [1, 1], box: true, wait: 400 }))) return 'the probe did not answer';
      if ((await s.where()) !== 'a comment box') return 'the keyboard is not in the comment box';
      await s.press(...typing('why'), 'ctrl+Return');
      const kept = await s.shows((x) => x.unsent?.comments === 1, 20);
      if (!kept.came) return `the comment was not kept as not sent: ${JSON.stringify(kept.seen.unsent)} (boxes: ${JSON.stringify(kept.seen.drafts)})`;
      if (s.proxy.count('POST', SEND) || s.proxy.count('POST', COMMENTS)) return 'the comment reached the hub before the Send';
      // back in the page: j to the third file, r rejects it
      await s.ask({ run: [['workbench.action.focusActiveEditorGroup']], wait: 400 });
      const back = await s.where();
      if (back !== 'the keys of the review') return `after the comment the keyboard is not back in the page: it is in ${back}`;
      await s.press('j');
      if (!(await s.shows((x) => x.front === f(3), 20)).came) return 'j did not bring the third file to the front';
      await sleep(SEEN);
      await s.press('r');
      const rejected = await s.shows((x) => x.unsent?.rejects === 1 && x.front === f(4), 20);
      if (!rejected.came) return `r did not keep the reject and bring the next file: ${JSON.stringify(rejected.seen.unsent)}, in front ${rejected.seen.front}`;
      if (s.hub.wakes || (await s.unread())) return "the worktree's holder was given something before the Send";
      // s, alone
      await sleep(1200);
      await s.press('s');
      if (!(await comes(() => s.proxy.count('POST', SEND) > 0, 15))) return `s sent nothing (said: ${(await s.see()).said.slice(-3).join(' | ')})`;
      await sleep(2000);
      const sends = s.proxy.of('POST', SEND);
      if (sends.length !== 1 || s.proxy.count('POST', COMMENTS)) return `one Send was pressed: the hub was asked ${sends.length} times, and ${s.proxy.count('POST', COMMENTS)} times for comments`;
      const sent = JSON.parse(sends[0].body) as { worktree?: string; rounds?: Array<{ item: string; comments: Array<{ text: string; anchor?: { lines: number[] } }> }> };
      const rounds = new Map((sent.rounds ?? []).map((r) => [r.item, r.comments]));
      const comment = rounds.get('w1:' + f(2));
      const reject = rounds.get('w1:' + f(3));
      if (sent.worktree !== 'w1' || rounds.size !== 2 || comment?.length !== 1 || comment[0].text !== 'why' || comment[0].anchor?.lines.join() !== '1,1' || reject?.length !== 1 || reject[0].text !== '') return `the Send did not carry the comment on line 1 of ${f(2)} and the reject of ${f(3)}: ${sends[0].body}`;
      // the hub's count: the holder is woken once, for the two comments and the approval
      if (s.hub.wakes !== 1 || (await s.unread()) !== 3) return `the worktree's holder was woken ${s.hub.wakes} times for ${await s.unread()} things not read, not once for 2 comments and 1 approval`;
      const got = await s.items();
      if (got.get(f(1))?.state !== 'approved' || got.get(f(2))?.comments?.[0]?.text !== 'why' || got.get(f(3))?.comments?.[0]?.text !== 'rejected') return `the hub does not hold the approval, the comment and the reject: ${JSON.stringify([f(1), f(2), f(3)].map((rel) => got.get(rel)))}`;
      if (got.get(f(1))?.held !== false) return 'the hub still holds the approval after the Send';
      // the window stays open and says why
      const seen = await s.see();
      if (!seen.told.includes('Sent to the code review of w1: 2 comments on 2 files (1 reject) and 1 approval. Its holder, cc, is told once.')) return `master was not told what went: ${seen.told.join(' | ')}`;
      if (!seen.told.includes('The window stays open: there is still code waiting for your review.')) return `the window does not say why it stays open: ${seen.told.join(' | ')}`;
      return undefined;
    },
  },
  {
    name: 's on the last waiting file, in a window the link opened: one Send, and the window closes',
    async run(s) {
      const code = s.start(['--open-url', LINK]);
      if (!(await s.listed(2)).came) return 'the link did not open the review of w1';
      const wrong = await s.bring('src/a.ts');
      if (wrong) return wrong;
      await s.press('a');
      if (!(await s.shows((x) => x.front === 'src/d.ts', 20)).came) return 'after the approval the next file did not come to the front';
      await sleep(SEEN);
      await s.press('a');
      if (!(await comes(async () => (await s.approved()).join() === 'src/a.ts,src/d.ts', 20))) return `the two files were not approved: ${await decided(s)}`;
      const last = await s.see();
      if (last.waiting?.length) return `files still wait: ${last.waiting.join(', ')}`;
      await sleep(1200);
      await s.press('s');
      if (!(await comes(() => s.proxy.count('POST', SEND) > 0, 15))) return `s sent nothing (said: ${(await s.see()).said.slice(-3).join(' | ')})`;
      // the window closes: it was the only one, so VS Code ends
      const closed = await Promise.race([exited(code).then(() => true), sleep(30_000).then(() => false)]);
      if (!closed) return `the window did not close: ${(await s.see().catch(() => undefined))?.told.join(' | ') ?? 'it does not answer either'}`;
      if (s.proxy.count('POST', SEND) !== 1) return `one Send was pressed: ${await decided(s)}`;
      if (s.hub.wakes !== 1 || (await s.unread()) !== 2) return `the worktree's holder was woken ${s.hub.wakes} times for ${await s.unread()} things not read, not once for 2 approvals`;
      return undefined;
    },
  },
  {
    name: 's held down for a second: one Send',
    files: sixteen(),
    async run(s) {
      const wrong = await sixteenToReview(s);
      if (wrong) return wrong;
      await s.press('a');
      if (!(await comes(async () => (await s.approved()).join() === f(1), 20))) return `a did not approve the file in front: ${await decided(s)}`;
      if (!(await s.shows((x) => x.front === f(2), 20)).came) return 'after the approval the next file did not come to the front';
      await sleep(1200);
      await s.press('s~1');
      await sleep(3000);
      const seen = await s.see();
      if (s.proxy.count('POST', SEND) !== 1) return `the hub was asked for ${s.proxy.count('POST', SEND)} Sends, not one (said: ${seen.said.slice(-3).join(' | ')})`;
      if (s.hub.wakes !== 1 || (await s.unread()) !== 1) return `the worktree's holder was woken ${s.hub.wakes} times for ${await s.unread()} things not read, not once for 1 approval`;
      return seen.told.includes('The window stays open: 17 files still wait for your review.') ? undefined : `the window does not say how many wait: ${seen.told.join(' | ')}`;
    },
  },
  {
    name: 'a Markdown file opened: its preview beside it, the keyboard in its page, and a approves it',
    files: { 'docs/guide.md': '# Guide\n\nHow the worktree is laid out.\n' },
    async run(s) {
      const wrong = (await s.open(3)) ?? (await s.bring('docs/guide.md'));
      if (wrong) return wrong;
      const beside = await s.shows((x) => x.groups === 2 && x.tabs.some((t) => /markdown\.preview/.test(t.kind) && t.group !== x.tabs.find((page) => page.kind === 'text' && page.label === 'guide.md')?.group), 30);
      if (!beside.came) return `no preview stands beside the Markdown file: ${JSON.stringify(beside.seen.tabs)}`;
      const where = await s.where();
      if (where !== 'the keys of the review') return `the preview took the keyboard: it is in ${where}`;
      await s.press('a');
      if (!(await comes(async () => (await s.items()).get('docs/guide.md')?.state === 'approved', 20))) return `a did not approve the Markdown file: ${await decided(s)}`;
      return s.proxy.count('POST', APPROVE) === 1 ? undefined : `one approval was pressed: ${await decided(s)}`;
    },
  },
  {
    name: "a long line in the review's diff is wrapped, by the default the package gives, and not once master's own setting says off",
    // (a line of about 900 characters, in a language VS Code does not wrap by itself, in the file that changed since the start of the branch)
    files: { 'src/a.ts': `// stops\n${LONG_LINE}\n` },
    async run(s) {
      const wrong = (await s.open(2)) ?? (await s.bring('src/a.ts'));
      if (wrong) return wrong;
      // nothing about wrapping is set in this profile: what holds is the default the package gives
      const on = await s.askWrap(1500);
      if (!on) return 'the probe did not answer';
      const seen = JSON.stringify(on);
      if (on.error || !on.diff || on.file !== 'a.ts' || on.longest !== LONG_LINE.length) return `the review's diff of the long file is not in front: ${seen}`;
      if (on.setting.default !== 'on' || on.setting.user !== undefined || on.setting.holds !== 'on') return `the package does not give "on" as the default for wrapping in the diff view: ${seen}`;
      if (!(on.rowEnd! > 0 && on.rowEnd! < LONG_LINE.length)) return `the long line is not wrapped in the review's diff: ${seen}`;
      // master's own setting wins: off, and the same diff no longer wraps
      s.set({ 'diffEditor.wordWrap': 'off' });
      let off: Wrapped | undefined;
      for (let i = 0; i < 20 && (off = await s.askWrap(500)) && off.setting.holds !== 'off'; i++);
      if (!off || off.setting.holds !== 'off' || off.setting.user !== 'off' || off.setting.default !== 'on') return `master's own setting "off" does not hold over the package's default: ${JSON.stringify(off)}`;
      return off.rowEnd === LONG_LINE.length ? undefined : `with master's setting off the long line is still wrapped: ${JSON.stringify(off)}`;
    },
  },
];

// ---- the run --------------------------------------------------------------------------------

/** The package `pnpm run package` builds, or the one HUB_REVIEW_VSIX names. */
function thePackage(): string {
  const named = process.env.HUB_REVIEW_VSIX?.trim();
  if (named) {
    if (!fs.existsSync(named)) throw new Error(`HUB_REVIEW_VSIX names no file: ${named}`);
    return path.resolve(named);
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
  const vsix = path.join(root, `hub-review-${version}.vsix`);
  const before = fs.existsSync(vsix) ? fs.statSync(vsix).mtimeMs : 0;
  const packed = spawnSync('pnpm', ['run', 'package'], { cwd: root, encoding: 'utf8' });
  if (packed.status !== 0 || !fs.existsSync(vsix) || fs.statSync(vsix).mtimeMs <= before) throw new Error(`the package was not built (pnpm run package):\n${packed.stdout}${packed.stderr}`);
  return vsix;
}

/** The test-only probe, as a package of its own. */
function theProbe(out: string): string {
  const probe = path.join(out, 'probe.vsix');
  const packed = spawnSync(path.join(root, 'node_modules/.bin/vsce'), ['package', '--no-dependencies', '--allow-missing-repository', '--skip-license', '-o', probe], { cwd: path.join(root, 'test/host/probe'), encoding: 'utf8' });
  if (!fs.existsSync(probe)) throw new Error(`the probe was not built: ${packed.stdout}${packed.stderr}`);
  return probe;
}

async function main(): Promise<number> {
  console.log('\n  Cortex Review: the real key test (the package in an empty profile, its keys pressed for real)');
  /** Nothing was started: why. */
  const stop = (why: string): number => {
    console.error(`\n  Not run: ${why}.\n`);
    return 2;
  };
  // Before anything is started: without a display of its own the run ends here, and no key is pressed anywhere.
  const choice = chooseDisplay(servers());
  if ('why' in choice) return stop(choice.why);
  const only = process.env.HUB_REVIEW_KEYS?.trim();
  const cases = CASES.filter((c) => !only || c.name.includes(only));
  if (!cases.length) return stop(`no case's name holds "${only}"`);
  const python = workspacePython();
  if (!python) return stop("no Python to press the keys with: the workspace's uv has none (uv python install 3.12), and HUB_REVIEW_PYTHON names none");
  if (!fs.existsSync(exe) || !fs.existsSync(cli)) return stop(`no VS Code at ${exe} (with bin/code beside it): VSCODE_BIN names another`);

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-vsix-'));
  scratch.add(out);
  // VS Code, its command line and the key presser inherit this: none of them reaches master's input method or session bus.
  offMastersDesktop();
  let display: Awaited<ReturnType<typeof startDisplay>> | undefined;
  try {
    const vsix = thePackage();
    const probe = theProbe(out);
    display = await startDisplay(choice);
    if ('why' in display) return stop(display.why);
    stopDisplay = display.stop;
    const why = noKeys(python);
    if (why) return stop(`${NO_DISPLAY} (${display.server} gave ${display.name}, and ${why})`);
    console.log(`  The display: ${display.name}, ${display.server}${display.onScreen ? ', one window on this screen: keys pressed in it reach no other window; leave the pointer and the keyboard out of it while the run goes' : ', off the screen'}`);
    console.log(`  The package: ${vsix}\n`);
    let passed = 0;
    let failed = 0;
    for (const c of cases) {
      const began = Date.now();
      const wrong = await inProfile({ vsix, probe, python, shots: process.env.HUB_REVIEW_SHOTS?.trim() || undefined }, c);
      console.log(wrong ? `    ✗ ${c.name}: ${wrong}` : `    ✔ ${c.name} (${Math.round((Date.now() - began) / 1000)} s)`);
      if (wrong) failed++;
      else passed++;
      const left = xwindows();
      if (left.length) console.log(`      (windows left on the display after the case: ${left.length})`);
    }
    console.log(`\n  ${passed} passing${failed ? `, ${failed} failing` : ''}\n`);
    return failed ? 1 : 0;
  } finally {
    if (display && !('why' in display)) await display.stop();
    fs.rmSync(out, { recursive: true, force: true });
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
