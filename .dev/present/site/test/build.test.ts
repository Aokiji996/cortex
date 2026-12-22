// The address of a page under the site's.
import { describe, expect, test } from 'vitest';
import { pagePath } from '../src/build';

describe('pagePath', () => {
  test('a page under the default site address', () => {
    expect(pagePath('26-12-21')).toBe('/26-12-21/');
  });

  test('a page under a given site address, with or without its trailing slash', () => {
    expect(pagePath('26-12-21', '/site/')).toBe('/site/26-12-21/');
    expect(pagePath('26-12-21', '/site')).toBe('/site/26-12-21/');
  });

  test('the page name is URI-encoded', () => {
    expect(pagePath('Fisheye 鱼眼')).toBe(`/${encodeURIComponent('Fisheye 鱼眼')}/`);
  });

  test('an empty page name is refused', () => {
    expect(() => pagePath('')).toThrow(/name/);
  });

  test('a page name holding a slash is refused, naming it', () => {
    expect(() => pagePath('a/b')).toThrow(/a\/b/);
  });
});
