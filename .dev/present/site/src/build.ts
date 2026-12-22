/**
 * Builds the site: a folder of Markdown pages, each file one page.
 *
 * Node-only; the export calls it. Every page is read where it is: nothing is copied or converted.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DEFAULT_TITLE, envFromOptions, optionsFromEnv, placeOf, type SiteOptions } from './config';

/** The site's folder, where Docusaurus runs. */
const SITE_DIR = path.resolve(import.meta.dirname, '..');
/** Docusaurus's command-line entry, run with this Node. */
const DOCUSAURUS_BIN = path.join(
  path.dirname(createRequire(import.meta.url).resolve('@docusaurus/core/package.json')),
  'bin',
  'docusaurus.mjs',
);

/** Options for one build of the site. */
export interface SiteBuildOptions {
  /**
   * The folder of pages, `<root>/talks/<name>` (the component library's address of a page's
   * files, config.ts); a site with no page when absent.
   */
  pages?: string;
  /** The site's title; `Pages` by default. */
  title?: string;
  /** Where the built site goes. */
  outDir: string;
  /** The address the site is served under; `/` by default. */
  baseUrl?: string;
  /** The address the pages' files (`talks/`, `cache/`) are served under; the site's by default. */
  assetBase?: string;
}

/** The line Docusaurus prints once every page is written: `[SUCCESS] Generated static files in …`. */
const DOCUSAURUS_DONE = 'Generated static files in';

/**
 * Builds the site.
 *
 * Builds into different output folders may run at once.
 *
 * @returns The folder holding the built site. It holds none of the pages' files: whoever serves
 *   it serves `talks/` and `cache/` beside it.
 * @throws Error naming the folder of pages when it does not exist or is not `<root>/talks/<name>`,
 *   or naming outDir when another build is still writing it (its command or its docs program
 *   still running); nothing is written then. When Docusaurus fails, an Error saying its problem
 *   in plain words (no program trace; the signal, when one ended the docs program), naming
 *   `<outDir>.log`, which holds Docusaurus's whole output; outDir is then left as it was. A build
 *   Docusaurus stops before it finishes (interrupted: ended by SIGINT, SIGTERM or SIGHUP, or
 *   exiting 0 on one without its last line) is such a failure too, said to be interrupted. An
 *   interrupt the calling process receives while Docusaurus runs (SIGINT, SIGTERM, SIGHUP) is
 *   passed on to it as SIGTERM, so a command stopped on its own stops its docs program too.
 */
