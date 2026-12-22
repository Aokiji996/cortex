// The X display the real key test runs on (test/host/cold.ts): one of its own, started by the run
// and empty when it starts, so that no key lands in a window of master's. Xvfb when it is installed
// (off the screen), else Xephyr (one window on master's screen; the keys pressed inside it reach no
// other window). Without either, the run stops before VS Code starts.
//
// Ported from the older Hub Review 0.13.8 (test/host/display.ts): what keeps the VS Code under test off
// master's desktop session, which windows a display holds, and whether a key may be pressed there.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;

/** The script that presses keys. */
export const KEYS_PY = path.join(here, 'keys.py');

/** The size of the display the run starts: VS Code's first window fits in it. */
export const SCREEN = { width: 1440, height: 900 };

/** What the run says when it has no display of its own. */
export const NO_DISPLAY = 'no display of its own: install xvfb, or run where Xephyr can open a window';

/**
 * What keeps the VS Code a test starts, and everything it starts, off master's desktop session: no
 * input method (master's fcitx would take the focus of a key pressed on the test's display and
 * break off what master is typing on the real screen), and no session bus of master's to reach it,
 * or any other desktop service, by.
 */
export const OFF_MASTERS_DESKTOP = {
  GTK_IM_MODULE: 'none',
  QT_IM_MODULE: 'none',
  CLUTTER_IM_MODULE: 'none',
  SDL_IM_MODULE: 'none',
  XMODIFIERS: '@im=none',
  // (a bus no process can be at: nothing is reached through it, and nothing is started for it)
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/dev/null/hub-review-no-bus',
} as const;

/** Sets `env` (this process's by default, so that every process the run starts inherits it) off master's desktop. */
export function offMastersDesktop(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  Object.assign(env, OFF_MASTERS_DESKTOP);
  return env;
}

/** A program on the PATH, by its full path; undefined when there is none. */
export function onPath(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const full = path.join(dir, name);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      if (fs.statSync(full).isFile()) return full;
    } catch {
      // not there
    }
  }
  return undefined;
}

/** A program an environment variable names, else the one on the PATH; `none` leaves it out. */
function named(variable: string, name: string, env: NodeJS.ProcessEnv): string | undefined {
  const said = env[variable]?.trim();
  if (said === 'none') return undefined;
  if (said) return fs.existsSync(said) ? said : undefined;
  return onPath(name, env);
}

/** What the machine has to start a display with: `XVFB_BIN` and `XEPHYR_BIN` name another, or `none`. */
export interface Servers {
  xvfb?: string;
  xephyr?: string;
  /** The display this shell is on (master's screen): Xephyr opens its window there. */
  display?: string;
}

export function servers(env: NodeJS.ProcessEnv = process.env): Servers {
  return { xvfb: named('XVFB_BIN', 'Xvfb', env), xephyr: named('XEPHYR_BIN', 'Xephyr', env), display: env.DISPLAY?.trim() || undefined };
}

export const XEPHYR_TITLE = 'Cortex Review: the real key test (keys pressed here reach no other window)';

export type Choice = { server: 'Xvfb' | 'Xephyr'; bin: string; args: string[]; onScreen: boolean } | { why: string };

/**
 * Which display the run starts: Xvfb when it is installed, else Xephyr when this shell has a
 * screen to open its window on; else none, and why. The server writes its display's number to its
 * file descriptor 3 once it takes connections (`-displayfd`), so no number is guessed.
 */
export function chooseDisplay(has: Servers): Choice {
  const size = `${SCREEN.width}x${SCREEN.height}`;
  if (has.xvfb) return { server: 'Xvfb', bin: has.xvfb, args: ['-displayfd', '3', '-screen', '0', `${size}x24`, '-nolisten', 'tcp', '-noreset'], onScreen: false };
  if (has.xephyr && has.display)
    return { server: 'Xephyr', bin: has.xephyr, args: ['-displayfd', '3', '-screen', size, '-no-host-grab', '-nolisten', 'tcp', '-noreset', '-title', XEPHYR_TITLE], onScreen: true };
  const detail = has.xephyr ? 'Xvfb is not installed, and Xephyr has no screen to open its window on (DISPLAY is not set)' : 'neither Xvfb nor Xephyr is installed';
  return { why: `${NO_DISPLAY} (${detail})` };
}

/** A display of the run's own. */
export interface OwnDisplay {
  /** `:99`. */
  name: string;
  server: 'Xvfb' | 'Xephyr';
  /** Xephyr: the display is one window on master's screen. */
  onScreen: boolean;
  stop(): Promise<void>;
}

const exited = (p: ChildProcess) => new Promise<void>((r) => (p.exitCode !== null || p.signalCode !== null ? r() : p.once('exit', () => r())));

/**
 * Starts the display the choice names and waits until it takes connections. From then on this
 * process, and so every process the run starts, is on that display alone: `DISPLAY` names it, and
 * master's screen can no longer be reached from here (no Wayland socket, no X authority).
 */
