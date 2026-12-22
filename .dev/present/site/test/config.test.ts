// The options a build hands to the Docusaurus process, and their defaults.
import { describe, expect, test } from 'vitest';
import { envFromOptions, optionsFromEnv, placeOf, siteConfig, type SiteOptions } from '../src/config';

describe('options through the environment', () => {
  test('every option survives the trip to the Docusaurus process', () => {
    const options: SiteOptions = {
      pages: '/elsewhere/root/talks/Fisheye 鱼眼',
      title: 'Fisheye: progress',
      baseUrl: '/site/',
      assetBase: '/files/',
    };
    expect(optionsFromEnv(envFromOptions(options))).toEqual(options);
  });

  test('no page when no folder is given', () => {
    const env = envFromOptions({ title: 'T', baseUrl: '/', assetBase: '/' });
    expect(Object.values(env)).not.toContain('undefined');
    expect(optionsFromEnv(env).pages).toBeUndefined();
  });

  test('only PRESENT_SITE_ variables are set', () => {
    const env = envFromOptions({ pages: '/r/talks/a', title: 'T', baseUrl: '/', assetBase: '/' });
    expect(Object.keys(env).every((k) => k.startsWith('PRESENT_SITE_'))).toBe(true);
  });
});

describe('defaults with no environment', () => {
  test('no page, the title Pages, served at /', () => {
    expect(optionsFromEnv({})).toEqual({ title: 'Pages', baseUrl: '/', assetBase: '/' });
  });

  test('the files are served under the site address unless another is given', () => {
    expect(optionsFromEnv({ PRESENT_SITE_BASE_URL: '/atlas/' }).assetBase).toBe('/atlas/');
    expect(optionsFromEnv({ PRESENT_SITE_BASE_URL: '/atlas/', PRESENT_SITE_ASSET_BASE: '/files/' }).assetBase).toBe('/files/');
  });

  test('addresses are given a trailing slash', () => {
    const o = optionsFromEnv({ PRESENT_SITE_BASE_URL: '/site', PRESENT_SITE_ASSET_BASE: '/files' });
    expect(o.baseUrl).toBe('/site/');
    expect(o.assetBase).toBe('/files/');
  });

  test('an empty variable counts as absent', () => {
    expect(optionsFromEnv({ PRESENT_SITE_TITLE: '', PRESENT_SITE_PAGES: '' })).toEqual({ title: 'Pages', baseUrl: '/', assetBase: '/' });
  });
});

describe('refused options', () => {
  test('a site address that does not start with /', () => {
    expect(() => optionsFromEnv({ PRESENT_SITE_BASE_URL: 'site/' })).toThrow(/site\//);
  });

  test('a folder of pages the library cannot address, naming it', () => {
    expect(() => optionsFromEnv({ PRESENT_SITE_PAGES: '/r/pages/atlas' })).toThrow(/\/r\/pages\/atlas.*talks\/<name>/);
    expect(placeOf('/r/talks/atlas')).toEqual({ root: '/r', name: 'atlas' });
  });
});

describe('the site as configured', () => {
  test('the title given from outside is the site\'s and its bar\'s', () => {
    const config = siteConfig({ title: 'atlas: progress', baseUrl: '/', assetBase: '/' });
    expect(config.title).toBe('atlas: progress');
    expect((config.themeConfig as { navbar: { title: string } }).navbar.title).toBe('atlas: progress');
  });

  test('a site with no page has no docs plugin and an empty list', () => {
    const config = siteConfig({ title: 'T', baseUrl: '/', assetBase: '/' });
    const [, classic] = (config.presets as [string, { docs: unknown }][])[0];
    expect(classic.docs).toBe(false);
    expect(config.customFields).toEqual({ assetBase: '/', pages: [] });
  });
});

describe('the page typesets equations as the library does', () => {
  test('an unescaped % prints no strict-mode warning, and the page holds the library\'s typeset', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { vi } = await import('vitest');
    const { typesetMath } = await import('@present/components');
    const root = mkdtempSync(join(tmpdir(), 'present-katex-'));
    try {
      mkdirSync(join(root, 'talks', 'alpha'), { recursive: true });
      writeFileSync(join(root, 'talks', 'alpha', '26-12-21.md'), '# A\n');
      const config = siteConfig({ pages: join(root, 'talks', 'alpha'), title: 'T', baseUrl: '/site/', assetBase: '/' });
      const [, classic] = (config.presets as [string, { docs: { rehypePlugins: unknown[] } }][])[0];
      const tex = '50% of a';
      const tree = {
        type: 'root',
        children: [{ type: 'element', tagName: 'code', properties: { className: ['math-inline'] }, children: [{ type: 'text', value: tex }] }],
      };
      const messages: unknown[] = [];
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        for (const entry of classic.docs.rehypePlugins) {
          const [plugin, options] = (Array.isArray(entry) ? entry : [entry]) as [(o?: unknown) => (t: unknown, f: unknown) => void, unknown];
          plugin(options)(tree, { message: (m: unknown) => messages.push(m) });
        }
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
      expect(messages).toEqual([]);
      // rehype-katex reads KaTeX's HTML with this parser; the same parse of the library's HTML.
      const { fromHtmlIsomorphic } = await import('hast-util-from-html-isomorphic');
      expect(tree.children).toEqual(fromHtmlIsomorphic(typesetMath(tex).html, { fragment: true }).children);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    // Its imports load the site's configuration and the library; on a busy machine that once took
    // over the default 5 s.
  }, 30_000);
});