export async function buildSite(options: SiteBuildOptions): Promise<string> {
  const site = resolveSite(options);
  const outDir = path.resolve(options.outDir);
  const lock = `${outDir}.lock`;
  takeLock(lock, outDir);
  const run = runEnv(site);
  // Docusaurus empties its output folder, writes its page renderer there and loads it as
  // CommonJS; under a folder whose package.json says "type": "module" Node refuses it, and
  // every page's HTML becomes Docusaurus's error box. So it builds into a folder inside one whose
  // own package.json keeps it CommonJS, beside outDir (the same disk), and the site is moved to
  // outDir once built; a failed build leaves outDir as it was.
  const staging = `${outDir}.building`;
  const building = path.join(staging, 'site');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  writeFileSync(path.join(staging, 'package.json'), '{ "type": "commonjs" }\n');
  try {
    // A child process, so Docusaurus's own exit handling cannot end the caller's process.
    const child = spawn(process.execPath, [DOCUSAURUS_BIN, 'build', '--out-dir', building], {
      cwd: SITE_DIR,
      env: run.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // The lock and the run's folder are held while either process lives: a command killed
    // outright leaves its docs program writing, and no other build may clear what it writes.
    if (child.pid !== undefined) {
      writeWhole(lock, `${process.pid}\n${child.pid}`);
      run.held(child.pid);
    }
    // A stop sent to the caller alone (a supervisor's, a timeout's, a closed terminal's) is
    // passed on, so the docs program never runs on without it: as SIGTERM, which the docs
    // program always answers by ending (a package it loads may catch SIGHUP and carry on).
    const pass = () => child.kill('SIGTERM');
    for (const signal of PASSED_ON) process.on(signal, pass);
    const output = collectOutput(child);
    const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    }).finally(() => PASSED_ON.forEach((signal) => process.off(signal, pass)));
    const log = `${outDir}.log`;
    // Interrupted (a Ctrl-C): before Docusaurus handles SIGINT itself the signal ends it; after,
    // it ends itself with exit code 0, whatever it had written, and only the line it prints last
    // says the site is whole.
    const interrupted = (signal !== null && PASSED_ON.includes(signal)) || (code === 0 && !output.text().includes(DOCUSAURUS_DONE));
    if (!interrupted && code !== 0) {
      throw failure(`The site's build into ${outDir} failed`, output.text().replaceAll(building, outDir), log, signal);
    }
    if (interrupted) {
      mkdirSync(path.dirname(log), { recursive: true });
      writeFileSync(log, output.text().replaceAll(building, outDir));
      throw new Error(`The site's build into ${outDir} was stopped before it finished (interrupted); the site built before is left as it was.\nFull output: ${log}`);
    }
    replaceSite(building, outDir, path.join(staging, 'before'));
    rmSync(log, { force: true });
    return outDir;
  } finally {
    rmSync(staging, { recursive: true, force: true });
    run.remove();
    rmSync(lock, { force: true });
  }
}

/** The stops a docs build passes on to its docs program, and takes as an interrupt. */
const PASSED_ON: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Moves a built site into place: the site there before is moved aside (to `aside`, which the
 * caller removes), then the built one in. When the built one cannot be moved in, the site
 * before is put back, so outDir is never left empty. Exported for its test.
 *
 * @throws The move's error, once the site before is back in place.
 */
export function replaceSite(built: string, outDir: string, aside: string): void {
  const before = existsSync(outDir);
  if (before) renameSync(outDir, aside);
  try {
    renameSync(built, outDir);
  } catch (error) {
    if (before) renameSync(aside, outDir);
    throw error;
  }
}

/**
 * Resolves a build's options to the site's, with their defaults.
 *
 * @throws Error naming the folder of pages when it is no folder or not `<root>/talks/<name>`, or
 *   when an address is refused (optionsFromEnv).
 */
function resolveSite(options: SiteBuildOptions): SiteOptions {
  if (options.pages !== undefined) {
    const pages = path.resolve(options.pages);
    if (!existsSync(pages) || !statSync(pages).isDirectory()) throw new Error(`There is no folder of pages ${pages}.`);
    placeOf(pages);
  }
  const baseUrl = options.baseUrl ?? '/';
  const given: SiteOptions = {
    ...(options.pages === undefined ? {} : { pages: path.resolve(options.pages) }),
    title: options.title ?? DEFAULT_TITLE,
    baseUrl,
    assetBase: options.assetBase ?? baseUrl,
  };
  // The trip through the environment is the one the Docusaurus process makes: it normalises
  // and checks the addresses the same way here, before anything runs.
  return optionsFromEnv(envFromOptions(given));
}

/**
 * Takes a lock file holding this process's id (buildSite adds its docs program's), created whole
 * and exclusively: written beside it under a name of its own, then linked to the lock's name.
 *
 * A lock whose processes are all gone is taken over: set aside under a name of this build's own,
 * which only one of two builds taking it over at once can do; one that finds it has set aside a
 * lock a live build took over meanwhile puts it back and gives way.
 *
 * @throws Error naming outDir when a process the lock names is alive; a lock whose processes
 *   are all gone is taken over.
 */