export async function startDisplay(choice: Exclude<Choice, { why: string }>, env: NodeJS.ProcessEnv = process.env): Promise<OwnDisplay | { why: string }> {
  // (Xephyr needs master's screen for its one window: it is started with the environment as it is.)
  const proc = spawn(choice.bin, choice.args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe'], env: { ...env } });
  let number = '';
  let errors = '';
  proc.stdio[3]!.on('data', (d: Buffer) => (number += d.toString()));
  proc.stderr!.on('data', (d: Buffer) => (errors = (errors + d.toString()).slice(-2000)));
  proc.once('error', (err) => (errors += String(err)));
  for (let i = 0; i < 300 && !number.includes('\n') && proc.exitCode === null && proc.signalCode === null; i++) await new Promise((r) => setTimeout(r, 50));
  if (!/^\d+\n/.test(number)) {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill();
    await exited(proc);
    return { why: `${NO_DISPLAY} (${choice.server} did not start${errors.trim() ? `: ${errors.trim().split('\n').slice(-3).join(' ')}` : ''})` };
  }
  const name = `:${number.trim()}`;
  env.DISPLAY = name;
  delete env.WAYLAND_DISPLAY;
  delete env.XAUTHORITY;
  return {
    name,
    server: choice.server,
    onScreen: choice.onScreen,
    async stop() {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill();
      await Promise.race([exited(proc), new Promise((r) => setTimeout(r, 5000))]);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    },
  };
}

/**
 * The Python the key presser runs on: the one `HUB_REVIEW_PYTHON` names, else the newest of the
 * workspace's own uv (`<workspace>/.uv/python-bin`, as the rule `.claude/rules/uv.md` says). The
 * script needs the standard library only. Undefined when there is none.
 */
export function workspacePython(env: NodeJS.ProcessEnv = process.env, uvBin = path.resolve(here, '../../../../.uv/python-bin')): string | undefined {
  const said = env.HUB_REVIEW_PYTHON?.trim();
  if (said) return fs.existsSync(said) ? said : undefined;
  let names: string[] = [];
  try {
    names = fs.readdirSync(uvBin).filter((n) => /^python3(\.\d+)?$/.test(n));
  } catch {
    return undefined;
  }
  const minor = (n: string) => Number(n.split('.')[1] ?? 0);
  names.sort((a, b) => minor(b) - minor(a));
  return names.length ? path.join(uvBin, names[0]) : undefined;
}

/** The lines `xwininfo -root -tree` prints for the windows of a display. */
export const windowLines = (tree: string): string[] =>
  tree
    .split('\n')
    .filter((l) => /^\s+0x/.test(l))
    .map((l) => l.trim());

/** The windows on the display now. */
export const xwindows = (): string[] => windowLines(spawnSync('xwininfo', ['-root', '-tree'], { encoding: 'utf8' }).stdout ?? '');

/** A window's place on the screen, from its line: `<width>x<height>+<x>+<y>  +<x on the screen>+<y on the screen>`. */
export function placeOf(line: string): { width: number; height: number; x: number; y: number } | undefined {
  const g = /(\d+)x(\d+)\+-?\d+\+-?\d+\s+\+(-?\d+)\+(-?\d+)/.exec(line);
  return g ? { width: Number(g[1]), height: Number(g[2]), x: Number(g[3]), y: Number(g[4]) } : undefined;
}

/**
 * Where the pointer goes before a key: the middle of the largest window of VS Code on the display
 * (with no window manager the keys go to the window under the pointer), else the middle of the
 * screen.
 */
export function middle(lines: readonly string[]): { x: number; y: number } {
  let best: { width: number; height: number; x: number; y: number } | undefined;
  for (const l of lines) {
    if (!/\("code" "Code"\)|Visual Studio Code/.test(l)) continue;
    const at = placeOf(l);
    if (at && (!best || at.width * at.height > best.width * best.height)) best = at;
  }
  if (!best || best.width < 200 || best.height < 200) return { x: Math.round(SCREEN.width / 2), y: Math.round(SCREEN.height / 2) };
  return { x: Math.round(best.x + best.width / 2), y: Math.round(best.y + best.height / 2) };
}

/**
 * Why no key may be pressed here, if so. A key goes to whatever window is under the pointer: on a
 * display that has other windows it would be pressed in one of them. So keys are pressed only on a
 * display that is empty when the run starts.
 */
export function noKeys(python: string): string | undefined {
  if (spawnSync('xwininfo', ['-root']).status !== 0) return 'the windows of this display cannot be listed (xwininfo)';
  if (spawnSync(python, [KEYS_PY]).status !== 0) return 'no key can be pressed on this display (libX11 and libXtst, through Python)';
  if (xwindows().length) return 'this display has other windows, and a key pressed here could go to one of them';
  return undefined;
}
