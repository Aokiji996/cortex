/**
 * The export of one project's progress pages: a site of its own, with the pages' media, in a
 * folder that any static server can serve and that opens with one command wherever Node is.
 *
 *   <release>/<project>-progress/
 *     index.html, <page>/, assets/   the site: one page per merged progress page
 *     talks/<project>/media/…        the project's media, copied (the component library's
 *                                    address of a page's files)
 *     cache/<project>/diagrams/…     the pictures of the pages' Mermaid and D2 blocks
 *     serve.mjs, README.txt          the opening command (`node serve.mjs`) and how to use it
 *     .cortex-progress-export        the mark: this folder was made by this export
 *
 * Only what is merged is exported: the pages as the main checkout's HEAD holds them, never a
 * worktree's and never an uncommitted edit. Nothing is pushed or published. A folder without the
 * mark is never written into, replaced or removed.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, resolve } from 'node:path';
import { isMarkdownFile } from '@present/components/cache';
import { checkPage, problemLine } from './check';

/** The file that marks a folder as made by this export. */
export const MARK = '.cortex-progress-export';

/** A problem the export reports in plain lines; the command prints them and exits 1. */
export class ExportError extends Error {
  override name = 'ExportError';
  constructor(readonly lines: string[]) {
    super(lines.join('\n'));
  }
}

/** Options for one export. */
export interface ExportOptions {
  /** The project whose pages are exported: its folder's name under `openspec/progress/`. */
  project: string;
  /** The main checkout of the progress project (`03-present/progress`). */
  from: string;
  /** The folder releases go to (`04-release`); the site goes into `<to>/<project>-progress`. */
  to: string;
  /** A folder for the export's working files, removed when it ends. */
  work: string;
  /** The address the site will be served under; `/` when absent. */
  base?: string;
  /** The site's title; `<project>: progress` when absent. */
  title?: string;
  /** Told each thing worth knowing that stops nothing. */
  note?: (line: string) => void;
}

/** What an export wrote. */
export interface ExportReport {
  /** The site's folder, `<to>/<project>-progress`. */
  dir: string;
  /** The commit of the progress project the pages were read from. */
  commit: string;
  /** The pages exported, by name, newest first. */
  pages: string[];
}

/** The steps other parts do, so a test can stand in for them. */
export interface ExportDeps {
  /** The library's diagram step for a folder of pages. */
  buildPageDiagrams(options: { root: string; talk: string }): Promise<{ problems: string[] }>;
  /** The site's build. */
  buildSite(options: { pages: string; title: string; outDir: string; baseUrl: string }): Promise<string>;
}

/**
 * Returns why a project name cannot be used, or undefined when it can: it is a folder name and a
 * part of addresses, so a letter or digit, then letters, digits, `-` or `_`.
 */
export function projectNameProblem(project: string): string | undefined {
  if (project === '') return 'an export needs a project: the name of its folder under openspec/progress/';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(project)) return `"${project}" is not a project name: letters, digits, - and _ only, a letter or digit first`;
  return undefined;
}

/**
 * Whether a folder carries the mark of this export for this project.
 *
 * @param dir - A folder.
 * @param project - The project it must have been made for.
 */
export function madeByExport(dir: string, project: string): boolean {
  try {
    const mark = JSON.parse(readFileSync(join(dir, MARK), 'utf8')) as { project?: unknown };
    return mark.project === project;
  } catch {
    return false;
  }
}

