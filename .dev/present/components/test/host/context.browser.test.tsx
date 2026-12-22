// CC-3 what a host tells a component.
import { Component, useRef, type ReactNode } from 'react';
import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import { useHost, useLive } from '../../src/host/context';
import { makeHost, renderIn, until } from '../components/harness';

function Probe() {
  const ref = useRef<HTMLDivElement>(null);
  const live = useLive(ref);
  return <div ref={ref} data-testid="probe">{live ? 'live' : 'idle'}</div>;
}

function AsksHost() {
  useHost();
  return <div>has a host</div>;
}

// Shows the message of an error thrown while rendering its children.
class Catch extends Component<{ children: ReactNode }, { error?: unknown }> {
  state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    return this.state.error ? <div data-testid="caught">{String(this.state.error)}</div> : this.props.children;
  }
}

const text = () => document.querySelector('[data-testid="probe"]')?.textContent;

describe('CC-3 what a host tells a component', () => {
  test('CC-3/1 no host: the error says no host provides one', async () => {
    await render(<Catch><AsksHost /></Catch>);
    await until(() => !!document.querySelector('[data-testid="caught"]'), 5000, 'the error');
    expect(document.querySelector('[data-testid="caught"]')?.textContent).toMatch(/no host provides one/i);
  });

  test('CC-3/2 live only when granted, and not after a revoke', async () => {
    const t = makeHost();
    await renderIn(t, <Probe />);
    await until(() => t.requests === 1, 5000, 'the request');
    expect(text()).toBe('idle');
    t.grantAll();
    await until(() => text() === 'live', 5000, 'live');
    t.revokeAll();
    await until(() => text() === 'idle', 5000, 'idle again');
  });

  test('CC-3/3 exporting: not live, even when granted', async () => {
    const t = makeHost({ exporting: true, auto: true });
    await renderIn(t, <Probe />);
    t.grantAll();
    await new Promise((r) => setTimeout(r, 200));
    expect(text()).toBe('idle');
  });

  test('CC-3/4 removed: the request is withdrawn', async () => {
    const t = makeHost();
    const { screen } = await renderIn(t, <Probe />);
    await until(() => t.requests === 1, 5000, 'the request');
    await screen.unmount();
    expect(t.withdrawn).toBe(1);
  });
});
