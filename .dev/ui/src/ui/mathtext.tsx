// Words of an agent that may hold formulas (a question, its context, an option): the words set as
// text, each formula between dollar signs drawn by KaTeX (markdown.ts's mathText escapes the words
// and hands each formula on as its source; math.ts draws it).
import { useLayoutEffect, useRef } from 'preact/hooks';
import { mathText } from '../markdown.ts';
import { drawMath } from '../math.ts';

export function MathText({ text, tag = 'span', cls }: { text: string; tag?: 'span' | 'div' | 'b' | 'small'; cls?: string }) {
  const el = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!el.current) return;
    el.current.innerHTML = mathText(text);              // escaped words; a formula is its source as text until drawn
    return drawMath(el.current);
  }, [text]);
  const Tag = tag;
  return <Tag ref={el as never} class={cls ? `math-text ${cls}` : 'math-text'} />;
}
