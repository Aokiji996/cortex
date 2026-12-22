/**
 * The static server every export carries, as plain JavaScript, as its opening command.
 *
 *   node serve.mjs              # in an export folder: serves that folder at http://127.0.0.1:4321/
 *   node serve.mjs --port 8080  # another port
 *
 * It imports only Node's own modules and uses only type annotations Node can strip, so the
 * export's copy (this file with its types removed) opens wherever Node is installed. It answers
 * a request for part of a file with that part (206), which video seeking and streamed scenes
 * need. It never sends a Markdown file: a page is read when the site is built, so no server
 * needs to send its text.
 *
 * Contract: GET and HEAD on 127.0.0.1 only; a file whole (200, `Accept-Ranges: bytes`) or the
 * part a `Range` header asks for (206), 416 for a range past the end; 404 for a missing file, a
 * path leading outside the served folders, any Markdown file (`.md`, `.markdown`, `.mdx`), a
 * file whose name starts with a dot, and a folder without `index.html` (never a listing); a
 * folder without its trailing `/` redirected to it (301).
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * A Markdown file's path: the library's isMarkdownFile rule, written out here because this file
 * imports only Node's own modules.
 */
export const MARKDOWN_FILE = /\.(md|markdown|mdx)[\s./\0]*$/i;

/** One folder served under a URL prefix. */
export interface Mount {
  /** The URL prefix, starting and ending with `/` (`/talks/`, `/`). */
  prefix: string;
  /** The absolute folder the prefix maps to. */
  dir: string;
}

/** A byte range of a file, both ends included. */
export interface ByteRange {
  start: number;
  end: number;
}

/** The port an export's server listens on when none is given. */
export const EXPORT_PORT = 4321;

/** The address every server listens on: this machine only. */
export const HOST = '127.0.0.1';

/**
 * Returns the file a request path names, or undefined when it names none.
 *
 * The longest matching prefix wins. A path that decodes to anything outside its mount's folder
 * (`..`, an encoded `%2e%2e`, a backslash, a NUL) names no file, and neither does a Markdown
 * file (MARKDOWN_FILE: `.md`, `.markdown`, `.mdx`) or a file or folder whose name starts with a
 * dot (the export's mark). A path ending in `/` names that folder's `index.html`.
 *
 * @param mounts - The folders served.
 * @param urlPath - The request's path, without the query string, still URL-encoded.
 * @returns The absolute file path; it may not exist.
 */
export function resolveRequest(mounts: readonly Mount[], urlPath: string): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  if (path.includes('\0') || path.includes('\\')) return undefined;
  // `/site` names the folder of the mount `/site/`, so the server can redirect it.
  const mount = [...mounts]
    .sort((a, b) => b.prefix.length - a.prefix.length)
    .find((m) => path.startsWith(m.prefix) || `${path}/` === m.prefix);
  if (!mount) return undefined;
  const dir = resolve(mount.dir);
  const file = resolve(dir, `.${sep}${path.slice(mount.prefix.length)}`);
  if (file !== dir && !file.startsWith(dir + sep)) return undefined;
  if (MARKDOWN_FILE.test(file)) return undefined;
  if (file.slice(dir.length).split(sep).some((part) => part.startsWith('.'))) return undefined;
  return path.endsWith('/') ? join(file, 'index.html') : file;
}

/**
 * Reads a `Range` header against a file's size.
 *
 * Only the single-range form `bytes=a-b`, `bytes=a-` and `bytes=-n` is honoured; a header with
 * several ranges or another unit is ignored, and the whole file is sent.
 *
 * @param header - The request's `Range` header.
 * @param size - The file's size in bytes.
 * @returns The range to send; `'unsatisfiable'` when it starts at or past the end, or after its
 *   own end; undefined when the whole file is to be sent.
 */