function takeLock(lock: string, outDir: string): void {
  mkdirSync(path.dirname(lock), { recursive: true });
  const refused = (holder: number) => new Error(`Another build of the site is still writing ${outDir} (process ${holder}).`);
  const mine = `${lock}.${process.pid}-${randomUUID()}`;
  writeFileSync(mine, String(process.pid));
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        linkSync(mine, lock);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const holder = holderOf(lock);
      if (holder === 'gone') continue;
      if (holder !== undefined) throw refused(holder);
      const aside = `${lock}.stale-${randomUUID()}`;
      try {
        renameSync(lock, aside);
      } catch {
        continue;
      }
      const moved = holderOf(aside);
      if (typeof moved === 'number') {
        try {
          linkSync(aside, lock);
        } catch {
          // Another build holds the lock's name by now; the one set aside is still alive.
        }
        rmSync(aside, { force: true });
        throw refused(moved);
      }
      rmSync(aside, { force: true });
    }
    throw new Error(`The lock ${lock} could not be taken.`);
  } finally {
    rmSync(mine, { force: true });
  }
}

/** The live process a lock names; undefined when every one it names is gone, 'gone' when the lock itself is. */
function holderOf(lock: string): number | 'gone' | undefined {
  let text: string;
  try {
    text = readFileSync(lock, 'utf8');
  } catch {
    return 'gone';
  }
  return processesIn(text).find(isAlive);
}

/** Replaces a file's content whole, so a reader never finds it half written. */
function writeWhole(file: string, text: string): void {
  const next = `${file}.${process.pid}-${randomUUID()}`;
  writeFileSync(next, text);
  renameSync(next, file);
}

/** The process ids a lock or a run's mark holds, one per line. */
function processesIn(text: string): number[] {
  return text.split('\n').map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
}

/** Whether a process with this id is running. */
function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, under another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The environment of one Docusaurus run: the site's options, a generated-files folder of its
 * own and no persistent bundler cache. Both otherwise live in one shared place, and two runs at
 * once, or a stale cache, would mix them. `held` marks the folder with the docs program's id
 * (`<folder>.pid` beside it), so it is kept while that program runs.
 */
function runEnv(site: SiteOptions): { env: NodeJS.ProcessEnv; held: (pid: number) => void; remove: () => void } {
  // A run's folder is removed when it ends; one whose processes were killed is removed here.
  const runs = path.join(SITE_DIR, '.docusaurus');
  // A mark alone is a run killed after marking and before writing its folder.
  for (const entry of existsSync(runs) ? readdirSync(runs) : []) {
    const [, name, pid] = /^(run-(\d+)-[^.]*)(?:\.pid)?$/.exec(entry) ?? [];
    if (pid === undefined || isAlive(Number(pid))) continue;
    const mark = path.join(runs, `${name}.pid`);
    if (existsSync(mark) && processesIn(readFileSync(mark, 'utf8')).some(isAlive)) continue;
    rmSync(path.join(runs, name), { recursive: true, force: true });
    rmSync(mark, { force: true });
  }
  // Inside the site's ignored `.docusaurus/`, so module resolution from the generated files
  // finds the site's packages as it does from the default folder.
  const generated = path.join('.docusaurus', `run-${process.pid}-${randomUUID()}`);
  const folder = path.join(SITE_DIR, generated);
  return {
    env: {
      ...process.env,
      ...envFromOptions(site),
      DOCUSAURUS_GENERATED_FILES_DIR_NAME: generated,
      DOCUSAURUS_NO_PERSISTENT_CACHE: 'true',
    },
    held: (pid) => {
      mkdirSync(runs, { recursive: true });
      writeFileSync(`${folder}.pid`, String(pid));
    },
    remove: () => {
      rmSync(folder, { recursive: true, force: true });
      rmSync(`${folder}.pid`, { force: true });
    },
  };
}

/**
 * Returns the Error a failed Docusaurus run is reported with: its problem in plain words, the
 * signal that ended the docs program when one did, and the log file its whole output is
 * written to.
 */
