// The progress pages that are merged: every `progress/<project>/<page>.md` of the main checkout's `openspec` folder of
// the project `progress` (03-present/progress), by project and, in each, newest first. A page is named by its date
// (`26-12-21.md`), so the newest is the last by name. Pure: no state, no request.
import type { TreeFile } from './types.ts';

/** The project whose merged docs hold the progress pages. */
export const PROGRESS = 'progress';

/** One merged progress page. */
export interface ProgressPage {
  /** The project it reports on: its folder's name under `progress/`. */
  project: string;
  /** Its name without `.md`: the date. */
  name: string;
  /** Its path from the `openspec` folder. */
  path: string;
  modified_at: string;
}

/** The pages of one project, newest first. */
export interface ProgressGroup { project: string; pages: ProgressPage[] }

/** The path of a page from the `openspec` folder. */
export const pagePath = (project: string, name: string): string => `progress/${project}/${name}.md`;

/** The progress pages among the files `tree` lists, by project (by name), and in each newest first. A file deeper
 *  than a project's folder, or one that is no Markdown file, is no page. */
export function progressPages(files: readonly TreeFile[]): ProgressGroup[] {
  const groups = new Map<string, ProgressPage[]>();
  for (const f of files) {
    const m = /^progress\/([^/]+)\/([^/]+)\.md$/i.exec(f.path);
    if (!m) continue;
    const list = groups.get(m[1]!) ?? [];
    list.push({ project: m[1]!, name: m[2]!, path: f.path, modified_at: f.modified_at });
    groups.set(m[1]!, list);
  }
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([project, pages]) => ({ project, pages: pages.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0)) }));
}
