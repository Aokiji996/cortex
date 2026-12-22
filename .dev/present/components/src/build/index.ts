/**
 * The build steps a talk needs before either style is built: diagram pictures, converted scenes
 * and videos, and still pictures.
 *
 * Node-only. The `build` command runs buildTalkAssets, then the deck build, then takeStills.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import {
  diagramKey,
  diagramServedPaths,
  readCacheIndex,
  stillServedPath,
  writeCacheIndex,
  type CacheIndex,
} from '../cache';
import { hidesWhatFollows, parseTalk, talkReferences, type TalkReferences } from '../reading';
import { isVideoPath } from '../registry';
import { chromium } from 'playwright';
import { CHROME_ARGS, defaultChrome, openDiagramDrawer, type DiagramDrawer } from './diagrams';
import { convertSplat, convertVideo, PLAYABLE_CODECS, shownPath, videoCodec, videoCodecSync } from './convert';

/** Options for one talk's build steps. */
export interface AssetBuildOptions {
  /** The code root (holds `talks/` and `.cache/`). */
  root: string;
  /** The talk's folder name under `talks/`. */
  talk: string;
  /** The Chrome the hidden browser steps use. */
  chrome?: string;
  /** How long takeStills waits for one component to draw its starting view; 30000 ms. */
  timeoutMs?: number;
}

/** What one run of the build steps did. */
export interface AssetBuildReport {
  index: CacheIndex;
  /** Problems in plain words (a scene that failed to convert, a missing file). */
  problems: string[];
  /** The served path of every file this run wrote, in the order written; empty when all was there. */
  made: string[];
}

/**
 * Makes every diagram picture and converted file a talk needs, writing `.cache/<talk>/`
 * and its index.
 *
 * Skips work whose output is already there for the same input. Never throws for a problem in
 * the talk: each one is a line in the report's problems, with the talk's line number — a
 * pasted tag left open, which hides what follows it, among them.
 *
 * @param options - The talk and where it lives.
 */
export async function buildTalkAssets(options: AssetBuildOptions): Promise<AssetBuildReport> {
  const { root, talk } = options;
  const previous = readCacheIndex(root, talk);
  const index: CacheIndex = { shown: {}, diagrams: {}, stills: previous.stills };
  const problems: string[] = [];
  const made: string[] = [];
  const refs = readReferences(root, talk);
  // A pasted tag left open hides what follows it in both styles: said here as check says it.
  problems.push(...openTags(root, talk));

  let drawer: DiagramDrawer | undefined;
  try {
    for (const diagram of refs.diagrams) {
      const key = diagramKey(diagram.lang, diagram.code);
      if (index.diagrams[key]) continue;
      const served = diagramServedPaths(talk, key);
      const files = { light: servedFile(root, served.light), dark: servedFile(root, served.dark) };
      if (!existsSync(files.light) || !existsSync(files.dark)) {
        // Opened on the first diagram to draw, so an unchanged talk never starts Chrome.
        drawer ??= await openDiagramDrawer({ chrome: options.chrome });
        try {
          const light = await drawer.draw(diagram.lang, diagram.code, 'light');
          const dark = await drawer.draw(diagram.lang, diagram.code, 'dark');
          mkdirSync(join(files.light, '..'), { recursive: true });
          writeFileSync(files.light, light);
          writeFileSync(files.dark, dark);
        } catch (error) {
          problems.push(`line ${diagram.line}: the ${diagram.lang} diagram did not draw: ${messageOf(error)}`);
          continue;
        }
        made.push(served.light, served.dark);
      }
      index.diagrams[key] = served;
    }
  } finally {
    await drawer?.close();
  }

  for (const shown of shownFiles(root, talk, refs)) {
    if (shown.problem) {
      problems.push(shown.problem);
      continue;
    }
    if (!shown.kind) continue;
    let codec: string | undefined;
    try {
      if (shown.kind === 'video') codec = await videoCodec(shown.file);
    } catch (error) {
      problems.push(`line ${shown.line}: ${shown.path} could not be read as a video: ${messageOf(error)}`);
      continue;
    }
    const ext = productExtension(shown.kind, codec);
    if (!ext) continue;
    const product = shownPath(root, talk, shown.original, ext);
    if (!isFresh(product.file, shown.file)) {
      try {
        if (shown.kind === 'splat') await convertSplat(shown.file, product.file);
        else await convertVideo(shown.file, product.file);
      } catch (error) {
        problems.push(`line ${shown.line}: ${shown.path} did not convert: ${messageOf(error)}`);
        continue;
      }
      made.push(product.served);
    }
    index.shown[shown.key] = product.served;
  }

  writeCacheIndex(root, talk, index);
  return { index, problems, made };
}


