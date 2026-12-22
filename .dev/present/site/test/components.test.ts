// The component map of every page: the library's components beside Docusaurus's own, never
// replacing one (DP-5/4).
import { describe, expect, test } from 'vitest';
import { mdxComponents } from '../src/host/components';

const Docusaurus = () => null;
const Chart = () => null;
const Splat = () => null;

describe('mdxComponents', () => {
  test('keeps every Docusaurus entry and adds every library one', () => {
    const map = mdxComponents({ a: 'a', Details: Docusaurus }, { Chart, Splat });
    expect(map).toEqual({ a: 'a', Details: Docusaurus, Chart, Splat });
  });

  test('does not change the maps it is given', () => {
    const original = { Details: Docusaurus };
    const library = { Chart };
    mdxComponents(original, library);
    expect(original).toEqual({ Details: Docusaurus });
    expect(library).toEqual({ Chart });
  });

  test('an empty library leaves Docusaurus entries alone', () => {
    expect(mdxComponents({ Details: Docusaurus }, {})).toEqual({ Details: Docusaurus });
  });

  test('refuses a library name Docusaurus already uses, naming every clash', () => {
    expect(() => mdxComponents({ Details: Docusaurus, Mermaid: Docusaurus }, { Details: Chart, Mermaid: Splat, Chart })).toThrow(
      /Details.*Mermaid|Mermaid.*Details/,
    );
  });

  test('refuses a library name that does not start with an upper-case letter', () => {
    expect(() => mdxComponents({}, { chart: Chart })).toThrow(/chart/);
  });
});
