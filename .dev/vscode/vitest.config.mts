import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// `vscode` is no package outside VS Code: the unit tests of the VS Code side get the stand-in in test/vscode-stub.ts.
// A test names its fake hub in the setting hubReview.url. One that names none finds, as HUB_URL, an
// address nothing answers at (the discard port), never the hub of this machine on its own port.
export default defineConfig({
  define: { __HUB_VAR__: '""' },
  resolve: { alias: { vscode: fileURLToPath(new URL('./test/vscode-stub.ts', import.meta.url)) } },
  test: { include: ['test/*.test.ts'], testTimeout: 20000, hookTimeout: 30000, env: { HUB_URL: 'http://127.0.0.1:9' } },
});
