// Formulas in a drawn doc and in a question's words. The renderer hands each formula on as its
// source, as text inside `span.math` (markdown.ts); here it is drawn in the browser by KaTeX, which
// builds elements and text and takes no markup from the source. A formula keeps its source as its
// text (hidden), so a comment's passage reads the source, and the drawing beside it is the page's
// own and no part of the doc's text. Browser only.
//
// A doc must never be able to take the tab down or hold it, nor lay one formula's drawing over its
// words: what a formula may cost and what it may draw is bounded (src/math-guard.ts), and a formula
// over a bound is shown as it is written, with why ("Shown as written: it uses a lap, which can put
// words out of sight"). The first MATH.first formulas of a doc are drawn at once, the rest in turns
// of MATH.turn. A tag follows its formula in the line; an inline formula wider than its line is
// shown as written once the fonts are in; one on a line of its own scrolls and says "Scroll
// sideways for the rest" while more of it lies to the right.
// A formula whose source changed since the approval (diff.ts marked words in it) is drawn as it is
// now and glows green (`df-math`); the old one is not drawn.
import katex from 'katex';
import { asWritten, judge, MATH, measure, outside, plain, settings, tooLong, updateCue, WHY } from './math-guard.ts';

export { asWritten, expansions, MATH, tooLong } from './math-guard.ts';

interface Made { box: HTMLElement | null; why: string; nodes: number }
/** What a source was drawn as: the drawing to copy, or why there is none. */
const drawn = new Map<string, Made>();
let kept = 0;

function draw(tex: string, display: boolean): Made {
  const key = (display ? 'D' : 'I') + tex;
  let made = drawn.get(key);
  if (!made) {
    made = { box: null, why: tooLong(tex), nodes: 0 };
    if (!made.why) {
      try {
        made.why = judge(tex, display);
        if (!made.why) {
          const box = document.createElement('span');
          katex.render(tex, box, settings(tex, display));
          const { depth, nodes } = measure(box);
          if (depth > MATH.depth) made.why = 'its drawing is nested too deeply to be drawn safely';
          else if (nodes > MATH.nodes) made.why = 'its drawing is too large to be drawn safely';
          else { plain(box); made.box = box; made.nodes = nodes; }
        }
      } catch (e) {
        made.why = /expansion|Too many/i.test(e instanceof Error ? e.message : '') ? 'it expands its own commands too many times' : 'it could not be read';
      }
    }
    if (drawn.size > 6000 || kept > 600_000) { drawn.clear(); kept = 0; }
    drawn.set(key, made);
    kept += made.nodes;
  }
  return made;
}

/** Shows a formula as it is written, with why: in its title, and under a formula on a line of its own. */
function written(el: HTMLElement, view: HTMLElement, tex: string, display: boolean, why: string): void {
  el.classList.add('math-bad');
  el.title = why === 'it could not be read' ? 'This formula could not be read: it is shown as it is written.' : `Shown as written: ${why}.`;
  view.textContent = asWritten(tex, display);
  if (display && why !== 'it could not be read') {
    const line = document.createElement('span');
    line.className = 'math-why';
    line.setAttribute('data-nodiff', '');
    line.textContent = `Shown as written: ${why}.`;
    view.append(line);
  }
}

function drawOne(el: HTMLElement): HTMLElement | null {
  if (el.querySelector(':scope > .math-view')) return null;
  const changed = !!el.closest('.doc-body') && !el.closest('.df-x') && !!el.querySelector('ins.df, del.df-x');   // its source changed since the approval: drawn as it is now, on green
  for (const x of changed ? el.querySelectorAll('.df-x') : []) x.remove();
  const tex = el.textContent ?? '', display = el.dataset.math === 'display';
  const src = document.createElement('span'), view = document.createElement('span'), made = draw(tex, display);
  src.className = 'math-src';
  src.textContent = tex;
  view.className = 'math-view';
  view.setAttribute('data-nodiff', '');                                // the drawing is the page's: no walk over the doc's text reads it
  if (made.box) {
    view.append(...(made.box.cloneNode(true) as HTMLElement).childNodes);
    if (display) view.addEventListener('scroll', () => updateCue(view), { passive: true });
  } else written(el, view, tex, display, made.why);
  el.replaceChildren(src, view);
  if (changed) el.classList.add('df-math');
  return made.box ? view : null;
}

/** Once the fonts are in and the drawings laid out: an inline formula wider than its line is shown as written, and a
 *  display formula with more to its right says so. */
function measureViews(views: readonly HTMLElement[]): void {
  const range = document.createRange(), wide: HTMLElement[] = [];
  for (const view of views) {
    const el = view.parentElement;
    if (!el || !view.isConnected || !view.clientWidth || el.classList.contains('math-bad')) continue;
    if (el.dataset.math === 'display') updateCue(view);
    else if (outside(view, range)) wide.push(view);
  }
  for (const view of wide) {
    const el = view.parentElement!;
    view.replaceChildren();
    written(el, view, el.firstElementChild?.textContent ?? '', false, WHY.wide);
  }
}

/** Draws every formula under `root` that is not drawn yet. One that cannot be read, or is over a bound, is shown as its
 *  source with why, and the doc around it stands. Of a doc with very many formulas the first are drawn now and the rest
 *  in turns, so the page is never held. Answers how to stop: the turns left and the looks once the fonts are in. */
export function drawMath(root: HTMLElement): () => void {
  const all = [...root.querySelectorAll<HTMLElement>('span.math[data-math]')].filter((el) => !el.querySelector(':scope > .math-view'));
  let stopped = false, timer = 0;
  // a drawing whose box changes its size (the window, the pane, the fonts) is looked at again
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
    if (!stopped && document.fonts.status === 'loaded') measureViews(entries.map((x) => x.target as HTMLElement));
  });
  const look = (views: HTMLElement[]) => {
    if (!views.length) return;
    for (const v of views) sizes?.observe(v);
    if (document.fonts.status === 'loaded') measureViews(views);
    else void document.fonts.ready.then(() => { if (!stopped) measureViews(views); });
  };
  const drawSome = (els: HTMLElement[]) => look(els.filter((el) => el.isConnected).map(drawOne).filter((v): v is HTMLElement => !!v));
  drawSome(all.slice(0, MATH.first));
  let at = MATH.first;
  const turn = (): void => {
    if (stopped || at >= all.length || !root.isConnected) return;
    drawSome(all.slice(at, at += MATH.turn));
    timer = window.setTimeout(turn, 0);
  };
  if (at < all.length) timer = window.setTimeout(turn, 0);
  return () => { stopped = true; window.clearTimeout(timer); sizes?.disconnect(); };
}
