/**
 * How a page is named in a list, and the order of a list. Plain functions, safe in Node and in
 * the browser.
 */

/** One page, for the home page's list. */
export interface PageEntry {
  /** The file's name without `.md`: the page's address under the site's. */
  name: string;
  /** The `title` of its frontmatter, else its first first-level heading, else its name. */
  title: string;
}

/** Newest first: by name, the last first. A progress page is named by its date (`26-12-21`). */
export function newestFirst(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

/**
 * Returns the label of a page in a list: its name, and after it its title when it has one of its
 * own (`26-12-21 · Depth head`).
 */
export function pageLabel(name: string, title: string): string {
  return title === '' || title === name ? name : `${name} · ${title}`;
}