/** Options for the diagram pictures of a folder of pages. */
export interface PageDiagramOptions {
  /** The root folder (holds `talks/` and `.cache/`). */
  root: string;
  /** The name of the folder of pages under `talks/`. */
  talk: string;
  /** The Chrome the hidden browser step uses. */
  chrome?: string;
}

/** What one run of buildPageDiagrams did. */
export interface PageDiagramReport {
  /** The pages read: each Markdown file right in the folder, by file name, in name order. */
  pages: string[];
  /** Problems in plain words, each naming its page and line (`26-12-21.md line 12: …`). */
  problems: string[];
  /** The served path of every picture this run wrote, in the order written. */
  made: string[];
}

/**
 * Draws the pictures of every Mermaid and D2 block of a folder of pages: each Markdown file
 * right in `talks/<talk>/` is one page that stands for itself (the reading rules' `page`). The
 * pictures go where a talk's go, `.cache/<talk>/diagrams/`, at the addresses the reading rules
 * give them. Nothing else of a talk's build is done: no file is converted, no still is taken, no
 * index is written.
 *
 * Skips a picture that is already there. Never throws for a problem in a page: each one is a
 * line in the report's problems — a pasted tag left open, which hides what follows it, among
 * them.
 *
 * @param options - The folder of pages and where it lives.
 */
export async function buildPageDiagrams(options: PageDiagramOptions): Promise<PageDiagramReport> {
  const { root, talk } = options;
  const dir = join(root, 'talks', talk);
  const pages = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
  const problems: string[] = [];
  const made: string[] = [];
  let drawer: DiagramDrawer | undefined;
  try {
    for (const name of pages) {
      const file = join(dir, name);
      const parsed = parseTalk(readFileSync(file, 'utf8'), file);
      problems.push(...parsed.warnings.filter(hidesWhatFollows).map((w) => `${name} line ${w.line}: ${w.message}`));
      for (const diagram of talkReferences(parsed).diagrams) {
        const served = diagramServedPaths(talk, diagramKey(diagram.lang, diagram.code));
        const files = { light: servedFile(root, served.light), dark: servedFile(root, served.dark) };
        if (existsSync(files.light) && existsSync(files.dark)) continue;
        try {
          // Opened on the first diagram to draw, so pages with none never start Chrome.
          drawer ??= await openDiagramDrawer({ chrome: options.chrome });
          const light = await drawer.draw(diagram.lang, diagram.code, 'light');
          const dark = await drawer.draw(diagram.lang, diagram.code, 'dark');
          mkdirSync(join(files.light, '..'), { recursive: true });
          writeFileSync(files.light, light);
          writeFileSync(files.dark, dark);
        } catch (error) {
          problems.push(`${name} line ${diagram.line}: the ${diagram.lang} diagram did not draw: ${messageOf(error)}`);
          continue;
        }
        made.push(served.light, served.dark);
      }
    }
  } finally {
    await drawer?.close();
  }
  return { pages, problems, made };
}

/** One file a call shows, as the build steps see it. */
interface ShownFile {
  /** The path as written in the talk. */
  path: string;
  line: number;
  /** Normalised against the talk, as the index's shown keys are. */
  key: string;
  /** Relative to `talks/`, as shownPath takes it. */
  original: string;
  /** Absolute. */
  file: string;
  /** What the build may convert it to; absent for a file always shown as it is. */
  kind?: 'splat' | 'video';
  /** Set when the file cannot be shown: not found, or outside the talks folder. */
  problem?: string;
}

/** The talk's pasted tags left open, each as `line <n>: <check's words>`. */
function openTags(root: string, talk: string): string[] {
  const file = join(root, 'talks', talk, 'talk.md');
  return parseTalk(readFileSync(file, 'utf8'), file)
    .warnings.filter(hidesWhatFollows)
    .map((w) => `line ${w.line}: ${w.message}`);
}

