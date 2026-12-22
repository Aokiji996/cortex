// The hub's event stream (GET /v1/stream): server-sent events with no replay. The reader says
// when it is connected or down and keeps trying; whoever uses it reads the lists again each time
// it connects. The address is asked at every attempt, so a hub started again on another port
// is found; no address counts as down.

import type { StreamEvent } from './types.ts';

export type StreamState = 'connected' | 'down';

/** Feeds text chunks of an event stream; calls back once per complete message. */
export function sseParser(onMessage: (e: StreamEvent) => void): (chunk: string) => void {
  let buffer = '';
  return (chunk) => {
    buffer += chunk.replace(/\r\n/g, '\n');
    for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
      const message = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let type = 'message';
      const data: string[] = [];
      for (const line of message.split('\n')) {
        if (line.startsWith('event:')) type = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length === 0) continue; // a comment line: the hub's keep-alive
      try {
        onMessage({ type, data: JSON.parse(data.join('\n')) });
      } catch {
        // not JSON: not one of the hub's messages
      }
    }
  };
}

export interface StreamOptions {
  onEvent: (e: StreamEvent) => void;
  onState: (s: StreamState) => void;
  /** The first wait before trying again; it doubles up to ten times this. */
  retryMs?: number;
  /** How long a connection may stay silent before it is taken for dead (the hub pings every 15 s). */
  silenceMs?: number;
}

export class HubStream {
  private abort?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = true;
  private generation = 0;
  private wake?: () => void;
  private readonly url: () => string | undefined;
  private readonly options: StreamOptions;

  constructor(url: () => string | undefined, options: StreamOptions) {
    this.url = url;
    this.options = options;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.run(++this.generation);
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    clearTimeout(this.timer);
    this.wake?.();
    this.wake = undefined;
    this.abort?.abort();
  }

  /** Try again now, not after the wait (the window gained focus, a setting changed). */
  retryNow(): void {
    this.wake?.();
  }

  private async run(generation: number): Promise<void> {
    const first = this.options.retryMs ?? 1000;
    const silenceMs = this.options.silenceMs ?? 40_000;
    let wait = first;
    while (this.generation === generation) {
      this.abort = new AbortController();
      const controller = this.abort;
      let silence: ReturnType<typeof setTimeout> | undefined;
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(() => controller.abort(), silenceMs);
      };
      heard();
      try {
        const base = this.url();
        if (!base) throw new Error('no address');
        const res = await fetch(base.replace(/\/+$/, '') + '/v1/stream', { headers: { Accept: 'text/event-stream' }, redirect: 'error', signal: controller.signal });
        if (!res.ok || !res.body) throw new Error(`the stream answered ${res.status}`);
        const feed = sseParser((e) => {
          if (this.generation !== generation) return;
          if (e.type === 'hello') {
            wait = first;
            this.options.onState('connected');
          }
          this.options.onEvent(e);
        });
        const decoder = new TextDecoder();
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          heard();
          feed(decoder.decode(chunk, { stream: true }));
        }
      } catch {
        // refused, cut, aborted or no address: all the same to the reader
      } finally {
        clearTimeout(silence);
      }
      if (this.generation !== generation) return;
      this.options.onState('down');
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        this.timer = setTimeout(resolve, wait);
      });
      this.wake = undefined;
      wait = Math.min(wait * 2, first * 10);
    }
  }
}
