// AF-11/4 on the page: a component whose file is a web address (`//host/…`, a scheme) loads it
// as written in the docs host, and one at an address that does not answer shows its card; the
// page never crashes (CC-10).
import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import { enableViewers } from '../../components/test/components/harness';
import { WEB_ADDRESS_CASES, webAddresses } from '../../components/test/components/web-address-cases';
import { DocsHost } from '../src/host/DocsHost';

describe('AF-11/4 a component whose file is a web address, on the page', () => {
  for (const c of WEB_ADDRESS_CASES) {
    const { answering, unreachable } = webAddresses(c.fixture);
    for (const address of answering) {
      test(`AF-11/4 a ${c.kind} at ${address.startsWith('//') ? '//host/…' : 'http://host/…'} is loaded as written`, async () => {
        const screen = await render(
          <DocsHost theme="light" assetBase="/">
            {c.call(address)}
          </DocsHost>,
        );
        // A 3D viewer starts as a box; Enable loads the scene.
        await enableViewers();
        await expect.poll(() => c.drawn(address), { timeout: 30_000 }).toBe(true);
        await screen.unmount();
      }, 45_000);
    }
    test(`AF-11/4 a ${c.kind} at an https: address that does not answer shows its card`, async () => {
      const screen = await render(
        <DocsHost theme="light" assetBase="/">
          {c.call(unreachable)}
        </DocsHost>,
      );
      await enableViewers();
      await expect.poll(() => c.refused(unreachable), { timeout: 30_000 }).toBe(true);
      await screen.unmount();
    }, 45_000);
  }
});
