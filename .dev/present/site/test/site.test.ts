// The site end to end: a folder of real pages outside the site, built by Docusaurus, served with
// the pages' files beside it, opened in the installed Chrome on the graphics card. Every
// Docusaurus run of this site is in this one file, because runs of one site share its generated
// files and test files run in parallel.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Page } from 'playwright';
import { buildPageDiagrams } from '@present/components/build';
import { buildSite, plainLines, replaceSite } from '../src/build';
import { openChrome } from './helpers/chrome';
import {
  CACHE_FILE_SIZE,
  CLIP_SIZE,
  DARK_MARK,
  DEEP_MD_TEXT,
  GALLERY,
  GALLERY_NAMES,
  LIGHT_MARK,
  NEWEST,
  OLDER,
  OLDEST,
  PROSE,
  SECRET,
  SITE_TITLE,
  UPPER_MD_TEXT,
  alphaDiagram,
  boxText,
  makeEmptyRoot,
  makeGalleryRoot,
  makePagesRoot,
  pagesOf,
  removeRoot,
  seedAlphaDiagram,
} from './helpers/fixture';
import { serveSite } from './helpers/serve';

const BUILD_TIMEOUT = 600_000;

/** Every file under a folder, as absolute paths. */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/** Path → size and modification time of every file under a folder. */
function snapshot(dir: string): Record<string, string> {
  return Object.fromEntries(walk(dir).map((f) => [f, `${statSync(f).size}:${statSync(f).mtimeMs}`]));
}

/** The built HTML of a page, or undefined when the build has no such page. */
function pageHtml(out: string, name: string): string | undefined {
  for (const f of [join(out, name, 'index.html'), join(out, `${name}.html`)]) {
    if (existsSync(f)) return readFileSync(f, 'utf8');
  }
  return undefined;
}

/** The files of a build, of any kind, whose bytes hold `needle`. */
function filesHolding(out: string, needle: string): string[] {
  return walk(out).filter((f) => readFileSync(f).includes(needle));
}

/** Which of the alpha diagram's pictures the page shows: inline or as an image. */
async function shownDiagram(page: Page): Promise<'light' | 'dark' | 'none'> {
  const { light, dark } = alphaDiagram();
  return page.evaluate(
    ({ light, dark, LIGHT_MARK, DARK_MARK }) => {
      const article = document.querySelector('article');
      if (!article) return 'none';
      const text = article.textContent ?? '';
      const srcs = Array.from(article.querySelectorAll('img')).map((i) => i.currentSrc || i.src);
      const isLight = text.includes(LIGHT_MARK) || srcs.some((s) => s.endsWith(`/${light}`));
      const isDark = text.includes(DARK_MARK) || srcs.some((s) => s.endsWith(`/${dark}`));
      if (isLight === isDark) return 'none';
      return isLight ? 'light' : 'dark';
    },
    { light, dark, LIGHT_MARK, DARK_MARK },
  );
}

/**
 * The text of every heading the selector finds, as a reader sees it: without the zero-width
 * space Docusaurus puts in each heading's hidden anchor link.
 */
async function headings(page: Page, selector: string): Promise<string[]> {
  return (await page.locator(selector).allInnerTexts()).map((t) => t.replaceAll('\u200B', '').trim());
}

/** Turns the site's light/dark switch until the page is in `theme`. */
async function switchTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  for (let i = 0; i < 3; i++) {
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) === theme) return;
    await page.locator('button[title*="mode" i]').first().click();
  }
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
}

/** The page's colours and font beside the library's, resolved in the page. */
async function look(page: Page) {
  return page.evaluate(() => {
    const resolve = (prop: 'color' | 'fontFamily', value: string) => {
      const probe = document.createElement('div');
      probe.style[prop] = value;
      document.body.appendChild(probe);
      const out = getComputedStyle(probe)[prop];
      probe.remove();
      return out;
    };
    const link = document.querySelector('article .markdown p a') as HTMLElement | null;
    return {
      pageBg: getComputedStyle(document.documentElement).backgroundColor,
      pageFg: getComputedStyle(document.documentElement).color,
      pageAccent: link ? getComputedStyle(link).color : '',
      pageFont: getComputedStyle(document.body).fontFamily,
      libBg: resolve('color', 'var(--pp-bg)'),
      libFg: resolve('color', 'var(--pp-fg)'),
      libAccent: resolve('color', 'var(--pp-accent)'),
      libFont: resolve('fontFamily', 'var(--pp-font-body)'),
    };
  });
}

