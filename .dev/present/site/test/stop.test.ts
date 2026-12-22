// The stop a build of the site passes on to its docs program. A real Docusaurus run answers a passed-on
// SIGHUP by ending most of the time, and under load sometimes catches it and builds on, so a run
// cannot show which signal it was sent; here the docs program is a stand-in that records it.
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, test, vi } from 'vitest';
import { buildSite } from '../src/build';
import { makePagesRoot, pagesOf, removeRoot } from './helpers/fixture';

/** The docs program's stand-in: the signals it was sent, in order. */
const docs = vi.hoisted(() => ({ child: undefined as (import('node:events').EventEmitter & { sent: string[] }) | undefined }));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const spawn = ((command: string, args: readonly string[], options: object) => {
    if (command !== process.execPath || !String(args?.[0]).endsWith('docusaurus.mjs')) {
      return actual.spawn(command, args, options);
    }
    const child = Object.assign(new EventEmitter(), {
      pid: process.pid,
      sent: [] as string[],
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill(signal: string) {
        child.sent.push(signal);
        // A docs program that ends on SIGTERM only, as one whose package catches SIGHUP.
        if (signal === 'SIGTERM') setImmediate(() => child.emit('close', null, 'SIGTERM'));
        return true;
      },
    });
    docs.child = child;
    return child;
  }) as typeof actual.spawn;
  return { ...actual, spawn, default: { ...actual, spawn } };
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  docs.child = undefined;
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

test('a stop the build command receives reaches its docs program as SIGTERM, whichever stop it was', async () => {
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) {
    const root = makePagesRoot();
    cleanups.push(() => removeRoot(root));
    const before = new Set(process.listeners(signal));
    const built = buildSite({ pages: pagesOf(root), outDir: join(root, '.cache', 'out') });
    await vi.waitFor(() => expect(docs.child).toBeDefined());
    // As the system delivers a stop to this process, to the handlers the build added (the test
    // runner's own are left alone).
    const added = process.listeners(signal).filter((listener) => !before.has(listener));
    expect(added.length, signal).toBeGreaterThan(0);
    for (const listener of added) (listener as (signal: NodeJS.Signals) => void)(signal);
    expect(docs.child!.sent, signal).toEqual(['SIGTERM']);
    await expect(built).rejects.toThrow(/was stopped before it finished \(interrupted\)/);
    docs.child = undefined;
  }
});
