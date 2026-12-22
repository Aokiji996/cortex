import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubStream, sseParser, type StreamState } from '../src/hub/stream.ts';
import type { StreamEvent } from '../src/hub/types.ts';
import { FakeHub } from './fake-hub.ts';

describe('sseParser', () => {
  it('reads messages cut anywhere, with CRLF, and passes over pings and what is no JSON', () => {
    const got: StreamEvent[] = [];
    const feed = sseParser((e) => got.push(e));
    const text = 'event: hello\r\ndata: {"version":"x"}\r\n\r\n: ping\n\nevent: items.changed\ndata: {"project":"p",\ndata: "item":"w1:a"}\n\nevent: bad\ndata: not json\n\ndata: {"n":1}\n\n';
    for (let i = 0; i < text.length; i += 3) feed(text.slice(i, i + 3));
    expect(got).toEqual([
      { type: 'hello', data: { version: 'x' } },
      { type: 'items.changed', data: { project: 'p', item: 'w1:a' } },
      { type: 'message', data: { n: 1 } },
    ]);
  });
});

const until = async (what: () => boolean, ms = 5000) => {
  await vi.waitFor(() => expect(what()).toBe(true), { timeout: ms, interval: 20 });
};

describe('HubStream', () => {
  const stops: Array<() => unknown> = [];
  afterEach(async () => {
    for (const s of stops.splice(0)) await s();
  });

  it('is connected at hello, down when the hub stops, and back by itself at a new address', async () => {
    let fake = new FakeHub();
    let url: string | undefined = await fake.start();
    const states: StreamState[] = [];
    const events: StreamEvent[] = [];
    const stream = new HubStream(() => url, { onEvent: (e) => events.push(e), onState: (s) => states.push(s), retryMs: 50 });
    stops.push(() => stream.stop(), () => fake.stop());
    stream.start();
    await until(() => states.at(-1) === 'connected');
    expect(events[0].type).toBe('hello');
    fake.addProject('p', '/nowhere/repo');
    await until(() => events.some((e) => e.type === 'projects.changed'));
    await fake.stop();
    await until(() => states.at(-1) === 'down');
    url = undefined; // no hub at all for a while: still down, still trying
    await new Promise((r) => setTimeout(r, 200));
    expect(states.at(-1)).toBe('down');
    fake = new FakeHub();
    url = await fake.start();
    stream.retryNow();
    await until(() => states.at(-1) === 'connected');
  });

  it('takes a silent connection for dead and connects again', async () => {
    let hellos = 0;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: hello\ndata: {}\n\n');
      hellos++;
      // then nothing at all, not even a ping
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const states: StreamState[] = [];
    const stream = new HubStream(() => url, { onEvent: () => {}, onState: (s) => states.push(s), retryMs: 20, silenceMs: 150 });
    stops.push(
      () => stream.stop(),
      () => new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
    );
    stream.start();
    await until(() => states.includes('down') && hellos >= 2);
    expect(states.slice(0, 2)).toEqual(['connected', 'down']);
  });

  it('says nothing more after stop', async () => {
    const fake = new FakeHub();
    const url = await fake.start();
    const states: StreamState[] = [];
    const stream = new HubStream(() => url, { onEvent: () => {}, onState: (s) => states.push(s), retryMs: 20 });
    stops.push(() => fake.stop());
    stream.start();
    await until(() => states.at(-1) === 'connected');
    stream.stop();
    const n = states.length;
    await fake.stop();
    await new Promise((r) => setTimeout(r, 150));
    expect(states.length).toBe(n);
  });
});