/** Relative luminance of an `rgb(…)` colour, 0 (black) to 1 (white). */
function luminance(rgb: string): number {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

// Each test awaits the setup it needs inside its own body, so that with no build every test is
// seen failing on its own; each setup still runs once per file, the first time it is awaited.
const cleanups: (() => unknown)[] = [];

afterAll(async () => {
  for (const clean of cleanups.reverse()) await clean();
});

/** Runs `make` once, the first time it is awaited; later calls share its result or its error. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

/** Registers a temporary root or folder for removal after the file's tests. */
function temporary(dir: string): string {
  cleanups.push(() => removeRoot(dir));
  return dir;
}

const chrome = once(async () => {
  const browser = await openChrome();
  cleanups.push(() => browser.close());
  return browser;
});

/** The site built for the pages of alpha, titled from outside, served with their files beside it. */
const fullSite = once(async () => {
  const root = temporary(makePagesRoot());
  const pagesBefore = snapshot(join(root, 'talks'));
  const out = await buildSite({ pages: pagesOf(root), title: SITE_TITLE, outDir: join(root, 'out') });
  const served = await serveSite(out, '/', root);
  cleanups.push(() => served.close());
  return { root, out, pagesBefore, served };
});

/** The pages of alpha built with the newest page's diagram pictures in place, served. */
const diagramSite = once(async () => {
  const root = temporary(makePagesRoot());
  seedAlphaDiagram(root);
  const out = await buildSite({ pages: pagesOf(root), outDir: join(root, 'diagram-out') });
  const served = await serveSite(out, '/', root);
  cleanups.push(() => served.close());
  return { served };
});

/**
 * The gallery page — every block and every content type — with its diagram pictures made by the
 * library's step for a folder of pages, as the export makes them, and its site built and served.
 */
const gallerySite = once(async () => {
  const root = temporary(makeGalleryRoot());
  const diagrams = await buildPageDiagrams({ root, talk: 'gallery' });
  expect(diagrams.problems).toEqual([]);
  const out = await buildSite({ pages: pagesOf(root, 'gallery'), outDir: join(root, 'gallery-out') });
  const served = await serveSite(out, '/', root);
  cleanups.push(() => served.close());
  return { out, served };
});

/** Opens the gallery page. */
async function openGallery(): Promise<Page> {
  const { served } = await gallerySite();
  const page = await (await chrome()).newPage();
  await page.goto(`${served.origin}/${NEWEST}/`, { waitUntil: 'networkidle' });
  return page;
}

/**
 * Whether the first component of this name on the page has drawn, in words: `drawn`, or what is
 * missing. A live component has drawn when its drawing area reports ready; any other when its
 * drawing area holds a picture, a frame or a video that has loaded.
 */
async function drawnState(page: Page, name: string, nth = 0): Promise<string> {
  return page.evaluate(([name, nth]) => {
    const root = document.querySelectorAll(`article [data-component="${name}"]`)[nth as number];
    if (!root) return 'no root on the page';
    // A 3D viewer starts as a box with its file's name and size; Enable loads it.
    const enable = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Enable');
    if (enable) {
      enable.click();
      return 'enabled just now';
    }
    const marked = root.querySelector('[data-pp-state]') ?? (root.hasAttribute('data-pp-state') ? root : null);
    if (marked) {
      const state = marked.getAttribute('data-pp-state');
      return state === 'ready' ? 'drawn' : `state ${state} ${marked.getAttribute('data-pp-reason') ?? ''}`.trim();
    }
    const area = root.querySelector('[data-pp-content]') ?? root;
    const imgs = Array.from(area.querySelectorAll('img'));
    if (imgs.some((i) => !i.complete || i.naturalWidth === 0)) return 'a picture did not load';
    if (imgs.length || area.querySelector('svg, iframe, video, canvas')) return 'drawn';
    return 'nothing drawn';
  }, [name, nth] as const);
}

/** Whether an element holding `text` in the article is shown: not hidden, not transparent. */
async function shownText(page: Page, text: string): Promise<boolean> {
  return page.evaluate((text) => {
    const article = document.querySelector('article');
    const walker = document.createTreeWalker(article ?? document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent?.includes(text)) continue;
      for (let el = n.parentElement; el && el !== article; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      }
      return true;
    }
    return false;
  }, text);
}

/** A root and an empty folder for outputs, with nothing built. */
const scratch = once(async () => ({
  root: temporary(makePagesRoot()),
  outs: temporary(mkdtempSync(join(tmpdir(), 'present-site-out-'))),
}));

/** A build of alpha's pages and a build of a folder with no page, started together. */
const sideBuilds = once(async () => {
  const { root, outs } = await scratch();
  const emptyRoot = temporary(makeEmptyRoot());
  const [alphaOut, emptyOut] = await Promise.all([
    buildSite({ pages: pagesOf(root), outDir: join(outs, 'alpha') }),
    buildSite({ pages: pagesOf(emptyRoot), title: SITE_TITLE, outDir: join(outs, 'empty') }),
  ]);
  return { outs, alphaOut, emptyOut };
});

/** Opens a page of the fully built site, recording every request it makes. */
async function openPage(name: string): Promise<{ page: Page; requests: string[]; origin: string }> {
  const { served } = await fullSite();
  const page = await (await chrome()).newPage();
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(`${served.origin}/${name}/`, { waitUntil: 'networkidle' });
  return { page, requests, origin: served.origin };
}

