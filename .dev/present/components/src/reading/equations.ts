/**
 * The equation checks of `check`: what KaTeX cannot typeset, and dollar signs that started an
 * equation in prose.
 */
import katex from 'katex';
import type { Root } from 'mdast';
import { KATEX_OPTIONS } from '../components/math';
import type { Warning } from './index';
import type { AnyNode } from './tree';

/**
 * Checks every equation of a parsed talk.
 *
 * @param tree - The talk parsed with talkSyntax, positions intact.
 * @param file - The talk file.
 * @returns "equation cannot be typeset: <KaTeX's reason>" per failing equation, and `"$…$"
 *   became an equation; write \$ for a dollar sign` per inline equation that looks like prose.
 */
export function checkEquations(tree: Root, file: string): Warning[] {
  const warnings: Warning[] = [];
  const walk = (node: AnyNode) => {
    if (node.type === 'inlineMath' || node.type === 'math') {
      const line = node.position?.start.line ?? 1;
      const value: string = node.value;
      try {
        const options = { ...KATEX_OPTIONS, displayMode: node.type === 'math', strict: strictness(file, line, warnings) };
        quietly(() => katex.renderToString(value, options));
      } catch (error) {
        const e = error as { rawMessage?: string; message?: string };
        warnings.push({ file, line, message: `equation cannot be typeset: ${e.rawMessage ?? e.message}` });
      }
      if (node.type === 'inlineMath' && looksLikeProse(value)) {
        warnings.push({ file, line, message: `"$${value}$" became an equation; write \\$ for a dollar sign` });
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree as AnyNode);
  return warnings;
}

/** "$5 and $10" reads "5 and " between the signs: prices, not an equation. */
function looksLikeProse(text: string): boolean {
  return /^\s|\s$/.test(text) || (/^\d/.test(text) && /\s/.test(text));
}

/**
 * KaTeX's strict-mode handler for one equation: it never prints. A `%` comment running to the
 * end of the equation hides the rest of it, so it becomes a problem on the equation's line; every
 * other strict-mode remark is about LaTeX, not about what KaTeX shows, and is dropped, as the
 * library's own typesetting ignores it.
 */
function strictness(file: string, line: number, warnings: Warning[]): (code: string) => 'ignore' {
  return (code) => {
    if (code === 'commentAtEnd') {
      warnings.push({ file, line, message: 'a "%" in the equation hides the rest of it; write \\% for a percent sign' });
    }
    return 'ignore';
  };
}

/**
 * Runs fn with the console silenced. KaTeX prints by itself, whatever its strict mode, for a
 * character it has no metrics for (an emoji, still drawn in a fallback font) and for
 * `\message`, `\errmessage` and `\show`; check reports in its list and prints nothing.
 */
function quietly<T>(fn: () => T): T {
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
  const saved = methods.map((m) => console[m]);
  for (const m of methods) console[m] = () => {};
  try {
    return fn();
  } finally {
    methods.forEach((m, i) => (console[m] = saved[i]));
  }
}
