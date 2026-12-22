/**
 * The commands of the progress pages, as `scripts/export` and `scripts/check` run them.
 *
 *   export <project> [--from <folder>] [--to <folder>] [--base </address/>] [--title <title>]
 *   check <page.md>...
 */
import { join, resolve } from 'node:path';
import { checkPage, placeOfPage, problemLine } from './check';
import { ExportError, exportProject, type ExportDeps } from './export';

/** Where a command prints. */
export interface Io {
  out(line: string): void;
  err(line: string): void;
}

/** Where the commands find their folders. */
export interface Places {
  /** The top of the Cortex workspace: holds `03-present/` and `04-release/`. */
  workspace: string;
  /** `.dev/present`, for the export's working files (`.cache/`, out of git). */
  present: string;
  /** The environment: `CORTEX_PROGRESS` and `CORTEX_RELEASE` name the two folders too. */
  env: Readonly<Record<string, string | undefined>>;
}

const USAGE = [
  'usage: export <project> [--from <folder>] [--to <folder>] [--base </address/>] [--title <title>]',
  '       check <page.md>...',
  '',
  '  export  builds the site of a project\'s merged progress pages, with their media, into',
  '          <to>/<project>-progress and prints that folder. Nothing is pushed or published.',
  '          --from   the progress project\'s main checkout; 03-present/progress of the workspace',
  '          --to     the folder releases go to; 04-release of the workspace',
  '          --base   the address the site will be served under; /',
  '          --title  the site\'s title; "<project>: progress"',
  '  check   says what would leave a hole in a page (openspec/progress/<project>/<name>.md):',
  '          a missing media file, a component call that cannot be read.',
];

/** Reads `--name value` options off the arguments; the rest are the command's own. */
function readOptions(args: readonly string[], names: readonly string[]): { options: Record<string, string>; rest: string[] } {
  const options: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) {
      rest.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (!names.includes(name)) throw new Error(`unknown option ${arg}`);
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
    options[name] = value;
    i++;
  }
  return { options, rest };
}

/**
 * Runs one command.
 *
 * @param argv - The command and its arguments.
 * @param places - The workspace's folders.
 * @param io - Where to print.
 * @param deps - The export's build steps, loaded only for an export.
 * @returns The exit code: 0, or 1 with the problem printed in plain lines.
 */
export async function main(argv: readonly string[], places: Places, io: Io, deps: () => Promise<ExportDeps>): Promise<number> {
  const [command, ...args] = argv;
  try {
    if (command === 'export') {
      const { options, rest } = readOptions(args, ['from', 'to', 'base', 'title']);
      if (rest.length !== 1) throw new Error('export takes one project');
      const report = await exportProject(
        {
          project: rest[0],
          from: resolve(options.from ?? places.env.CORTEX_PROGRESS ?? join(places.workspace, '03-present', 'progress')),
          to: resolve(options.to ?? places.env.CORTEX_RELEASE ?? join(places.workspace, '04-release')),
          work: join(places.present, '.cache'),
          ...(options.base === undefined ? {} : { base: options.base }),
          ...(options.title === undefined ? {} : { title: options.title }),
          note: io.err,
        },
        await deps(),
      );
      io.err(`exported ${report.pages.length} page${report.pages.length === 1 ? '' : 's'} of ${rest[0]} at ${report.commit.slice(0, 12)}`);
      io.out(report.dir);
      return 0;
    }
    if (command === 'check') {
      if (args.length === 0 || args.some((a) => a.startsWith('--'))) throw new Error('check takes one or more pages');
      const problems = args.flatMap((file) => checkPage(file, placeOfPage(file)));
      for (const problem of problems) io.out(`${problem.stops ? '' : 'note: '}${problemLine(problem)}`);
      const stopping = problems.filter((p) => p.stops).length;
      if (stopping === 0) io.out(`${args.length} page${args.length === 1 ? '' : 's'} checked: nothing would leave a hole`);
      return stopping === 0 ? 0 : 1;
    }
    for (const line of USAGE) io.err(line);
    return command === undefined || command === '--help' || command === '-h' ? 0 : 1;
  } catch (error) {
    if (error instanceof ExportError) for (const line of error.lines) io.err(line);
    else io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