describe('the site built for a folder of pages', () => {
  test('each Markdown file right in the folder becomes a page, and the folder is left as it was', async () => {
    const { root, out, pagesBefore } = await fullSite();
    expect(out).toBe(join(root, 'out'));
    for (const name of [NEWEST, OLDER, OLDEST]) expect(pageHtml(out, name), name).toBeDefined();
    expect(snapshot(join(root, 'talks'))).toEqual(pagesBefore);
    expect(walk(out).filter((f) => /\.md$/i.test(f))).toEqual([]);
  }, BUILD_TIMEOUT);

  test('braces and angle brackets in prose print as written', async () => {
    const { page } = await openPage(NEWEST);
    expect(await page.locator('article').innerText()).toContain(PROSE);
    await page.close();
  }, BUILD_TIMEOUT);

  test('a Markdown file deeper in the folder, or under another ending or letter case, is not a page', async () => {
    const { out } = await fullSite();
    expect(pageHtml(out, 'notes/deep')).toBeUndefined();
    expect(pageHtml(out, 'UPPER')).toBeUndefined();
    expect(pageHtml(out, 'notes')).toBeUndefined();
    expect(filesHolding(out, DEEP_MD_TEXT)).toEqual([]);
    expect(filesHolding(out, UPPER_MD_TEXT)).toEqual([]);
    expect(filesHolding(out, 'OTHER-ENDING-TEXT')).toEqual([]);
  }, BUILD_TIMEOUT);

  test('every page is titled by its frontmatter, else by its first heading', async () => {
    for (const [name, title] of [
      [NEWEST, 'Results of week 51'],
      [OLDER, 'Beta page'],
      [OLDEST, 'Gamma page'],
    ]) {
      const { page } = await openPage(name);
      expect(await page.locator('article h1').first().innerText()).toBe(title);
      expect(await page.locator('article h1').count(), name).toBe(1);
      expect(await page.title()).toContain(title);
      await page.close();
    }
  }, BUILD_TIMEOUT);

  test('the site is titled from outside: in every page\'s title and in the bar', async () => {
    const { page } = await openPage(NEWEST);
    expect(await page.title()).toContain(SITE_TITLE);
    expect((await page.locator('.navbar__title').innerText()).trim()).toBe(SITE_TITLE);
    await page.close();
  }, BUILD_TIMEOUT);

  test('the sidebar lists one entry per page, the newest first, by name and title or by its own label', async () => {
    const { page } = await openPage(OLDER);
    const entries = await page.locator('.theme-doc-sidebar-menu .menu__link').allInnerTexts();
    expect(entries.map((e) => e.trim())).toEqual([`${NEWEST} · Results of week 51`, `${OLDER} · Beta page`, 'Chosen label']);
    await page.close();
  }, BUILD_TIMEOUT);

  test('the home page is titled as the site and links every page, the newest first', async () => {
    const { out } = await fullSite();
    const home = readFileSync(join(out, 'index.html'), 'utf8');
    expect(home).toContain(`<h1>${SITE_TITLE}</h1>`);
    const links = [...home.matchAll(/<a[^>]*href="\/(\d\d-\d\d-\d\d)\/?"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      [NEWEST, `${NEWEST} · Results of week 51`],
      [OLDER, `${OLDER} · Beta page`],
      [OLDEST, `${OLDEST} · Gamma page`],
    ]);
  }, BUILD_TIMEOUT);

  test('no page links to a deck, and the site holds no environment check page', async () => {
    const { out } = await fullSite();
    for (const name of [NEWEST, OLDER, OLDEST]) {
      const html = pageHtml(out, name) ?? '';
      expect(html).not.toContain('present-deck-link');
      expect(html).not.toMatch(/href="[^"]*\/deck\/"/);
    }
    expect(existsSync(join(out, 'env-probe'))).toBe(false);
    expect(existsSync(join(out, 'env-probe.html'))).toBe(false);
  }, BUILD_TIMEOUT);

  test('headings keep the level they are written at, are table-of-contents entries, and a rule stays a rule', async () => {
    const { page } = await openPage(NEWEST);
    expect(await headings(page, 'article h1')).toEqual(['Results of week 51']);
    expect(await headings(page, 'article h2')).toEqual(['Depth error drops', 'Steps', 'Diagram']);
    const toc = (await page.locator('.table-of-contents a').allInnerTexts()).map((t) => t.trim());
    expect(toc).toEqual(expect.arrayContaining(['Depth error drops', 'Steps', 'Diagram']));
    expect(await page.locator('article hr').count()).toBe(1);
    await page.close();
  }, BUILD_TIMEOUT);

  test('a link to another page of the folder leads to that page', async () => {
    const { page, origin } = await openPage(NEWEST);
    await page.locator('article a', { hasText: 'last week' }).click();
    await page.waitForURL(new RegExp(`^${origin}/${OLDER}/?$`));
    await expect.poll(() => page.locator('article h1').first().innerText(), { timeout: 10_000 }).toBe('Beta page');
    await page.close();
  }, BUILD_TIMEOUT);

  test('speaker notes are in no file of the site', async () => {
    const { out } = await fullSite();
    expect(pageHtml(out, NEWEST)).toBeDefined();
    expect(filesHolding(out, SECRET)).toEqual([]);
  }, BUILD_TIMEOUT);

  test('a heading\'s settings in braces are not shown, in the text or the table of contents', async () => {
    const { page } = await openPage(NEWEST);
    expect(await page.locator('article').innerText()).not.toContain('background=#123456');
    expect(await page.locator('main').innerText()).not.toContain('background=#123456');
    expect(await page.title()).not.toContain('background=#123456');
    await page.close();
  }, BUILD_TIMEOUT);

  test('equations are typeset in the built HTML', async () => {
    const { out } = await fullSite();
    const html = pageHtml(out, NEWEST)!;
    expect(html).toMatch(/class="katex"/);
    expect(html).toContain('<math');
  }, BUILD_TIMEOUT);

  test('the equation font is local and nothing outside the server of the site is requested', async () => {
    const { page, requests, origin } = await openPage(NEWEST);
    await page.evaluate(() => document.fonts.ready);
    const loaded = await page.evaluate(() =>
      Array.from(document.fonts).some((f) => f.family.replace(/["']/g, '') === 'KaTeX_Main' && f.status === 'loaded'),
    );
    expect(loaded).toBe(true);
    expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:'))).toEqual([]);
    await page.close();
  }, BUILD_TIMEOUT);

  test('a chart called in a page draws on it', async () => {
    const { page } = await openPage(NEWEST);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 3));
    await page.locator('article .js-plotly-plot .main-svg').first().waitFor({ timeout: 60_000 });
    await page.close();
  }, BUILD_TIMEOUT);

  test('a call is given no still picture, so none is asked for', async () => {
    const { out } = await fullSite();
    expect(filesHolding(out, 'cache/alpha/stills/')).toEqual([]);
  }, BUILD_TIMEOUT);

  test('the build holds no media and no build product', async () => {
    const { out } = await fullSite();
    expect(pageHtml(out, NEWEST)).toBeDefined();
    const sizes = walk(out).map((f) => statSync(f).size);
    expect(sizes).not.toContain(CLIP_SIZE);
    expect(sizes).not.toContain(CACHE_FILE_SIZE);
    expect(walk(out).filter((f) => f.endsWith('.bin'))).toEqual([]);
  }, BUILD_TIMEOUT);

  test('an image beside the page shows', async () => {
    const { page } = await openPage(NEWEST);
    const img = page.locator('article img[alt="plot"]');
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), { timeout: 10_000 }).toBe(40);
    await page.close();
  }, BUILD_TIMEOUT);

  test('the page uses the library colours and font', async () => {
    const { page } = await openPage(NEWEST);
    await switchTheme(page, 'light');
    const l = await look(page);
    expect(l.libBg).not.toBe(l.libFg);
    expect(l.pageBg).toBe(l.libBg);
    expect(l.pageFg).toBe(l.libFg);
    expect(l.pageAccent).toBe(l.libAccent);
    expect(l.pageFont).toBe(l.libFont);
    expect(luminance(l.pageBg)).toBeGreaterThan(0.5);
    await page.close();
  }, BUILD_TIMEOUT);

  test('the switch turns the look dark, in the library colours', async () => {
    const { page } = await openPage(NEWEST);
    await switchTheme(page, 'dark');
    const d = await look(page);
    expect(luminance(d.pageBg)).toBeLessThan(0.5);
    expect(d.pageBg).toBe(d.libBg);
    expect(d.pageFg).toBe(d.libFg);
    await page.close();
  }, BUILD_TIMEOUT);
});

