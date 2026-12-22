/**
 * Where build products live and how a talk's file is named when served.
 *
 * Node-only (reads the file system). The served URL space is the same in every server that
 * shows a talk — both previews, the local server and an export's own server:
 *
 *   talks/<talk>/<rel>   the file talks/<talk>/<rel> of the code root, as master dropped it
 *   cache/<talk>/<rel>   the build product .cache/<talk>/<rel>
 *
 * A host's assetUrl puts its base in front of a served path. Build products of one talk:
 *
 *   .cache/<talk>/index.json                     the index (CacheIndex)
 *   .cache/<talk>/diagrams/<key>-{light,dark}.svg diagram pictures
 *   .cache/<talk>/stills/<key>.png               still pictures
 *   .cache/<talk>/shown/<talks-relative path>    converted files, extension replaced
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

/** What the build made from a talk's files, written to `.cache/<talk>/index.json`. */
export interface CacheIndex {
  /**
   * Talk-relative path of an original, normalised (`./media/a.mp4` → `media/a.mp4`; a file of
   * another talk stays `../other/media/x.mp4`) → the served path of the file shown in its place.
   */
  shown: Record<string, string>;
  /** Diagram key → served paths of its light and dark pictures. */
  diagrams: Record<string, { light: string; dark: string }>;
  /** Still-picture key → served path of the picture. */
  stills: Record<string, string>;
}

/**
 * Returns the key a diagram's pictures are stored under.
 *
 * Stable across runs and machines, so an unchanged diagram is never redrawn and both builds name
 * the same picture.
 *
 * @param lang - `mermaid` or `d2`.
 * @param code - The fenced block's text, exactly as written.
 * @returns The first 16 hex digits of the SHA-256 of `<lang>\n<code>`.
 */
export function diagramKey(lang: 'mermaid' | 'd2', code: string): string {
  return shortHash(`${lang}\n${code}`);
}

/**
 * Returns the key a component call's still picture is stored under.
 *
 * @param name - The component's directive name.
 * @param attributes - The call's attributes as written; the key changes when any of them does.
 * @param content - A block's inner text exactly as written (a comparison's image lines), so two
 *   blocks with the same attributes and different content get different pictures; absent for
 *   a one-line call.
 * @returns 16 hex digits.
 */
export function stillKey(
  name: string,
  attributes: Readonly<Record<string, string>>,
  content?: string,
): string {
  const sorted = Object.keys(attributes)
    .sort()
    .map((key) => [key, attributes[key]]);
  // JSON keeps the parts apart, so no name, value or content can run into the next one.
  return shortHash(JSON.stringify([name, sorted, content ?? null]));
}

/**
 * Returns the served paths of a diagram's two pictures, whether or not they are drawn yet.
 *
 * @param talk - The talk's folder name.
 * @param key - The diagram's diagramKey.
 */
export function diagramServedPaths(talk: string, key: string): { light: string; dark: string } {
  return {
    light: `cache/${talk}/diagrams/${key}-light.svg`,
    dark: `cache/${talk}/diagrams/${key}-dark.svg`,
  };
}

/**
 * Returns the served path of a call's still picture, whether or not it is taken yet.
 *
 * @param talk - The talk's folder name.
 * @param key - The call's stillKey.
 */
export function stillServedPath(talk: string, key: string): string {
  return `cache/${talk}/stills/${key}.png`;
}

/**
 * Reads a talk's cache index.
 *
 * @param root - The code root (holds `talks/` and `.cache/`).
 * @param talk - The talk's folder name.
 * @returns The index; an empty one when the talk has not been built.
 */
export function readCacheIndex(root: string, talk: string): CacheIndex {
  const file = indexFile(root, talk);
  if (!existsSync(file)) return { shown: {}, diagrams: {}, stills: {} };
  return JSON.parse(readFileSync(file, 'utf8')) as CacheIndex;
}

/**
 * Writes a talk's cache index, replacing the one there.
 *
 * @param root - The code root.
 * @param talk - The talk's folder name.
 * @param index - The whole index.
 */
export function writeCacheIndex(root: string, talk: string, index: CacheIndex): void {
  mkdirSync(join(root, '.cache', talk), { recursive: true });
  // Keys sorted, so two builds of the same talk write the same bytes.
  writeFileSync(indexFile(root, talk), `${JSON.stringify(sortKeys(index), null, 2)}\n`);
}

/**
 * Returns the served path of the file a talk shows for one of its paths.
 *
 * @param root - The code root.
 * @param talk - The talk's folder name.
 * @param rel - The path as written in the talk, relative to the talk file
 *   (`media/garden.ply`, `../other/media/x.ply`).
 * @returns `cache/<talk>/…` when the build converted the file, else `talks/<talk>/…` resolved
 *   (a path into another talk's folder becomes `talks/<other>/…`).
 * @throws Error when rel leaves `talks/`, naming rel.
 */
export function servedPath(root: string, talk: string, rel: string): string {
  const talkDir = `talks/${talk}`;
  const resolved = posix.join(talkDir, rel);
  if (!resolved.startsWith('talks/')) throw new Error(`${rel} leaves the talks folder`);
  const shown = readCacheIndex(root, talk).shown[posix.relative(talkDir, resolved)];
  return shown ?? resolved;
}

/**
 * Whether a path names a Markdown file: one ending `.md`, `.markdown` or `.mdx`, in any letter
 * case, trailing dots, spaces, slashes or NULs not making it something else. No server ever
 * sends one, an export never carries one, and a link to one names no file of the talk.
 */
export function isMarkdownFile(path: string): boolean {
  return /\.(md|markdown|mdx)[\s./\0]*$/i.test(path);
}

function shortHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function indexFile(root: string, talk: string): string {
  return join(root, '.cache', talk, 'index.json');
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}
