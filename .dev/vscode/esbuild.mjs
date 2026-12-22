// Bundles the extension (and, with --host-tests, also the tests that run inside VS Code).
// The hub's store folder is baked in as the one beside this folder: .dev/var.
import { build } from 'esbuild';
import path from 'node:path';

const define = { __HUB_VAR__: JSON.stringify(path.resolve(import.meta.dirname, '../var')) };
const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'], sourcemap: true, logLevel: 'info', define };

// The host tests load dist/extension.js, so it is built with them: dist/ is not kept in git.
await build({ ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js' });
if (process.argv.includes('--host-tests')) {
  await build({ ...common, entryPoints: ['test/host/run.ts'], outfile: 'dist/host-tests/run.js', external: ['vscode', '@vscode/test-electron'] });
  await build({ ...common, entryPoints: ['test/host/suite.ts'], outfile: 'dist/host-tests/suite.js', external: ['vscode', 'mocha'] });
}
