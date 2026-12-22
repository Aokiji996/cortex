// Starts a real VS Code with only this extension, on an empty profile, opened on the worktree w1
// of a scratch repository, and runs test/host/suite.ts inside it. The suite starts the fake hub
// on the port written here into the profile's settings, so the window never reaches the hub on
// 46600 and never reads the store in .dev/var.
//
// It opens a window on this machine's display (there is no xvfb-run here): it is run by hand
// only, when master says so:   pnpm run test:host
// It uses the VS Code installed at /usr/share/code/code, or the one VSCODE_BIN names; otherwise
// @vscode/test-electron downloads one.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { runTests } from '@vscode/test-electron';
import { makeRepo } from '../repo.ts';

const root = path.resolve(__dirname, '../..');
const installed = process.env.VSCODE_BIN ?? ['/usr/share/code/code'].find((p) => fs.existsSync(p));

/** A port nothing listens on now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function main(): Promise<void> {
  const repo = makeRepo();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-review-vscode-'));
  try {
    const port = await freePort();
    const user = path.join(profile, 'data', 'User');
    fs.mkdirSync(user, { recursive: true });
    fs.writeFileSync(
      path.join(user, 'settings.json'),
      JSON.stringify({
        'hubReview.url': `http://127.0.0.1:${port}`,
        'hubReview.varDir': path.join(profile, 'var'),
        'hubReview.openIn': 'newWindow',
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
      }),
    );
    await runTests({
      vscodeExecutablePath: installed,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(__dirname, 'suite.js'),
      extensionTestsEnv: { HUB_REVIEW_PORT: String(port), HUB_REVIEW_REPO: repo.dir, HUB_REVIEW_W1: repo.w1, HUB_URL: '' },
      launchArgs: [repo.w1, '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--user-data-dir', path.join(profile, 'data'), '--extensions-dir', path.join(profile, 'ext')],
    });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
    repo.remove();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
