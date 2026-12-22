/**
 * The component map every page of the site renders with, so a page never imports.
 *
 * Safe during the site's server render. `src/theme/MDXComponents.tsx` is
 * `mdxComponents(MDXComponents, COMPONENTS)` with Docusaurus's original map.
 */
import type { ComponentType } from 'react';

/**
 * Returns Docusaurus's page components with the library's components added.
 *
 * @param original - Docusaurus's own map (`@theme-original/MDXComponents`).
 * @param library - The library's components by export name (`COMPONENTS`).
 * @returns A new map: every original entry, plus every library entry under its export name.
 * @throws Error naming every library name that Docusaurus's map already holds, so a library
 *   component never silently replaces one of Docusaurus's, and a name that does not start with
 *   an upper-case letter (MDX would read it as an HTML tag).
 */
export function mdxComponents(
  original: Readonly<Record<string, unknown>>,
  library: Readonly<Record<string, ComponentType<any>>>,
): Record<string, unknown> {
  const names = Object.keys(library);
  const clashes = names.filter((name) => Object.hasOwn(original, name));
  // MDX reads a name that does not start with an upper-case letter as an HTML tag.
  const lowerCase = names.filter((name) => !/^[A-Z]/.test(name));
  const problems = [
    ...(clashes.length ? [`Docusaurus already uses ${clashes.join(', ')}`] : []),
    ...(lowerCase.length ? [`${lowerCase.join(', ')} would be read as HTML tags (no upper-case first letter)`] : []),
  ];
  if (problems.length) throw new Error(`The library's components cannot join the page map: ${problems.join('; ')}.`);
  return { ...original, ...library };
}
