// A stand-in for whoever serves a built site, for the site tests only: the built site under its
// address, and `talks/` and `cache/` of the root beside it, with part-of-file answers.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
};

export interface Served {
  origin: string;
  close(): Promise<void>;
}

/** Serves `siteDir` at `baseUrl`, and `<root>/talks`, `<root>/.cache` at `/talks/`, `/cache/`. */
export async function serveSite(siteDir: string, baseUrl: string, root: string): Promise<Served> {
  // The files first: the site's own address may be `/`, which every path starts with.
  const mounts: [string, string][] = [
    ['/talks/', join(root, 'talks')],
    ['/cache/', join(root, '.cache')],
    [baseUrl, siteDir],
  ];
  const server: Server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const mount = mounts.find(([prefix]) => url.startsWith(prefix));
    if (!mount) return void res.writeHead(404).end();
    let path = normalize(join(mount[1], url.slice(mount[0].length)));
    if (!path.startsWith(mount[1] + sep) && path !== mount[1]) return void res.writeHead(403).end();
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
    if (!existsSync(path)) {
      // Docusaurus writes `<page>/index.html` for a page, or `<page>.html`.
      if (existsSync(`${path}.html`)) path = `${path}.html`;
      else return void res.writeHead(404).end();
    }
    const size = statSync(path).size;
    const type = TYPES[extname(path)] ?? 'application/octet-stream';
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, {
        'content-type': type,
        'content-range': `bytes ${start}-${end}/${size}`,
        'content-length': end - start + 1,
        'accept-ranges': 'bytes',
      });
      createReadStream(path, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' });
    createReadStream(path).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
