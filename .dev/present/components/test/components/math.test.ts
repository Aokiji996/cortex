// CC-13 the equation, typeset in Node.
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, test } from 'vitest';
import { typesetMath } from '../../src/components/math';
import { Math as MathComponent } from '../../src/components/Math';

describe('CC-13 the equation', () => {
  test('CC-13/1 typeset on its own line', () => {
    const r = typesetMath('\\frac{a}{b}', { display: true });
    expect(r.error).toBeUndefined();
    expect(r.html).toContain('katex-display');
    expect(r.html).toContain('mfrac');
  });

  test('CC-13/2 an equation KaTeX cannot typeset shows its message in red, never the bare TeX', () => {
    const r = typesetMath('\\frac{a}{');
    expect(r.error).toMatch(/KaTeX parse error|Expected/);
    expect(r.html).toContain('katex-error');
    expect(r.html).toContain('#cc0000');
    // The visible text is the message, not the TeX.
    const visible = r.html.replace(/<[^>]*>/g, '');
    expect(visible).toContain(r.error!.slice(0, 20));
    expect(visible.trim()).not.toBe('\\frac{a}{');
  });

  test('CC-13/3 the component shows the typeset equation, the same on the server', () => {
    const html = renderToString(createElement(MathComponent, { tex: 'x^2', display: false }));
    expect(html).toContain('class="katex"');
    expect(html).toContain(typesetMath('x^2').html);
  });
});