/** The talk's references, read once through the shared reading rules. */
function readReferences(root: string, talk: string): TalkReferences {
  const file = join(root, 'talks', talk, 'talk.md');
  return talkReferences(parseTalk(readFileSync(file, 'utf8'), file));
}

/**
 * The files the talk's calls show, in the talk's order: each call's `src` and the image lines of
 * a `compare`. A `view` file is not one: it may not exist until master saves a view.
 */
function shownFiles(root: string, talk: string, refs: TalkReferences): ShownFile[] {
  const blocks = refs.calls
    .filter((call) => call.name === 'compare')
    .map((call) => ({ from: call.line + 1, to: call.line + (call.content ?? '').split('\n').length }));
  const inBlock = (line: number) => blocks.some((b) => line >= b.from && line <= b.to);
  const talkDir = posix.join('talks', talk);
  const shown: ShownFile[] = [];
  for (const ref of refs.files) {
    const fromCompare = ref.call === undefined && inBlock(ref.line);
    if (ref.attribute !== 'src' && !fromCompare) continue;
    const resolved = posix.join(talkDir, ref.path);
    const base = { path: ref.path, line: ref.line, key: posix.relative(talkDir, resolved) };
    if (!resolved.startsWith('talks/')) {
      shown.push({ ...base, original: '', file: '', problem: `line ${ref.line}: ${ref.path} leaves the talks folder` });
      continue;
    }
    const original = posix.relative('talks', resolved);
    const file = join(root, ...resolved.split('/'));
    if (!existsSync(file)) {
      shown.push({ ...base, original, file, problem: `line ${ref.line}: ${ref.path} is not found` });
      continue;
    }
    const ext = posix.extname(ref.path).toLowerCase();
    const isVideo = ref.call === 'video' || (fromCompare && isVideoPath(ref.path));
    const kind = ref.call === 'splat' && ext === '.ply' ? 'splat' : isVideo ? 'video' : undefined;
    shown.push({ ...base, original, file, ...(kind ? { kind } : {}) });
  }
  return shown;
}

/** The extension of what a file is converted to; undefined for a video the browser plays. */
function productExtension(kind: 'splat' | 'video', codec?: string): string | undefined {
  if (kind === 'splat') return '.sog';
  return PLAYABLE_CODECS.includes(codec ?? '') ? undefined : '.mp4';
}

/**
 * Reveal.js's own URL settings for the still capture. Not the deck's export mode: exporting
 * shows stills, and a still is taken from the component drawing live.
 */
const CAPTURE_SETTINGS: Readonly<Record<string, string>> = {
  fragments: 'false',
  controls: 'false',
  progress: 'false',
  slideNumber: 'false',
};

/**
 * Kept off the page while stills are taken, should the deck draw them anyway: Reveal's chrome
 * over the slide, and the browser's own player bar, so a video's still is its frame alone.
 */
const CAPTURE_STYLE = `
.reveal .controls, .reveal .progress, .reveal .slide-number { display: none !important; }
[data-pp-call] video::-webkit-media-controls { display: none !important; }
`;

/** The file on disk behind a `cache/<talk>/…` served path. */
function servedFile(root: string, served: string): string {
  return join(root, '.cache', ...served.split('/').slice(1));
}

