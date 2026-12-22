// Runs a command against a build of the page of its own: builds into a scratch folder (build.mjs --out), names it in
// HUB_UI_DIST (test/harness.ts serves it), runs the command, and removes the folder after. So the browser tests and
// the demo never write dist/, the folder the hub serves to master: a tab master has open is not built anew under him.
//   node test/built.mjs <command> [args…]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [cmd, ...args] = process.argv.slice(2);
if (!cmd) { console.error('usage: node test/built.mjs <command> [args…]'); process.exit(2); }

const dir = mkdtempSync(join(process.env.HUB_TEST_TMP ?? tmpdir(), 'hub-ui-build-'));
const out = join(dir, 'dist');
const clean = () => rmSync(dir, { recursive: true, force: true });

const built = spawnSync(process.execPath, [join(here, '..', 'build.mjs'), '--out', out], { stdio: 'inherit' });
if (built.status !== 0) { clean(); process.exit(built.status ?? 1); }

const child = spawn(cmd, args, { stdio: 'inherit', cwd: join(here, '..'), env: { ...process.env, HUB_UI_DIST: out } });
// Ctrl-C reaches the command from the terminal by itself; a stop sent to this process alone is passed on. Either way
// this process waits for the command and removes the folder after it.
process.on('SIGINT', () => undefined);
for (const s of ['SIGTERM', 'SIGHUP']) process.on(s, () => child.kill(s));
child.on('error', (err) => { console.error(err.message); clean(); process.exit(1); });
child.on('exit', (code, signal) => { clean(); process.exit(code ?? (signal ? 1 : 0)); });