/** Runs git in a repository and returns what it prints. */
function git(repo: string, args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

function isDir(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/**
 * Refuses a folder that stands where the export writes and was not made by it.
 *
 * @throws ExportError naming the folder; it is left as it is.
 */
function refuseForeign(dir: string, project: string): void {
  if (!existsSync(dir) || madeByExport(dir, project)) return;
  throw new ExportError([
    `${dir} is there and was not made by this export (it holds no ${MARK} for "${project}"): it is left as it is.`,
    'Move it away or name another folder with --to.',
  ]);
}

/**
 * The merged pages of a project: the Markdown files right in `openspec/progress/<project>/` at
 * the main checkout's HEAD.
 *
 * @throws ExportError when `from` is not the main checkout of a git repository, or holds no
 *   merged page of the project.
 */
function mergedPages(from: string, project: string): { commit: string; pages: string[]; folder: string } {
  if (!isDir(from)) throw new ExportError([`the progress project ${from} does not exist; name it with --from`]);
  let top: string;
  let commit: string;
  try {
    top = git(from, ['rev-parse', '--show-toplevel']).trim();
    commit = git(from, ['rev-parse', 'HEAD']).trim();
  } catch {
    throw new ExportError([`${from} is not a git repository with a commit: the merged pages are read from its main checkout's HEAD`]);
  }
  if (realpathSync(top) !== realpathSync(from)) throw new ExportError([`${from} is not the top of its git repository (${top})`]);
  const gitDir = realpathSync(git(from, ['rev-parse', '--absolute-git-dir']).trim());
  const commonDir = realpathSync(resolve(from, git(from, ['rev-parse', '--git-common-dir']).trim()));
  if (gitDir !== commonDir) throw new ExportError([`${from} is a worktree: the merged pages are those of the main checkout`]);
  const folder = `openspec/progress/${project}`;
  const files = git(from, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', `${folder}/`]).split('\0').filter(Boolean);
  const pages = files
    .map((file) => file.slice(folder.length + 1))
    .filter((rel) => !rel.includes('/') && rel.endsWith('.md') && rel !== '.md')
    .map((rel) => rel.slice(0, -'.md'.length))
    .sort()
    .reverse();
  if (pages.length === 0) throw new ExportError([`no merged page of "${project}": ${folder}/ holds no page at ${commit.slice(0, 12)} of ${from}`]);
  return { commit, pages, folder };
}

/**
 * Exports a project's merged pages.
 *
 * @param options - The project, where its pages are and where the site goes.
 * @param deps - The diagram step and the site's build.
 * @returns What was written.
 * @throws ExportError with the lines to print: a refused name or folder, no merged page, each
 *   problem of a page that would leave a hole in it (check.ts), each diagram that did not draw,
 *   or the site's build failing (its plain lines, and the log holding its whole output, kept as
 *   `<work>/export-<project>.log`). Nothing is then written to the release folder, and a site
 *   exported before is left as it was.
 */
export async function exportProject(options: ExportOptions, deps: ExportDeps): Promise<ExportReport> {
  const { project, to } = options;
  const note = options.note ?? (() => undefined);
  const named = projectNameProblem(project);
  if (named) throw new ExportError([named]);
  const { commit, pages, folder } = mergedPages(options.from, project);
  if (!isDir(to)) throw new ExportError([`the folder releases go to, ${to}, does not exist; make it or name another with --to`]);
  const dir = join(to, `${project}-progress`);
  // The new site is put together beside its place, on the same disk, and moved in whole.
  const fresh = join(to, `.${project}-progress.new`);
  const before = join(to, `.${project}-progress.before`);
  for (const path of [dir, fresh, before]) refuseForeign(path, project);
  // What an export stopped midway left: the site exported before, set aside and not yet back.
  if (existsSync(before) && !existsSync(dir)) renameSync(before, dir);
  rmSync(before, { recursive: true, force: true });
  rmSync(fresh, { recursive: true, force: true });

  mkdirSync(options.work, { recursive: true });
  const stage = mkdtempSync(join(options.work, `export-${project}-`));
  const log = join(options.work, `export-${project}.log`);
  try {
    // The pages as merged, laid out as the component library addresses a page's files.
    const pagesDir = join(stage, 'talks', project);
    mkdirSync(pagesDir, { recursive: true });
    execFileSync('bash', ['-o', 'pipefail', '-c', 'git -C "$1" archive --format=tar "$2" | tar -x -C "$3"', 'bash', options.from, `HEAD:${folder}`, pagesDir], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    if (existsSync(join(pagesDir, 'media'))) {
      throw new ExportError([`${folder}/media is in git: a project's media are media/${project}/ of the progress project, outside git`]);
    }
    const media = join(options.from, 'media', project);
    if (isDir(media)) symlinkSync(realpathSync(media), join(pagesDir, 'media'));

    const problems = pages.flatMap((name) => checkPage(join(pagesDir, `${name}.md`), { project, media: join(pagesDir, 'media') }));
    for (const problem of problems.filter((p) => !p.stops)) note(`note: ${problemLine(problem)}`);
    const stopping = problems.filter((p) => p.stops).map(problemLine);
    if (stopping.length) throw new ExportError(stopping);

    const diagrams = await deps.buildPageDiagrams({ root: stage, talk: project });
    if (diagrams.problems.length) throw new ExportError(diagrams.problems);

    let site: string;
    try {
      site = await deps.buildSite({
        pages: pagesDir,
        title: options.title ?? `${project}: progress`,
        outDir: join(stage, 'site'),
        baseUrl: options.base ?? '/',
      });
    } catch (error) {
      throw new ExportError(keepLog(error, log));
    }

    mkdirSync(fresh);
    // The mark first, so a folder left by an export stopped here is known as this export's.
    writeFileSync(join(fresh, MARK), `${JSON.stringify({ made_by: '.dev/present/scripts/export', project, commit, pages }, null, 2)}\n`);
    cpSync(site, fresh, { recursive: true });
    // Every file beside the pages, the media folder's among them (followed through its link),
    // never a page's text.
    cpSync(pagesDir, join(fresh, 'talks', project), { recursive: true, dereference: true, filter: (source) => !isMarkdownFile(source) });
    const made = join(stage, '.cache', project);
    if (isDir(made)) cpSync(made, join(fresh, 'cache', project), { recursive: true });
    writeExportServer(fresh);
    writeFileSync(join(fresh, 'README.txt'), exportReadme(project, commit, options.base ?? '/'));

    if (existsSync(dir)) renameSync(dir, before);
    renameSync(fresh, dir);
    rmSync(before, { recursive: true, force: true });
    rmSync(log, { force: true });
    return { dir, commit, pages };
  } catch (error) {
    rmSync(fresh, { recursive: true, force: true });
    if (error instanceof ExportError) throw error;
    throw new ExportError([`the export stopped: ${error instanceof Error ? error.message : String(error)}`]);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/**
 * Returns a failed build's lines, with the log its error names (`Full output: <file>`, a file of
 * the working folder that is about to be removed) kept at `kept` and named there.
 */
function keepLog(error: unknown, kept: string): string[] {
  const message = error instanceof Error ? error.message : String(error);
  const named = /^Full output: (.+)$/m.exec(message)?.[1];
  if (named === undefined || !existsSync(named)) return message.split('\n');
  rmSync(kept, { force: true });
  cpSync(named, kept);
  return message.replace(`Full output: ${named}`, `Full output: ${kept}`).split('\n');
}

/**
 * Writes `serve.mjs` into an export folder: serve.ts with its types removed, so it runs on any
 * Node with no install and no TypeScript support.
 *
 * @param dir - The export folder.
 * @returns The file written.
 */
export function writeExportServer(dir: string): string {
  const source = readFileSync(join(import.meta.dirname, 'serve.ts'), 'utf8');
  const file = join(dir, 'serve.mjs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, stripTypeScriptTypes(source));
  return file;
}

/** Returns the README an export carries: what the folder is and how to open it. */
export function exportReadme(project: string, commit: string, base: string): string {
  const served =
    base === '/'
      ? 'Any static server that serves this folder at the top of its address shows the same site.'
      : `The site was built to be served under ${base}: a static server shows it when this folder is served there.`;
  return `This folder is the progress of "${project}" as a site of its own: its pages, with the
pictures, videos, charts and 3D scenes they show. It was made from the merged pages at
commit ${commit.slice(0, 12)}; making it again replaces it.

To open it on any computer with Node.js 18 or newer, run in this folder

  node serve.mjs

and open the address it prints (http://127.0.0.1:4321/) in Chrome. Another port:
node serve.mjs --port 8080. Ctrl-C stops it. Opening the files directly, without a server,
does not work. ${served}

A 3D scene starts as a box with its file's name and size; Enable loads it, Disable frees it.
`;
}