describe('the diagram on the page', () => {
  test('the diagram follows the site switch', async () => {
    const { served } = await diagramSite();
    const page = await (await chrome()).newPage();
    await page.goto(`${served.origin}/${NEWEST}/`, { waitUntil: 'networkidle' });
    await page.locator('article h2', { hasText: 'Diagram' }).scrollIntoViewIfNeeded();
    await switchTheme(page, 'light');
    await expect.poll(() => shownDiagram(page), { timeout: 10_000 }).toBe('light');
    await switchTheme(page, 'dark');
    await expect.poll(() => shownDiagram(page), { timeout: 10_000 }).toBe('dark');
    await switchTheme(page, 'light');
    await expect.poll(() => shownDiagram(page), { timeout: 10_000 }).toBe('light');
    await page.close();
  }, BUILD_TIMEOUT);
});

describe('every block and content type on a built page', () => {
  test('a box shows as the site\'s box, with its label', async () => {
    const page = await openGallery();
    for (const kind of GALLERY.boxes) {
      const box = page.locator(`article .theme-admonition-${kind}`);
      expect(await box.count(), kind).toBe(1);
      // The text as written: the site's style shows a box's label in capitals.
      const text = (await box.textContent()) ?? '';
      expect(text).toContain(boxText(kind));
      expect(text).toContain(GALLERY.boxLabel);
    }
    expect(await page.locator('article').innerText()).not.toMatch(/:::(note|tip|info|warning|danger)/);
    await page.close();
  }, BUILD_TIMEOUT);

  test('page-only content shows and deck-only content is absent', async () => {
    const { out } = await gallerySite();
    const page = await openGallery();
    expect(await shownText(page, GALLERY.pageOnly)).toBe(true);
    expect(pageHtml(out, NEWEST)).toBeDefined();
    expect(filesHolding(out, GALLERY.deckOnly)).toEqual([]);
    expect(await page.locator('article').innerText()).not.toMatch(/:::(docs|deck)-only/);
    await page.close();
  }, BUILD_TIMEOUT);

  test('steps show all at once', async () => {
    const page = await openGallery();
    for (const step of GALLERY.steps) expect(await shownText(page, step), step).toBe(true);
    expect(await page.locator('article .fragment').count()).toBe(0);
    await page.close();
  }, BUILD_TIMEOUT);

  test('pasted HTML renders, its picture loaded', async () => {
    const page = await openGallery();
    expect(await page.locator('article .pasted-box b').innerText()).toBe(GALLERY.pasted);
    const img = page.locator('article .pasted-box img[alt="pasted-image"]');
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
    expect(await page.locator('article').innerText()).not.toContain('<div');
    await page.close();
  }, BUILD_TIMEOUT);

  test('ordinary text such as format:chart prints as written', async () => {
    const page = await openGallery();
    expect(await page.locator('article').innerText()).toContain(GALLERY.plain);
    await page.close();
  }, BUILD_TIMEOUT);

  test('every component of the name table draws on the page, a 3D viewer once it is enabled', async () => {
    const { REGISTRY } = await import('@present/components');
    const names = [...REGISTRY.map((c) => c.name), 'image', 'diagram'];
    expect(REGISTRY.length, 'the name table holds no component').toBeGreaterThan(0);
    expect(GALLERY_NAMES).toEqual(expect.arrayContaining(names));
    const page = await openGallery();
    // A Mermaid and a D2 diagram; an image and a video comparison.
    expect(await page.locator('article [data-component="diagram"]').count()).toBe(2);
    expect(await page.locator('article [data-component="compare"]').count()).toBe(2);
    for (const name of names) {
      const roots = page.locator(`article [data-component="${name}"]`);
      const count = await roots.count();
      expect(count, name).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        await roots.nth(i).scrollIntoViewIfNeeded({ timeout: 10_000 });
        await expect.poll(() => drawnState(page, name, i), { timeout: 60_000, message: `${name} ${i + 1}` }).toBe('drawn');
      }
    }
    await page.close();
  }, BUILD_TIMEOUT);

  test('a Mermaid and a D2 diagram show on the page at the size they were drawn, not stretched to the column', async () => {
    const page = await openGallery();
    const column = await page
      .locator('article p', { hasText: GALLERY.plain })
      .evaluate((p) => p.getBoundingClientRect().width);
    const pictures = page.locator('article [data-component="diagram"] img');
    expect(await pictures.count()).toBe(2);
    for (let i = 0; i < 2; i++) {
      const picture = pictures.nth(i);
      await picture.scrollIntoViewIfNeeded();
      await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
      // The drawing's own size, as its picture's viewBox gives it.
      const { drawn, shown } = await picture.evaluate(async (img: HTMLImageElement) => {
        const svg = await (await fetch(img.currentSrc || img.src)).text();
        const box = /<svg\b[^>]*viewBox="[^"]*?([\d.]+)\s+([\d.]+)"/.exec(svg)!;
        const rect = img.getBoundingClientRect();
        return { drawn: { width: Number(box[1]), height: Number(box[2]) }, shown: { width: rect.width, height: rect.height } };
      });
      const width = Math.min(drawn.width, column);
      expect(Math.abs(shown.width - width), `diagram ${i + 1}: ${JSON.stringify({ drawn, shown, column })}`).toBeLessThanOrEqual(1);
      expect(Math.abs(shown.height - (drawn.height * width) / drawn.width), `diagram ${i + 1}`).toBeLessThanOrEqual(1);
    }
    await page.close();
  }, BUILD_TIMEOUT);

  test('the 3D viewers take the width of the text column', async () => {
    const page = await openGallery();
    const column = await page
      .locator('article p', { hasText: GALLERY.plain })
      .evaluate((p) => p.getBoundingClientRect().width);
    expect(column).toBeGreaterThan(300);
    for (const name of ['splat', 'pointcloud']) {
      const width = await page
        .locator(`article [data-component="${name}"]`)
        .first()
        .evaluate((el) => el.getBoundingClientRect().width);
      expect(Math.abs(width - column), name).toBeLessThanOrEqual(1);
    }
    await page.close();
  }, BUILD_TIMEOUT);
});