/** Whether a build product exists and is newer than its original. */
function isFresh(product: string, original: string): boolean {
  return existsSync(product) && statSync(product).mtimeMs > statSync(original).mtimeMs;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Returns the originals a build would convert but has not yet: what `check` reports as media
 * still to convert.
 *
 * @param root - The code root.
 * @param talk - The talk's folder name.
 * @returns Talk-relative paths, normalised as the index's shown keys, in the talk's order: each
 *   PLY a `splat` call shows and each video a `video` or `compare` call shows whose codec is not
 *   in PLAYABLE_CODECS, without a product newer than it; missing files are not listed.
 */
export function pendingConversions(root: string, talk: string): string[] {
  const pending: string[] = [];
  for (const shown of shownFiles(root, talk, readReferences(root, talk))) {
    if (shown.problem || !shown.kind) continue;
    let codec: string | undefined;
    try {
      if (shown.kind === 'video') codec = videoCodecSync(shown.file);
    } catch {
      // A file ffprobe cannot read is the build's problem to report, not one to convert.
      continue;
    }
    const ext = productExtension(shown.kind, codec);
    if (ext && !isFresh(shownPath(root, talk, shown.original, ext).file, shown.file)) pending.push(shown.key);
  }
  return pending;
}

/**
 * Takes the still picture of every live component of a built talk, from its starting view.
 *
 * Runs after the deck is built, in the hidden browser on the graphics card. The deck contract:
 * the deck at deckUrl answers Reveal.js's own URL settings — `?fragments=false` shows every
 * step, `controls=false`, `progress=false` and `slideNumber=false` hide the arrows, the progress
 * bar and the slide number, `#/<n>` shows slide n (0-based, `.reveal .slides > section` in
 * order) — and grants live every component of the present slide. Each component that takes a
 * still picture marks its drawing area (not its caption or buttons) with
 * `data-pp-call="<stillKey>"` and
 * `data-pp-state` = `idle` (not live) | `loading` | `ready` | `failed` (with `data-pp-reason` in
 * plain words); the picture is of that area alone.
 *
 * @param options - The talk and where it lives.
 * @param deckUrl - The address of the talk's built deck, served.
 * @returns The index with its stills, one problem per component that failed or timed out
 *   ("slide <n> (line <l>): <reason>", the line the call's figure carries, left out with its
 *   brackets when it carries none), and made.
 */
export async function takeStills(options: AssetBuildOptions, deckUrl: string): Promise<AssetBuildReport> {
  const { root, talk, timeoutMs = 30_000 } = options;
  const index = readCacheIndex(root, talk);
  const problems: string[] = [];
  const made: string[] = [];
  const browser = await chromium.launch({ executablePath: options.chrome ?? defaultChrome(), args: [...CHROME_ARGS] });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const url = new URL(deckUrl);
    // Every step shown, and none of the deck's own controls, slide number or progress bar.
    for (const [name, value] of Object.entries(CAPTURE_SETTINGS)) url.searchParams.set(name, value);
    url.hash = '#/0';
    await page.goto(url.href);
    await page.addStyleTag({ content: CAPTURE_STYLE });
    const slides = await page.locator('.reveal .slides > section').count();
    for (let n = 0; n < slides; n++) {
      await page.evaluate((hash) => (location.hash = hash), `#/${n}`);
      await page.waitForFunction(
        (n) => document.querySelectorAll('.reveal .slides > section')[n]?.classList.contains('present'),
        n,
      );
      const calls = page.locator('.reveal .slides > section.present [data-pp-call]');
      for (let i = 0; i < (await calls.count()); i++) {
        const call = calls.nth(i);
        // Slides counted from 1, as master counts them; the call's line from its figure.
        const line = await call.evaluate((el) => el.closest('[data-line]')?.getAttribute('data-line') ?? null);
        const where = `slide ${n + 1}${line ? ` (line ${line})` : ''}`;
        try {
          await call.evaluate(
            (el, timeout) =>
              new Promise<void>((resolve, reject) => {
                const done = () => ['ready', 'failed'].includes(el.getAttribute('data-pp-state') ?? '');
                if (done()) return resolve();
                const watch = new MutationObserver(() => {
                  if (!done()) return;
                  watch.disconnect();
                  resolve();
                });
                watch.observe(el, { attributes: true, attributeFilter: ['data-pp-state'] });
                setTimeout(() => {
                  watch.disconnect();
                  reject(new Error('timed out'));
                }, timeout);
              }),
            timeoutMs,
          );
        } catch {
          problems.push(`${where}: a component did not finish drawing within ${timeoutMs / 1000} s`);
          continue;
        }
        const key = (await call.getAttribute('data-pp-call')) ?? '';
        if ((await call.getAttribute('data-pp-state')) === 'failed') {
          problems.push(`${where}: ${(await call.getAttribute('data-pp-reason')) ?? 'the component failed'}`);
          continue;
        }
        const served = stillServedPath(talk, key);
        await call.screenshot({ path: servedFile(root, served) });
        index.stills[key] = served;
        made.push(served);
      }
    }
  } finally {
    await browser.close();
  }
  writeCacheIndex(root, talk, index);
  return { index, problems, made };
}
