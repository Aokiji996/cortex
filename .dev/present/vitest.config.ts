// The test runner for the whole of .dev/present. Two projects:
// - node: reading rules, build steps, commands (`*.test.ts`);
// - browser: components and hosts, run in the installed Chrome on the graphics card
//   (`*.browser.test.tsx`), because a component is proven only by a real browser drawing it.
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { makeMillionSplatScene, removeMillionSplatScene } from './components/test/million-splat.ts';

const CHROME = process.env.PRESENT_CHROME ?? '/usr/bin/google-chrome';
const CHROME_ARGS = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'];
const ROOTS = ['components', 'site', 'scripts'];
// Every package the browser tests load, pre-bundled when the test server starts. Vite reuses its
// bundle of packages without looking at the code again, so a package first met while the tests
// run (a three.js loader a viewer imports late) makes it bundle again and reload the page
// mid-run: the tests then fail with two copies of React. A package the browser code starts to
// import goes on this list.
const BROWSER_DEPS = [
  'react',
  'react-dom',
  'react-dom/client',
  'react-dom/server',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'three',
  'three/examples/jsm/controls/OrbitControls.js',
  'three/examples/jsm/loaders/PCDLoader.js',
  'three/examples/jsm/loaders/PLYLoader.js',
  '@sparkjsdev/spark',
  'plotly.js-dist-min',
  'react-compare-slider',
  'katex',
  'vitest-browser-react',
];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ROOTS.map((r) => `${r}/test/**/*.test.ts`),
        },
      },
      {
        plugins: [react()],
        resolve: { dedupe: ['react', 'react-dom'] },
        optimizeDeps: { include: BROWSER_DEPS },
        test: {
          name: 'browser',
          include: ROOTS.map((r) => `${r}/test/**/*.browser.test.tsx`),
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { executablePath: CHROME, args: CHROME_ARGS } }),
            instances: [{ browser: 'chromium' }],
            // A computer's window: the runner's own, 414 pixels wide, is a phone's to the components
            // (phone.ts). A test of the phone's layout sets its window itself.
            viewport: { width: 1200, height: 900 },
            // CC-15/18's scene, made in Node by the build's conversion.
            commands: { makeMillionSplatScene, removeMillionSplatScene },
          },
        },
      },
    ],
  },
});
