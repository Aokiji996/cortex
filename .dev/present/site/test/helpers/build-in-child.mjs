// Runs one build of the site in a process of its own, as a command does, so a test can stop that
// process alone: `node build-in-child.mjs <pages> <outDir>`. Prints `built`, or the build's
// error; exits 0 or 1.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const present = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [pages, outDir] = process.argv.slice(2);
const { buildSite } = (
  await runnerImport(join(present, 'site/src/build.ts'), { configFile: false, root: present, logLevel: 'error' })
).module;
try {
  await buildSite({ pages, outDir });
  console.log('built');
  process.exit(0);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
