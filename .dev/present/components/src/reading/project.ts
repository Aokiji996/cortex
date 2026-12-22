/**
 * The project line of a talk's frontmatter, `project: <project>` or
 * `project: <project>/<subproject>`: the group the talk manager shows the talk under. Two levels
 * at most; each an ASCII letter, digit, `-` or `_`, any of them first (`_depth` is a project).
 */
import yaml from 'js-yaml';

/** What the problems ask master to write instead. */
const PROJECT_FORMS = 'project: <project> or project: <project>/<subproject>';

/** A project and, when it has one, its subproject. */
export interface ProjectPath {
  project: string;
  subproject?: string;
}

/**
 * Returns why a project value cannot be used, or undefined when it can.
 *
 * @param value - The value as written (`_depth/data_gen`).
 * @returns The problem in plain words, ending with the forms to write
 *   (`"a/b/c" has more than two levels; write project: <project> or …`).
 */
export function projectProblem(value: string): string | undefined {
  const levels = value.split('/');
  if (value === '') return `the project is empty; write ${PROJECT_FORMS}`;
  if (levels.some((level) => level === '')) return `"${value}" has an empty level; write ${PROJECT_FORMS}`;
  if (levels.length > 2) return `"${value}" has more than two levels; write ${PROJECT_FORMS}`;
  if (levels.some((level) => !/^[A-Za-z0-9_-]+$/.test(level))) {
    return `"${value}" has a character other than ASCII letters, digits, - or _; write ${PROJECT_FORMS}`;
  }
  return undefined;
}

/** Splits a usable project value into its project and subproject. */
export function splitProject(value: string): ProjectPath {
  const [project, subproject] = value.split('/');
  return subproject === undefined ? { project } : { project, subproject };
}

/**
 * Returns the frontmatter line for a usable project value: `project: <value>`, the value quoted
 * when the frontmatter would read it as something other than that text (`2026`, `true`).
 */
export function projectLine(value: string): string {
  const read = yaml.load(value, { schema: yaml.CORE_SCHEMA });
  return read === value ? `project: ${value}` : `project: "${value}"`;
}

/**
 * Reads the project key of a frontmatter, as YAML gave it; the key is written.
 *
 * @returns The project text (a number or a true/false written there as text), or the problem in
 *   plain words naming the key.
 */
export function readProject(value: unknown): { project: string } | { problem: string } {
  if (value === null || value === '') return { problem: `"project" in the frontmatter is empty; write ${PROJECT_FORMS}` };
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
    return { problem: `"project" in the frontmatter must be text: ${PROJECT_FORMS}` };
  }
  const project = String(value);
  const problem = projectProblem(project);
  return problem ? { problem: `"project" in the frontmatter: ${problem}` } : { project };
}