export function parseRange(header: string | undefined, size: number): ByteRange | 'unsatisfiable' | undefined {
  const m = header === undefined ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return undefined;
  if (m[1] === '') {
    const last = Number(m[2]);
    if (last === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - last), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] === '' ? size - 1 : Number(m[2]);
  if (start >= size || end < start) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

/**
 * Returns the content type a file is sent with, from its extension.
 *
 * Pages, scripts, styles, data, fonts, pictures and videos get their own type; 3D files
 * (`.ply`, `.splat`, `.spz`, `.sog`, `.ksplat`, `.pcd`) and anything else are
 * `application/octet-stream`.
 *
 * @param file - The file's path.
 */
export function contentType(file: string): string {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Creates a server for a set of mounts; the caller listens.
 *
 * GET and HEAD only (anything else: 405). A file is sent whole with `Accept-Ranges: bytes`
 * (200), or the part a `Range` header asks for with `Content-Range` (206), or 416 with a
 * `Content-Range` naming the file's size when the range cannot be satisfied. A request that names
 * no file, or a file that does not exist, is 404; a folder asked for without its trailing `/` is
 * redirected to it (301), and a folder without `index.html` is 404, never a listing. Files are
 * streamed from where they are and never copied.
 *
 * @param mounts - The folders served.
 * @param options - `id`: when given, `GET /__present` answers `{"id": <id>}` as JSON, so a
 *   command can tell this server from another program on its port.
 */
export function createStaticServer(mounts: readonly Mount[], options: { id?: string } = {}): Server {
  return createServer(serveStatic(mounts, options));
}

/** Returns the request listener of createStaticServer, for a server that answers other requests itself first. */
export function serveStatic(mounts: readonly Mount[], options: { id?: string } = {}): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    try {
      answer(mounts, options.id, req, res);
    } catch {
      if (!res.headersSent) send(res, 500, 'server error');
      else res.destroy();
    }
  };
}

/**
 * Runs an export's server: serves the folder this file is in and prints its address, with the
 * port it took (any free one for `--port 0`).
 *
 * @param argv - The arguments after `node serve.mjs` (`--port <n>`).
 * @returns The listening server.
 */
export async function main(argv: readonly string[]): Promise<Server> {
  const at = argv.indexOf('--port');
  const port = at === -1 ? EXPORT_PORT : Number(argv[at + 1]);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port needs a port number, not ${argv[at + 1]}`);
  const site = dirname(fileURLToPath(import.meta.url));
  const server = createStaticServer([{ prefix: '/', dir: site }]);
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, HOST, () => done());
  });
  // The port taken, which --port 0 leaves to the system.
  const { port: taken } = server.address() as { port: number };
  console.log(`Open http://${HOST}:${taken}/ — Ctrl-C stops the server`);
  return server;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

/** Answers one request (the contract in createStaticServer). */
function answer(mounts: readonly Mount[], id: string | undefined, req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return send(res, 405, 'only GET and HEAD');
  }
  const raw = req.url ?? '/';
  const q = raw.indexOf('?');
  const urlPath = q === -1 ? raw : raw.slice(0, q);
  const query = q === -1 ? '' : raw.slice(q);
  if (id !== undefined && urlPath === '/__present') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return send(res, 200, JSON.stringify({ id }));
  }
  const file = resolveRequest(mounts, urlPath);
  const stat = file === undefined ? undefined : statSync(file, { throwIfNoEntry: false });
  if (file === undefined || stat === undefined) return send(res, 404, 'not found');
  if (stat.isDirectory()) {
    if (urlPath.endsWith('/')) return send(res, 404, 'not found');
    res.setHeader('Location', `${urlPath}/${query}`);
    return send(res, 301, 'moved');
  }
  if (!stat.isFile()) return send(res, 404, 'not found');
  res.setHeader('Accept-Ranges', 'bytes');
  const range = parseRange(req.headers.range, stat.size);
  if (range === 'unsatisfiable') {
    res.setHeader('Content-Range', `bytes */${stat.size}`);
    return send(res, 416, 'range not satisfiable');
  }
  res.setHeader('Content-Type', contentType(file));
  if (range) {
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${stat.size}`);
    res.setHeader('Content-Length', range.end - range.start + 1);
  } else {
    res.statusCode = 200;
    res.setHeader('Content-Length', stat.size);
  }
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file, range ?? {});
  // A video seek aborts the previous request; stop reading for it.
  res.once('close', () => stream.destroy());
  stream.once('error', () => res.destroy());
  stream.pipe(res);
}

/** Sends a short plain-text answer. */
function send(res: ServerResponse, status: number, text: string): void {
  res.statusCode = status;
  if (!res.hasHeader('Content-Type')) res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(text);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
