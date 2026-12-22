// The launcher of the progress pages' commands: `node run.mjs export <project>`, `node run.mjs
// check <page.md>`. The commands are TypeScript beside the component library's TypeScript
// source, so the launcher loads them through Vite's module runner and runs main.
//
// A command that cannot be loaded is said in one plain line, exit 1, never as a trace.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const present = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (error) => {
  console.error(`The commands of .dev/present could not be loaded: ${String(error?.message ?? error).split('\n')[0]}`);
  console.error(`Run ${join(present, 'install.sh')} first.`);
  process.exit(1);
};
const { runnerImport } = await import('vite').catch(fail);
const load = async (file) =>
  (await runnerImport(join(present, file), { configFile: false, root: present, logLevel: 'error' })).module;

const { main } = await load('scripts/src/cli.ts').catch(fail);
const io = { out: (line) => console.log(line), err: (line) => console.error(line) };
const code = await main(
  process.argv.slice(2),
  { workspace: join(present, '..', '..'), present, env: process.env },
  io,
  async () => {
    const [{ buildPageDiagrams }, { buildSite }] = await Promise.all([
      load('components/src/build/index.ts'),
      load('site/src/build.ts'),
    ]).catch(fail);
    return { buildPageDiagrams, buildSite };
  },
);
process.exit(code);
