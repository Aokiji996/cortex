/**
 * The pages of a folder: each Markdown file right in it is one page, named by its file name
 * without `.md`.
 *
 * Node-only.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { newestFirst, type PageEntry } from './label';

/** Whether a file name is a page's: one ending `.md`, as written. */
export function isPageFile(file: string): boolean {
  return file.endsWith('.md') && file !== '.md';
}

/**
 * Returns the title a page's text gives it.
 *
 * @param source - The page's text.
 * @returns The `title` of its frontmatter (one line, its quotes dropped), else the words of its
 *   first first-level heading outside a code block, else undefined.
 */
export function titleOf(source: string): string | undefined {
  const lines = source.split(/\r?\n/);
  let from = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
    if (end > 0) {
      for (const line of lines.slice(1, end)) {
        const title = /^title:\s*(.+?)\s*$/.exec(line)?.[1]?.replace(/^(['"])(.*)\1$/, '$2');
        if (title) return title;
      }
      from = end + 1;
    }
  }
  let fence: string | undefined;
  for (const line of lines.slice(from)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (fence === undefined) fence = mark[0];
      else if (mark[0] === fence) fence = undefined;
      continue;
    }
    if (fence !== undefined) continue;
    const heading = /^ {0,3}#\s+(.+?)\s*#*\s*$/.exec(line)?.[1];
    if (heading) return heading;
  }
  return undefined;
}

/**
 * Lists the pages of a folder.
 *
 * @param dir - The folder of pages.
 * @returns Its pages, newest first.
 */
export function listPages(dir: string): PageEntry[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isPageFile(entry.name))
    .map((entry) => {
      const name = entry.name.slice(0, -'.md'.length);
      return { name, title: titleOf(readFileSync(path.join(dir, entry.name), 'utf8')) ?? name };
    })
    .sort((a, b) => newestFirst(a.name, b.name));
}
