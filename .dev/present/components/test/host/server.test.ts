// CC-3/5 on the server: never live, never a request.
import { createElement, useRef } from 'react';
import { renderToString } from 'react-dom/server';
import { expect, test } from 'vitest';
import { HostContext, useLive, type Host } from '../../src/host/context';

function Probe() {
  const ref = useRef<HTMLDivElement>(null);
  return createElement('div', { ref }, useLive(ref) ? 'live' : 'idle');
}

test('CC-3/5 a component rendered in Node is not live and asks for nothing', () => {
  let requests = 0;
  const host: Host = {
    target: 'docs',
    exporting: false,
    theme: 'light',
    scale: () => 1,
    assetUrl: (p) => p,
    requestLive: () => {
      requests++;
      return () => {};
    },
  };
  const html = renderToString(createElement(HostContext.Provider, { value: host }, createElement(Probe)));
  expect(html).toContain('idle');
  expect(requests).toBe(0);
});
