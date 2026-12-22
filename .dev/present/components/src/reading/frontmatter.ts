/**
 * The talk's frontmatter: the YAML block at the top, read into shared keys and style blocks.
 */
import yaml from 'js-yaml';
import type { Root } from 'mdast';
import type { Frontmatter, Warning } from './index';
import { readProject } from './project';

/** The frontmatter read, and what was wrong with it. */
export interface FrontmatterResult {
  /** `title` is '' when the talk has none. */
  frontmatter: Frontmatter;
  warnings: Warning[];
}

const NO_TITLE = 'the talk has no title: add "title:" to the frontmatter';
const SHARED_TEXT_KEYS = ['title', 'author', 'date'] as const;
const STYLE_BLOCKS = ['deck', 'docs'] as const;

/**
 * Reads the frontmatter node of a parsed talk.
 *
 * @param tree - The talk parsed with talkSyntax; its first child is the frontmatter, if any.
 * @param file - The talk file, for the warnings.
 * @returns The frontmatter; never throws on YAML master wrote wrong.
 */
export function readFrontmatter(tree: Root, file: string): FrontmatterResult {
  const node = tree.children[0];
  if (node?.type !== 'yaml') {
    return { frontmatter: { title: '' }, warnings: [{ file, line: 1, message: NO_TITLE }] };
  }
  // The YAML text starts on the line after the opening `---`.
  const firstLine = (node.position?.start.line ?? 1) + 1;
  let data: unknown;
  try {
    // The core schema makes no dates, so an unquoted `date: 2026-11-02` stays that text.
    data = yaml.load(node.value, { schema: yaml.CORE_SCHEMA });
  } catch (error) {
    const e = error as { reason?: string; message?: string; mark?: { line?: number } };
    const line = firstLine + (e.mark?.line ?? 0);
    const message = `the frontmatter is not valid YAML: ${e.reason ?? e.message}`;
    return { frontmatter: { title: '' }, warnings: [{ file, line, message }] };
  }
  if (data === null || data === undefined) data = {};
  if (typeof data !== 'object' || Array.isArray(data)) {
    const message = 'the frontmatter is not valid YAML: it must be a list of "key: value" lines';
    return { frontmatter: { title: '' }, warnings: [{ file, line: firstLine, message }] };
  }

  const read = { ...(data as Record<string, unknown>) };
  const warnings: Warning[] = [];
  const lineOfKey = (key: string): number => {
    const i = node.value.split('\n').findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
    return i < 0 ? firstLine : firstLine + i;
  };
  for (const key of SHARED_TEXT_KEYS) {
    const value = read[key];
    if (value === undefined || value === null) delete read[key];
    else if (typeof value === 'number' || typeof value === 'boolean') read[key] = String(value);
    else if (typeof value !== 'string') {
      delete read[key];
      if (key !== 'title') warnings.push({ file, line: lineOfKey(key), message: `"${key}" in the frontmatter must be text` });
    }
  }
  if (!read.title) {
    read.title = '';
    warnings.unshift({ file, line: 1, message: NO_TITLE });
  }
  if ('project' in read) {
    const project = readProject(read.project);
    if ('problem' in project) {
      delete read.project;
      warnings.push({ file, line: lineOfKey('project'), message: project.problem });
    } else read.project = project.project;
  }
  for (const key of STYLE_BLOCKS) {
    const value = read[key];
    if (value === undefined) continue;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      delete read[key];
      warnings.push({ file, line: lineOfKey(key), message: `"${key}" in the frontmatter must be a block of settings` });
    }
  }
  return { frontmatter: read as Frontmatter, warnings };
}
