/**
 * The site's Docusaurus configuration, made from a build's options.
 *
 * Node-only. `docusaurus.config.ts` is `siteConfig(optionsFromEnv(process.env))`: buildSite runs
 * Docusaurus as a child process and hands it its options through the environment. The site is a
 * folder of Markdown pages, each file one page, and a title given from outside.
 *
 * The component library names a page's files by its own addresses: the files beside the pages are
 * `talks/<name>/…` and what a build makes for them `cache/<name>/…`, both under one root folder.
 * So the folder of pages is `<root>/talks/<name>`; whoever builds a site lays it out so (the
 * export stages it, scripts/src/export.ts).
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Config } from '@docusaurus/types';
// The library's math module itself: its main entry loads the components' stylesheets, which
// the Node process that reads this configuration cannot load.
import { KATEX_OPTIONS, remarkPresent } from '@present/components/reading';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import remarkPageLinks from './markdown-links';
import { isPageFile, listPages } from './list';
import { pageSidebarItems } from './sidebar';

/** The environment variable that carries each option to the Docusaurus process. */
const ENV = {
  pages: 'PRESENT_SITE_PAGES',
  title: 'PRESENT_SITE_TITLE',
  baseUrl: 'PRESENT_SITE_BASE_URL',
  assetBase: 'PRESENT_SITE_ASSET_BASE',
} as const;

/** The resolved options one site configuration is made from. */
export interface SiteOptions {
  /** The folder of pages, absolute: `<root>/talks/<name>`; absent for a site with no page. */
  pages?: string;
  /** The site's title. */
  title: string;
  /** The address the site is served under, starting and ending in `/`. */
  baseUrl: string;
  /** The address the pages' files (`talks/`, `cache/`) are served under, ending in `/`. */
  assetBase: string;
}

/** The title of a site that is given none. */
export const DEFAULT_TITLE = 'Pages';

/**
 * Returns the environment that carries options to the Docusaurus child process.
 *
 * @param options - The resolved options.
 * @returns Only the `PRESENT_SITE_*` variables; the caller merges them into its own environment.
 */
export function envFromOptions(options: SiteOptions): Record<string, string> {
  const env: Record<string, string> = {
    [ENV.title]: options.title,
    [ENV.baseUrl]: options.baseUrl,
    [ENV.assetBase]: options.assetBase,
  };
  if (options.pages !== undefined) env[ENV.pages] = options.pages;
  return env;
}

/**
 * Reads the options back from the environment of the Docusaurus process.
 *
 * @param env - The process environment.
 * @returns The options; for a variable that is absent, its default: no page, the title `Pages`,
 *   baseUrl `/`, assetBase the baseUrl.
 * @throws Error when a given address does not start with `/`, or the folder of pages is not
 *   `<root>/talks/<name>`.
 */
export function optionsFromEnv(env: Readonly<Record<string, string | undefined>>): SiteOptions {
  // An empty variable counts as absent, as a shell's `VAR= cmd` would mean.
  const read = (name: string): string | undefined => (env[name] === '' ? undefined : env[name]);
  const baseUrl = withTrailingSlash(address(read(ENV.baseUrl) ?? '/', 'site address'));
  const assetBase = withTrailingSlash(address(read(ENV.assetBase) ?? baseUrl, 'file address'));
  const pages = read(ENV.pages);
  if (pages !== undefined) placeOf(pages);
  return {
    ...(pages === undefined ? {} : { pages: path.resolve(pages) }),
    title: read(ENV.title) ?? DEFAULT_TITLE,
    baseUrl,
    assetBase,
  };
}

/**
 * Returns where the component library finds a folder of pages: the root above it and its name.
 *
 * @throws Error naming the folder when it is not `<root>/talks/<name>`.
 */
export function placeOf(pages: string): { root: string; name: string } {
  const folder = path.resolve(pages);
  if (path.basename(path.dirname(folder)) !== 'talks') {
    throw new Error(`The folder of pages ${folder} is not <root>/talks/<name>: the component library reads a page's files by that address.`);
  }
  return { root: path.dirname(path.dirname(folder)), name: path.basename(folder) };
}

/** Returns an address unchanged, refusing one that does not start with `/`. */
function address(value: string, what: string): string {
  if (!value.startsWith('/')) throw new Error(`The ${what} ${value} does not start with /.`);
  return value;
}

/** Gives an address a trailing `/`, so `address + servedPath` is an address. */
function withTrailingSlash(value: string): string {
  return value.endsWith('/') ? value : `${value}/`;
}

/** Whether the docs plugin has a page to read. */
function hasPage(pages: string | undefined): pages is string {
  return pages !== undefined && existsSync(pages) && readdirSync(pages).some(isPageFile);
}

/**
 * Returns the Docusaurus configuration of the site for these options.
 *
 * @param options - The resolved options.
 */
export function siteConfig(options: SiteOptions): Config {
  const place = options.pages === undefined ? undefined : placeOf(options.pages);
  // Docusaurus refuses a docs plugin with no docs, and the site must still build with no page.
  const docs =
    place && hasPage(options.pages)
      ? {
          path: options.pages,
          // A page is a Markdown file right in the folder; a file deeper in it is not one.
          include: ['*.md'],
          routeBasePath: '/',
          // A page named `26-12-21` keeps its whole name as its address.
          numberPrefixParser: false,
          sidebarItemsGenerator: async ({ docs: found }: { docs: Parameters<typeof pageSidebarItems>[0] }) =>
            pageSidebarItems(found),
          // They must run before Docusaurus takes the title and the table of contents. Links to
          // files beside a page are settled before Docusaurus resolves links: one to another
          // page stays Docusaurus's to resolve, one to any other Markdown file is left as its
          // text, any other leads to the file's served address (never copied into the build).
          beforeDefaultRemarkPlugins: [
            [remarkPresent, { target: 'page', root: place.root, talk: place.name, mediaBase: options.assetBase }],
            [remarkPageLinks, { root: place.root, name: place.name, assetBase: options.assetBase, pageBase: options.baseUrl }],
          ],
          remarkPlugins: [remarkMath],
          // The library's KaTeX options, so the page typesets as the components do.
          rehypePlugins: [[rehypeKatex, KATEX_OPTIONS]],
        }
      : false;
  return {
    title: options.title,
    url: 'http://localhost',
    baseUrl: options.baseUrl,
    // A link to a page that does not exist never stops a build: the page keeps the link.
    onBrokenLinks: 'warn',
    // The faster defaults of v4 (Rspack), but the HTML minifier that keeps attribute quotes:
    // a built page keeps its attributes quoted as written (`href="…"`).
    future: { v4: true, faster: { swcHtmlMinimizer: false } },
    // Nothing is copied into a build: the pages' files are served beside the site by whoever
    // serves it.
    staticDirectories: [],
    // A `.md` page is plain Markdown, so a stray `{` is text.
    markdown: { format: 'detect' },
    presets: [
      [
        'classic',
        {
          docs,
          blog: false,
          // Resolved against the site's folder.
          theme: { customCss: './src/css/custom.css' },
        },
      ],
    ],
    themeConfig: { navbar: { title: options.title } },
    // No icon file: without this line a browser asks every site for /favicon.ico and gets a 404.
    headTags: [{ tagName: 'link', attributes: { rel: 'icon', href: 'data:,' } }],
    customFields: {
      assetBase: options.assetBase,
      // The home page's list: the docs plugin's own data holds no titles.
      pages: hasPage(options.pages) ? listPages(options.pages) : [],
    },
  };
}