describe('other builds: links, stops, failures, builds side by side', () => {
  /** Builds alpha's pages with `more` added to the newest page; returns that page's HTML and the build. */
  async function withMore(more: string, name: string, change?: (root: string) => void): Promise<{ html: string; out: string; root: string }> {
    const root = temporary(makePagesRoot());
    const file = join(pagesOf(root), `${NEWEST}.md`);
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n${more}\n`);
    change?.(root);
    const out = await buildSite({ pages: pagesOf(root), outDir: join(root, name) });
    return { html: pageHtml(out, NEWEST) ?? '', out, root };
  }

  test('a link to a page that does not exist does not stop the build', async () => {
    const { html } = await withMore('See [nowhere](/no-such-page) and [gone](/26-01-01/).', 'dead-link-out');
    expect(html).toContain('href="/no-such-page"');
    expect(html).toContain('href="/26-01-01/"');
  }, BUILD_TIMEOUT);

  /** The docs program's own process, found by the folder it builds into; undefined once it is gone. */
  function docsProgram(outDir: string): number | undefined {
    const line = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' })
      .split('\n')
      .find((l) => l.includes(`${outDir}.building`) && l.includes('docusaurus'));
    return line ? Number(line.trim().split(/\s+/)[0]) : undefined;
  }

  /** Waits until check returns a value, polling every 50 ms for at most `ms`. */
  async function until<T>(check: () => T | undefined, what: string, ms = 60_000): Promise<T> {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
      const value = check();
      if (value !== undefined && value !== false) return value;
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  /**
   * Waits until the docs program of a build made by process `pid` is past its start: its folder
   * of generated files holds a file, which it writes only after it set up its own handling of an
   * interrupt.
   */
  const started = (pid: number) =>
    until(() => {
      const runs = join(import.meta.dirname, '..', '.docusaurus');
      return readdirSync(runs).some((name) => name.startsWith(`run-${pid}-`) && statSync(join(runs, name)).isDirectory() && readdirSync(join(runs, name)).length > 0) || undefined;
    }, 'the docs program to start');

  /** A root and an output folder holding an earlier site. */
  function rootWithEarlierSite(name: string): { root: string; outDir: string } {
    const root = temporary(makePagesRoot());
    const outDir = join(root, '.cache', name);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'before.txt'), 'the site built before');
    return { root, outDir };
  }

  /**
   * Starts a build of alpha's pages into a folder holding an earlier site, and sends the docs
   * program `signal` at once or once it is past its start.
   */
  async function interruptedBuild(when: 'at-once' | 'started', signal: NodeJS.Signals = 'SIGINT'): Promise<{ build: Promise<string>; outDir: string }> {
    const { root, outDir } = rootWithEarlierSite('interrupted-out');
    const build = buildSite({ pages: pagesOf(root), outDir });
    build.catch(() => undefined);
    // A Ctrl-C reaches the docs program as SIGINT.
    const pid = await until(() => docsProgram(outDir), 'the docs program');
    if (when === 'started') await started(process.pid);
    process.kill(pid, signal);
    return { build, outDir };
  }

  const INTERRUPTED = /stopped before it finished \(interrupted\); the site built before is left as it was\.\nFull output: /;

  test('a build interrupted (Ctrl-C) fails, and the site built before is left as it was', async () => {
    // Once running, the docs program ends itself with exit code 0 on SIGINT.
    const { build, outDir } = await interruptedBuild('started');
    await expect(build).rejects.toThrow(INTERRUPTED);
    expect(readFileSync(join(outDir, 'before.txt'), 'utf8')).toBe('the site built before');
    expect(existsSync(`${outDir}.building`)).toBe(false);
  }, BUILD_TIMEOUT);

  test('a build interrupted as it starts is said to be interrupted too, not a failure with no message', async () => {
    // Before it handles SIGINT itself, the signal ends the docs program.
    const { build, outDir } = await interruptedBuild('at-once');
    await expect(build).rejects.toThrow(INTERRUPTED);
    expect(readFileSync(join(outDir, 'before.txt'), 'utf8')).toBe('the site built before');
  }, BUILD_TIMEOUT);

  test('a docs program ended outright (out of memory) says so, not "(no message)", and the site built before is kept', async () => {
    const { build, outDir } = await interruptedBuild('started', 'SIGKILL');
    const message = await build.then(() => '', (error: Error) => error.message);
    expect(message).toMatch(/the docs program was ended by the signal SIGKILL/);
    expect(message).not.toContain('(no message)');
    expect(readFileSync(join(outDir, 'before.txt'), 'utf8')).toBe('the site built before');
  }, BUILD_TIMEOUT);

  /** Starts a build of alpha's pages in a process of its own, as a command runs one. */
  function buildInChild(root: string, outDir: string) {
    const child = spawn(process.execPath, [join(import.meta.dirname, 'helpers', 'build-in-child.mjs'), pagesOf(root), outDir], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const exited = new Promise<{ code: number | null; output: string }>((resolve) => child.once('close', (code) => resolve({ code, output })));
    return { child, exited };
  }

  for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
    test(`a build command stopped on its own (${signal}) stops its docs program too, and the site built before is kept`, async () => {
      const { root, outDir } = rootWithEarlierSite(`command-${signal}-out`);
      const { child, exited } = buildInChild(root, outDir);
      const docs = await until(() => docsProgram(outDir), 'the docs program');
      await started(child.pid!);
      child.kill(signal);
      const { code, output } = await exited;
      expect(code).toBe(1);
      expect(output).toMatch(INTERRUPTED);
      await until(() => (docsProgram(outDir) === undefined ? true : undefined), 'the docs program to stop', 10_000);
      expect(() => process.kill(docs, 0)).toThrow();
      expect(readFileSync(join(outDir, 'before.txt'), 'utf8')).toBe('the site built before');
    }, BUILD_TIMEOUT);
  }

  test('while the docs program of a build command killed outright still runs, its folder is not built into or cleared, and is taken over once it ends', async () => {
    const { root, outDir } = rootWithEarlierSite('orphan-out');
    const { child, exited } = buildInChild(root, outDir);
    const docs = await until(() => docsProgram(outDir), 'the docs program');
    await started(child.pid!);
    child.kill('SIGKILL');
    await exited;
    try {
      // The command is gone, its docs program not.
      expect(() => process.kill(docs, 0)).not.toThrow();
      await expect(buildSite({ pages: pagesOf(root), outDir })).rejects.toThrow(`Another build of the site is still writing ${outDir}`);
      // A build into another folder leaves the running program's generated files alone.
      const runs = join(import.meta.dirname, '..', '.docusaurus');
      const its = () => readdirSync(runs).filter((name) => name.startsWith(`run-${child.pid}-`));
      const before = its();
      expect(before.length).toBeGreaterThan(0);
      await buildSite({ pages: pagesOf(root), outDir: join(root, '.cache', 'beside-orphan-out') });
      expect(its()).toEqual(expect.arrayContaining(before));
    } finally {
      try {
        process.kill(docs, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    await until(() => (docsProgram(outDir) === undefined ? true : undefined), 'the docs program to end', 10_000);
    const out = await buildSite({ pages: pagesOf(root), outDir });
    expect(pageHtml(out, NEWEST)).toContain('<article');
  }, BUILD_TIMEOUT);

  test('a built site is moved into place, the site built before set aside', () => {
    const { root, outDir } = rootWithEarlierSite('swap-out');
    const built = join(root, 'built-site');
    mkdirSync(built);
    writeFileSync(join(built, 'after.txt'), 'the new site');
    replaceSite(built, outDir, `${outDir}.aside`);
    expect(readdirSync(outDir)).toEqual(['after.txt']);
    expect(readFileSync(join(`${outDir}.aside`, 'before.txt'), 'utf8')).toBe('the site built before');
  });

  test('a site that cannot be moved into place leaves the site built before where it was', () => {
    const { outDir } = rootWithEarlierSite('swap-fail-out');
    expect(() => replaceSite(join(outDir, '..', 'no-such-built-site'), outDir, `${outDir}.aside`)).toThrow();
    expect(readFileSync(join(outDir, 'before.txt'), 'utf8')).toBe('the site built before');
    expect(existsSync(`${outDir}.aside`)).toBe(false);
  });

  test('a build removes the generated files a killed build left in the site, and only those', async () => {
    const site = join(import.meta.dirname, '..', '.docusaurus');
    // A pid above the kernel's largest, so no process holds it; this test's own pid is alive.
    const dead = join(site, 'run-4194305-left-by-a-killed-build');
    const alive = join(site, `run-${process.pid}-another-build-of-this-process`);
    // A build killed as its docs program started: the program's mark written, its folder not yet.
    const lone = join(site, 'run-4194305-killed-before-its-folder.pid');
    mkdirSync(dead, { recursive: true });
    mkdirSync(alive, { recursive: true });
    writeFileSync(lone, '4194305');
    try {
      const root = temporary(makePagesRoot());
      await buildSite({ pages: pagesOf(root), outDir: join(root, '.cache', 'stale-out') });
      expect(existsSync(dead)).toBe(false);
      expect(existsSync(lone)).toBe(false);
      expect(existsSync(alive)).toBe(true);
    } finally {
      rmSync(dead, { recursive: true, force: true });
      rmSync(lone, { force: true });
      rmSync(alive, { recursive: true, force: true });
    }
  }, BUILD_TIMEOUT);

  test('a page is written whole when a package.json above the output makes .js files modules', async () => {
    const root = temporary(makePagesRoot());
    writeFileSync(join(root, 'package.json'), '{ "private": true, "type": "module" }\n');
    const out = await buildSite({ pages: pagesOf(root), outDir: join(root, '.cache', 'module-out') });
    const html = pageHtml(out, NEWEST) ?? '';
    // Otherwise the page's HTML holds Docusaurus's error box in place of the page; the browser
    // then draws the page itself and reports that it does not match.
    expect(html).not.toContain('exports is not defined');
    expect(html).toContain('<article');
    expect(existsSync(join(out, 'package.json'))).toBe(false);
  }, BUILD_TIMEOUT);

  test('a link to a Markdown file that is no page builds, the link left as its text', async () => {
    const { html, out } = await withMore('See [my notes](notes/deep.md) and [the upper](./UPPER.MD#top).', 'md-link-out');
    expect(html).toContain('my notes');
    expect(html).toContain('the upper');
    expect(html).not.toMatch(/href="[^"]*\.md(#[^"]*)?"/i);
    expect(walk(out).filter((f) => /\.md$/i.test(f))).toEqual([]);
  }, BUILD_TIMEOUT);

  test('a link to a file beside the page leads to its served address, nothing copied', async () => {
    const { html, out } = await withMore('See [the clip](media/clip.bin), [the data](./rmse.json) and [the plot](plot.png#x).', 'file-link-out');
    expect(html).toMatch(/<a[^>]*href="\/talks\/alpha\/media\/clip\.bin"[^>]*>the clip<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/talks\/alpha\/rmse\.json"[^>]*>the data<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/talks\/alpha\/plot\.png#x"[^>]*>the plot<\/a>/);
    const sizes = walk(out).map((f) => statSync(f).size);
    expect(sizes).not.toContain(CLIP_SIZE);
    expect(walk(out).filter((f) => f.endsWith('.bin'))).toEqual([]);
  }, BUILD_TIMEOUT);

  test('a missing picture shows its not-found card on the built page, even when it fails before the page wakes', async () => {
    const { out, root } = await withMore('![gone](gone.png)\n\n![gone too](/talks/alpha/gone.png)', 'missing-picture-out');
    const served = await serveSite(out, '/', root);
    cleanups.push(() => served.close());
    const page = await (await chrome()).newPage();
    await page.goto(`${served.origin}/${NEWEST}/`, { waitUntil: 'networkidle' });
    await expect
      .poll(() => page.evaluate(() => document.querySelector('article')?.textContent ?? ''), { timeout: 10_000 })
      .toContain('File not found: talks/alpha/gone.png');
    expect(await page.evaluate(() => document.querySelector('article')?.textContent ?? '')).toContain('File not found: talks/alpha/talks/alpha/gone.png');
    await page.close();
  }, BUILD_TIMEOUT);

  test('a picture or a link whose path leaves the served folders is left as written on the page: never inlined, never copied, never stopping the build', async () => {
    // Named as a Markdown file or a folder, a picture leaving them is left as written too.
    const more = '![out](../../outside.png) ![gone](../../gone.png) and [the file](../../outside.txt)\n\n![gm](../../gone.md) ![om](../../outside.md) ![up](..) ![above](../../)';
    const { html, out } = await withMore(more, 'outside-out', (root) => {
      writeFileSync(join(root, 'outside.png'), readFileSync(join(pagesOf(root), 'plot.png')));
      writeFileSync(join(root, 'outside.txt'), 'A FILE OUTSIDE THE FOLDERS');
      writeFileSync(join(root, 'outside.md'), 'A MARKDOWN FILE OUTSIDE THE FOLDERS');
    });
    expect(html).toMatch(/<img[^>]*src="\.\.\/\.\.\/outside\.png"/);
    expect(html).toMatch(/<img[^>]*src="\.\.\/\.\.\/gone\.png"/);
    expect(html).toMatch(/<a[^>]*href="\.\.\/\.\.\/outside\.txt"[^>]*>the file<\/a>/);
    expect(filesHolding(out, 'A FILE OUTSIDE THE FOLDERS')).toEqual([]);
    for (const src of ['../../gone.md', '../../outside.md', '..', '../../']) {
      expect(html).toContain(`src="${src}"`);
    }
    expect(filesHolding(out, 'A MARKDOWN FILE OUTSIDE THE FOLDERS')).toEqual([]);
    expect(filesHolding(out, Buffer.from('A MARKDOWN FILE OUTSIDE THE FOLDERS').toString('base64'))).toEqual([]);
  }, BUILD_TIMEOUT);

  test('a component whose file is a web address builds, its address as written on the page', async () => {
    const calls = [
      '::html{src="https://example.org/widget.html"}',
      '::html{src="//cdn.example.org/widget.html"}',
      '::video{src="https://example.org/clip.mp4"}',
      '::svg{src="//cdn.example.org/figure.svg"}',
      '::chart{src="https://example.org/chart.json"}',
      '::splat{src="https://example.org/scene.splat"}',
    ];
    const { html } = await withMore(calls.join('\n\n'), 'web-address-out');
    expect(html).toMatch(/<iframe[^>]*src="https:\/\/example\.org\/widget\.html"/);
    expect(html).toMatch(/<iframe[^>]*src="\/\/cdn\.example\.org\/widget\.html"/);
  }, BUILD_TIMEOUT);

  test('a style or a text box one page leaves open stops no page\'s build', async () => {
    const { html, out } = await withMore('A sentence <textarea>left open.\n\n<div><title>left open</div>\n\n<style>.left-open{}', 'open-tag-out');
    expect(html).toContain('<article');
    expect(pageHtml(out, OLDER)).toContain('<article');
  }, BUILD_TIMEOUT);

  test('a link to a file in pasted HTML leads to its served address on the page too', async () => {
    const { html } = await withMore('See <a href="plot.png#x" class="pasted" target="_blank">the pasted plot</a>.', 'pasted-link-out');
    expect(html).toMatch(/<a[^>]*href="\/talks\/alpha\/plot\.png#x"[^>]*>the pasted plot<\/a>/);
    // The tag keeps what master wrote on it, the marker gone.
    const tag = /<a[^>]*>the pasted plot<\/a>/.exec(html)?.[0] ?? '';
    expect(tag).toContain('class="pasted"');
    expect(tag).toContain('target="_blank"');
    expect(tag).not.toContain('data-present-file');
  }, BUILD_TIMEOUT);

  test('a pasted preformatted block keeps its lines and spaces on the page; a fenced code block stays the site\'s code block', async () => {
    const { html } = await withMore('<pre class="pasted-pre">&lt;a href="../beta/"&gt;\n  two   spaces</pre>\n\n```text\nfenced   block\n```', 'pre-out');
    expect(html).toMatch(/<pre class="pasted-pre">&lt;a href=&quot;\.\.\/beta\/&quot;&gt;\n {2}two {3}spaces<\/pre>/);
    // The fenced block is still the site's code block, not a bare pre.
    expect(html).toMatch(/<pre[^>]*class="[^"]*prism-code[^"]*"[^>]*>[\s\S]*fenced {3}block/);
  }, BUILD_TIMEOUT);

  test('an error printed as an object with no trace before it keeps its words, not its fields', () => {
    const output = ['[Error [ValidationError]: the only words] {', '  _original: {', "    title: 'x'", '  },', "  details: [ 'a' ]", '}', 'after'].join('\n');
    expect(plainLines(output)).toEqual(['[Error [ValidationError]: the only words]', 'after']);
  });

  test('an error printed as an object after its words are said keeps nothing of it', () => {
    const output = ['- "sidebar_position" must be a number', '[ERROR] Loading failed', '[Error [ValidationError]: "sidebar_position" must be a number] {', '  _original: {},', '}'].join('\n');
    expect(plainLines(output)).toEqual(['- "sidebar_position" must be a number', '[ERROR] Loading failed']);
    // As a real failure prints it: under the error that caused it.
    const caused = ['- "sidebar_position" must be a number', '    [cause]: [Error [ValidationError]: "sidebar_position" must be a number] {', '      _original: {},', '    }'].join('\n');
    expect(plainLines(caused)).toEqual(['- "sidebar_position" must be a number']);
  });

  test('an error printed as an object after a progress line keeps its words: only kept lines count as said', () => {
    const output = ['[INFO] Creating an optimized production build...', '[Error: production build] {', '  code: 1', '}'].join('\n');
    expect(plainLines(output)).toEqual(['[Error: production build]']);
  });

  test('a failed build says its problem in plain words, the full output in a log it names', async () => {
    const root = temporary(makePagesRoot());
    const file = join(pagesOf(root), `${OLDER}.md`);
    // A page setting Docusaurus refuses: its sidebar position must be a number.
    writeFileSync(file, readFileSync(file, 'utf8').replace('title: Beta page', 'title: Beta page\nsidebar_position: first'));
    const error = await buildSite({ pages: pagesOf(root), outDir: join(root, 'failed-out') }).then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(error).toBeInstanceOf(Error);
    const message = error?.message ?? '';
    expect(message).toContain('"sidebar_position" must be a number');
    expect(message.split('"sidebar_position" must be a number').length - 1, 'the problem is said once').toBe(1);
    expect(message, 'the page at fault is named').toContain(join('talks', 'alpha', `${OLDER}.md`));
    expect(message).not.toMatch(/^\s*at\s/m);
    expect(message).not.toMatch(/node_modules/);
    // No data printed by the program: Docusaurus prints its error as an object after the words.
    expect(message).not.toMatch(/[{[]$/m);
    expect(message).not.toMatch(/^\s*(_original|details|context|key): /m);
    const log = /(\/\S+\.log)\b/.exec(message)?.[1];
    expect(log, message).toBeDefined();
    expect(readFileSync(log as string, 'utf8')).toMatch(/^\s*at\s/m);
  }, BUILD_TIMEOUT);

  test('a folder of pages that does not exist, or that the library cannot address, is refused by name, writing nothing', async () => {
    const { root, outs } = await scratch();
    const outDir = join(outs, 'gamma');
    await expect(buildSite({ pages: pagesOf(root, 'gamma'), outDir })).rejects.toThrow(/gamma/);
    await expect(buildSite({ pages: join(root, 'talks'), outDir })).rejects.toThrow(/talks\/<name>/);
    expect(existsSync(outDir)).toBe(false);
  }, BUILD_TIMEOUT);

  test('the site builds with no pages: a home page with the title and nothing to link', async () => {
    const { emptyOut } = await sideBuilds();
    const home = readFileSync(join(emptyOut, 'index.html'), 'utf8');
    expect(home).toContain(`<h1>${SITE_TITLE}</h1>`);
    expect(home).toContain('No pages yet.');
    expect(pageHtml(emptyOut, NEWEST)).toBeUndefined();
  }, BUILD_TIMEOUT);

  test('two builds started together each hold exactly their own pages', async () => {
    const { alphaOut, emptyOut } = await sideBuilds();
    expect(pageHtml(alphaOut, NEWEST)).toBeDefined();
    expect(pageHtml(emptyOut, NEWEST)).toBeUndefined();
    expect(existsSync(join(emptyOut, 'index.html'))).toBe(true);
  }, BUILD_TIMEOUT);

  test('a second build into the same folder is refused, naming it', async () => {
    const { root, outs } = await scratch();
    const outDir = join(outs, 'same');
    const results = await Promise.allSettled([
      buildSite({ pages: pagesOf(root), outDir }),
      buildSite({ pages: pagesOf(root), outDir }),
    ]);
    const outcomes = results.map((r) => (r.status === 'fulfilled' ? 'built' : `refused: ${String(r.reason)}`)).join(' | ');
    expect(results.filter((r) => r.status === 'fulfilled'), outcomes).toHaveLength(1);
    const refused = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(String(refused?.reason)).toContain(outDir);
    expect(pageHtml(outDir, NEWEST)).toBeDefined();
  }, BUILD_TIMEOUT);

  test('two build commands that find the lock of a killed build take it over one at a time', async () => {
    const root = temporary(makePagesRoot());
    for (let round = 0; round < 4; round++) {
      const outDir = join(root, '.cache', `stale-${round}`);
      mkdirSync(join(root, '.cache'), { recursive: true });
      // A lock naming process ids above the kernel's largest: its build is gone.
      writeFileSync(`${outDir}.lock`, '4194305\n4194306');
      const runs = await Promise.all([buildInChild(root, outDir).exited, buildInChild(root, outDir).exited]);
      const outcomes = runs.map((r) => `${r.code}: ${r.output.trim()}`).join(' | ');
      expect(runs.map((r) => r.code).sort(), outcomes).toEqual([0, 1]);
      expect(runs.find((r) => r.code === 1)?.output, outcomes).toContain(`Another build of the site is still writing ${outDir}`);
      expect(pageHtml(outDir, NEWEST)).toContain('<article');
      expect(existsSync(`${outDir}.lock`)).toBe(false);
    }
  }, BUILD_TIMEOUT);
});
