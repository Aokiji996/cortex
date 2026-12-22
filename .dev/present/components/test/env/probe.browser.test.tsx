// The browser test runner reaches the graphics card and renders the library's React in Chrome.
import { expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import EnvProbe from '../../src/env/Probe';

test('the env probe loads every browser library and draws on the graphics card', async () => {
  await render(<EnvProbe host="vitest" />);
  await expect.poll(() => window.__envProbe, { timeout: 30000 }).toBeDefined();
  expect(window.__envProbe?.error).toBeUndefined();
  expect(window.__envProbe?.drewPixel).toBe(true);
  expect(String(window.__envProbe?.gl)).toMatch(/NVIDIA/);
  // The test's own time covers the 30 s its wait allows.
}, 45_000);