function failure(what: string, output: string, log: string, signal: NodeJS.Signals | null = null): Error {
  mkdirSync(path.dirname(log), { recursive: true });
  writeFileSync(log, output);
  const problem = plainLines(output);
  if (signal) problem.push(`the docs program was ended by the signal ${signal}${signal === 'SIGKILL' ? ' (killed outright, as when the machine runs out of memory)' : ''}`);
  return new Error(`${what}:\n${problem.length ? problem.join('\n') : '(no message)'}\nFull output: ${log}`);
}

/**
 * The lines of Docusaurus's output that say the problem: no program trace (`at …` lines, paths
 * into installed packages), no progress or version lines, no frame drawing, and no data the
 * program printed (an error printed again as an object, withoutPrintedData); the `[cause]` line
 * naming the file at fault stays. Exported for its test.
 */
export function plainLines(output: string): string[] {
  return withoutPrintedData(output.split('\n'))
    .map(plainLine)
    .filter((line): line is string => line !== undefined);
}

/** One line of the output as plainLines keeps it, its frame drawing gone, or undefined when it is dropped. */
function plainLine(line: string): string | undefined {
  const plain = line.replace(/^[\s│╰─▶×]+/u, '').replace(/^\[cause\]:\s*/, '').trimEnd();
  const dropped =
    plain === '' ||
    /^at\s/.test(plain) ||
    plain.includes('node_modules') ||
    /^\[INFO\]/.test(plain) ||
    /^(Docusaurus|Node) version:/.test(plain) ||
    /^[{}]$/.test(plain);
  return dropped ? undefined : plain;
}

/**
 * Drops the fields of each error printed as an object (`[Error [ValidationError]: …] {`)
 * through the line at its indent that closes it (`}`, with a comma or not), keeping its first
 * line's words unless a line above that plainLines keeps holds them; everything after it if it
 * never closes. A trace line that opens the error's own
 * fields (`at … {`) is not one: its `[cause]` names the file.
 */
function withoutPrintedData(lines: string[]): string[] {
  const kept: string[] = [];
  let closing: RegExp | undefined;
  for (const line of lines) {
    if (closing) {
      if (closing.test(line)) closing = undefined;
      continue;
    }
    const opened = /^(\s*)(\[.*\]) \{$/.exec(line.trimEnd());
    if (opened) {
      // Its words stay: an error printed with no trace before it says its problem only here;
      // once said above, in a line plainLines keeps, they are not said again.
      const words = opened[2].replace(/^\[cause\]:\s*/, '').replace(/^\[[^:]*:\s*/, '').replace(/\]$/, '');
      if (!kept.some((before) => plainLine(before)?.includes(words))) kept.push(`${opened[1]}${opened[2]}`);
      closing = new RegExp(`^${opened[1]}[}\\]],?\\s*$`);
      continue;
    }
    kept.push(line);
  }
  return kept;
}

/** Collects a child's output, both streams in arrival order. */
function collectOutput(child: ReturnType<typeof spawn>): { text: () => string } {
  const chunks: Buffer[] = [];
  child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
  child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk));
  return { text: () => Buffer.concat(chunks).toString('utf8') };
}

/**
 * Returns the address of a page under the site's address.
 *
 * @param name - The page's name: its file name without `.md`.
 * @param baseUrl - The address the site is served under.
 * @returns `<baseUrl><name>/`, the name URI-encoded (`/26-12-21/`).
 * @throws Error when name is empty or holds a `/`.
 */
export function pagePath(name: string, baseUrl = '/'): string {
  if (name === '') throw new Error('A page needs a name; the name is empty.');
  if (name.includes('/')) throw new Error(`The page name ${name} holds a /: a page is a file right in the folder of pages.`);
  // baseUrl given a trailing slash, as optionsFromEnv does.
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${base}${encodeURIComponent(name)}/`;
}
