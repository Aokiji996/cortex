// A loopback proxy in front of the test's hub, given to the window as its `hubUrl`: it
// passes every request on as it is, the event stream included, keeps what was asked, and can hold a
// request back for a while (a hub that is slow to answer a decision). The real key test counts
// the window's requests here and reads what they did from the hub itself.
import http from 'node:http';
import type net from 'node:net';

export interface Asked {
  method: string;
  /** The path with its query. */
  path: string;
  /** A request's body, as text. */
  body: string;
}

export class DelayingProxy {
  /** The proxy's own address, once started. */
  url = '';
  /** Every request that came, in order. */
  readonly asked: Asked[] = [];
  /** How long a request waits before it is passed on, in milliseconds; nothing or 0: at once. */
  delay: (asked: Asked) => number | undefined = () => undefined;
  private server?: http.Server;
  private readonly sockets = new Set<net.Socket>();
  private target?: URL;

  /** Starts on a free port of 127.0.0.1, in front of the hub at `target`; answers its own address. */
  async start(target: string): Promise<string> {
    this.target = new URL(target);
    const server = (this.server = http.createServer((req, res) => void this.pass(req, res)));
    server.on('connection', (s) => {
      this.sockets.add(s);
      s.once('close', () => this.sockets.delete(s));
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    this.url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    return this.url;
  }

  private async pass(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const asked: Asked = { method: req.method ?? 'GET', path: req.url ?? '/', body: body.toString('utf8') };
    this.asked.push(asked);
    const wait = this.delay(asked) ?? 0;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (res.destroyed) return;
    const target = this.target!;
    const out = http.request(
      { host: target.hostname, port: target.port, method: asked.method, path: asked.path, headers: { ...req.headers, host: target.host, 'content-length': String(body.length) } },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        res.flushHeaders(); // (the event stream: its head goes out before its first event)
        answer.pipe(res);
      },
    );
    out.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'internal', message: 'the test proxy could not reach the hub' } }));
    });
    res.on('close', () => out.destroy());
    out.end(body);
  }

  /** How many requests of that method came whose path (without the query) matches. */
  count(method: string, pathLike: RegExp): number {
    return this.of(method, pathLike).length;
  }

  /** The requests of that method whose path (without the query) matches. */
  of(method: string, pathLike: RegExp): Asked[] {
    return this.asked.filter((a) => a.method === method && pathLike.test(a.path.split('?')[0]));
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = undefined;
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

/** The requests of master's decisions, as the proxy saw them. */
export const APPROVE = /^\/v1\/projects\/[^/]+\/approve$/;
export const SEND = /^\/v1\/projects\/[^/]+\/send$/;
export const COMMENTS = /^\/v1\/projects\/[^/]+\/comments$/;
export const STREAM = /^\/v1\/stream$/;
