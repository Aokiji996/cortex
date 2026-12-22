/**
 * The site's sidebar: one entry per page, the newest first.
 *
 * Node-only; the docs plugin's `sidebarItemsGenerator` calls it with the docs it found.
 */
import { newestFirst, pageLabel } from './label';

/** What the sidebar needs to know of one page, as the docs plugin hands it over. */
export interface PageDoc {
  /** The page's id: its file name without `.md`. */
  id: string;
  /** The page's title (the frontmatter `title`, else its first heading). */
  title: string;
  /** The page's frontmatter: `sidebar_label`. */
  frontMatter: Readonly<Record<string, unknown>>;
}

/** One sidebar entry, in Docusaurus's sidebar item shape. */
export interface PageSidebarItem {
  type: 'doc';
  id: string;
  label: string;
}

/**
 * Returns the sidebar of the site.
 *
 * @param docs - The pages, in any order.
 * @returns One entry per page, newest first (by id, the last first), labelled by `sidebar_label`,
 *   else by pageLabel. Empty for no pages.
 */
export function pageSidebarItems(docs: readonly PageDoc[]): PageSidebarItem[] {
  return [...docs]
    .sort((a, b) => newestFirst(a.id, b.id))
    .map((doc) => {
      const label = doc.frontMatter.sidebar_label;
      return { type: 'doc', id: doc.id, label: typeof label === 'string' && label !== '' ? label : pageLabel(doc.id, doc.title) };
    });
}
