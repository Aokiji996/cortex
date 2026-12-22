// The guards on what a formula may draw (items 61-63), ported from the old page's math.ts. Which
// formulas are drawn at all is decided here, before and after KaTeX draws them (src/math.ts):
//   - before: its length (MATH.chars), the expansions of commands of its own (MATH.budget), and what it
//     uses, read from KaTeX's parse once its commands are expanded (`judge`, `uses`): a formula that
//     can lay words over others or put them out of sight (a lap, a smash, a raised box, a thick bar, a
//     row moved up into another, space going back over words, a direction mark) is shown as written,
//     with why; a row moved up a little is measured on KaTeX's built drawing (`apart`);
//   - after: what KaTeX built is at most MATH.depth elements deep and MATH.nodes elements large
//     (`measure`): the browser's layout of a very deep tree is what kills a tab;
//   - drawn: a formula's colours are not taken (`plain`), what `\phantom` hides is drawn faint and
//     what `\vphantom` and `\hphantom` hide not at all; an inline formula wider than its line is shown
//     as written once the fonts are in (`outside`), and one on a line of its own scrolls and says so
//     while more of it lies to the right (`updateCue`).
// A formula is never refused for its height. One that is not drawn is shown as written and whole.
// The rules over a source's text and KaTeX's parse are plain and tested without a browser.
import katex from 'katex';

export const MATH = { chars: 4000, budget: 6000, expand: 300, depth: 200, nodes: 12000, first: 300, turn: 150 } as const;

const DEFINES = /\\(?:[egx]?def|let|futurelet|global|long|(?:re)?newcommand|providecommand)(?![a-zA-Z])/;

/** How many expansions a formula gets. One that defines no command: KaTeX's own commands expand to little. One that
 *  defines its own: so few that all of them together stay within the budget. */
export function expansions(tex: string): number {
  return DEFINES.test(tex) ? Math.max(1, Math.min(MATH.expand, Math.floor(MATH.budget / Math.max(1, tex.length)))) : MATH.expand;
}

/** Why a source is not handed to KaTeX at all; '' when it is. */
export function tooLong(tex: string): string {
  return tex.length > MATH.chars ? `it is ${tex.length.toLocaleString('en-US')} characters long, and a formula is drawn up to ${MATH.chars.toLocaleString('en-US')}` : '';
}

/** The marks that set a run of text right to left or left to right (overrides, embeddings, isolates and the bare marks):
 *  inside a formula they reverse its words, so a formula that holds one is shown as written, with each one by name. */
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const named = (tex: string): string => tex.replace(new RegExp(BIDI.source, 'g'), (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`);

/** A source as it is shown when it is not drawn: whole, however long, its direction marks by name so that none of them
 *  reverses what master reads. */
export function asWritten(tex: string, display: boolean): string {
  return display ? `$$${named(tex)}$$` : `$${named(tex)}$`;
}

/** How a formula is handed to KaTeX: trust off, so nothing in a formula makes a link, loads a picture, or sets a class,
 *  an id or a style of its own. */
export const settings = (tex: string, display: boolean) => ({ displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxExpand: expansions(tex), maxSize: 12 } as const);
type Katex = { __parse(tex: string, o: object): unknown; __renderToHTMLTree(tex: string, o: object): unknown };

const EM: Record<string, number> = { em: 1, mu: 1 / 18, ex: 0.431, pt: 0.1, px: 0.1 * 803 / 800, pc: 1.2, mm: 0.2845, cm: 2.845, in: 7.227, bp: 0.1004, dd: 0.107, cc: 1.284, nd: 0.1067, nc: 1.28, sp: 0.1 / 65536 };
/** KaTeX's text sizes, \tiny to \Huge, against the normal size; and the styles a formula can be set in. */
const SIZES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.44, 1.728, 2.074, 2.488];
const STYLES: Record<string, number> = { display: 1, text: 1, script: 0.7, scriptscript: 0.5 };
/** Up to this much space, in the size of the smallest letters of its row, may go back in one row (\int\!\!\int goes back a
 *  third of an em); a rule or a fraction bar up to this thick is a line; a row may move up by at most this much. */
export const MOVES = { back: 0.35, line: 0.15, row: 0.5 } as const;
export const WHY = {
  lap: 'it uses a lap, which can put words out of sight',
  smash: 'it uses a smash, which lets it overlap the lines above or below',
  vertical: 'it moves words up or down',
  rows: 'it moves a row up into another',
  bar: 'it draws a bar that can cover words',
  back: 'it moves words back over others',
  rtl: 'it holds a right-to-left mark, which reverses its words',
  wide: 'it is wider than its line',
} as const;

/** KaTeX's own commands that set their signs with a step back, a lap or a raised box between signs of their own (≔ is a
 *  colon and an equals sign pulled together, ⟦ two brackets, \TeX three letters): what they move overlaps nothing but
 *  themselves. KaTeX's parse keeps no trace of where a step back came from (only letters and groups carry a place in the
 *  source), so for the decision each is read as the plain sign it draws; the drawing is KaTeX's own. A command the
 *  author defines again under one of these names is the author's, and read as written. */
export const OWN: Readonly<Record<string, string>> = {
  ...Object.fromEntries(['\\dblcolon', '\\coloneqq', '\\Coloneqq', '\\coloneq', '\\Coloneq', '\\eqqcolon', '\\Eqqcolon', '\\eqcolon', '\\Eqcolon', '\\colonapprox', '\\Colonapprox',
    '\\colonsim', '\\Colonsim', '\\simcolon', '\\simcoloncolon', '\\approxcolon', '\\approxcoloncolon', '\u2258'].map((c) => [c, '\\mathrel{=}'])),
  '\\colon': '\\mathpunct{:}', '\u203c': '\\mathclose{!!}', '\\minuso': '\\mathbin{-}',
  '\\llbracket': '\\mathopen{[}', '\\rrbracket': '\\mathclose{]}', '\\lBrace': '\\mathopen{\\{}', '\\rBrace': '\\mathclose{\\}}',
  '\\TeX': '\\textrm{TeX}', '\\LaTeX': '\\textrm{LaTeX}', '\\KaTeX': '\\textrm{KaTeX}', '\\dddot': '{\\overset{...}{#1}}', '\\ddddot': '{\\overset{....}{#1}}',
};

type Size = { number: number; unit: string } | null | undefined;
interface Node { type?: string; [k: string]: unknown }
const only = (n: unknown): Node[] => { const o = n as Node | undefined; return o?.type === 'ordgroup' && Array.isArray(o.body) ? o.body as Node[] : o ? [o] : []; };
/** The lap KaTeX itself sets a struck-through sign with: the slash of \not (\neq, \not\in, ...) and of \notin. */
const struck = (n: Node): boolean => {
  const body = only(n.body);
  return body.some((x) => x.type !== 'kern') && body.every((x) => (x.type === 'atom' && x.text === '\\@not') || (x.type === 'textord' && x.mode === 'math' && x.text === '/') || (x.type === 'kern' && ((x.dimension as Size)?.number ?? 0) >= 0));
};
/** \hphantom, which KaTeX makes as a smash of a phantom: nothing of it is drawn but its width. */
const hidden = (n: Node): boolean => { const body = only(n.body); return body.length > 0 && body.every((x) => x.type === 'phantom'); };
/** A character that takes no room: a format or direction mark, a joiner, a combining mark, a space, a blank letter. */
const NOWIDTH = /^[\p{Cf}\p{Cc}\p{Z}\p{M}\s\u115f\u1160\u3164\uffa0\u2800]*$/u;
/** Letters KaTeX has its own sizes for: Latin, Greek, the signs of its math fonts. A row moved up is drawn only when every
 *  letter in the formula is one of these, since KaTeX's sizes of any other letter are a guess. */
const SIZED = /^[\u0000-\u024f\u02b0-\u02ff\u0370-\u03ff\u2000-\u206f\u2100-\u23ff\u25a0-\u26ff\u27c0-\u27ff\u2900-\u2aff\u{1d400}-\u{1d7ff}]*$/u;

/** KaTeX's narrowest sign is 0.21 em wide (a Fraktur quote; a sans-serif i is 0.24), measured from its fonts: each sign
 *  drawn moves what follows on by at least this much. And the thin space KaTeX puts between a word and a \left( after it. */
const NARROW = 0.2, THIN = 3 / 18;

/** Where the walk stands in one row of the formula (a row of an environment, or a line):
 *  - back: how much space went back in the row, all told, and min: the size of its smallest letters;
 *  - reach: how much more space may go back before what follows reaches the row's last word (none: no end);
 *  - due: how much space went back that what follows has not yet made up: a word drawn now would be pulled over what is
 *    before it by that much;
 *  - last: what was drawn last, and stepped: whether space went back since. */
interface Row { back: number; min: number; reach: number; due: number; last: '' | 'word' | 'other'; stepped: boolean }
interface At { seen: boolean; size: number; style: number; word: boolean; tight: boolean; row: Row; letters: boolean }
const row = (from?: Row): Row => ({ back: 0, min: Infinity, reach: from?.reach ?? Infinity, due: from?.due ?? 0, last: from?.last ?? '', stepped: from?.stepped ?? false });
/** Where a walk stands after one of several rows or branches, any of which may be the one drawn: the worst of each. */
const worst = (start: Row, ends: Row[]): Row => ends.length ? {
  back: Math.max(...ends.map((r) => r.back)), min: Math.min(...ends.map((r) => r.min)), reach: Math.min(...ends.map((r) => r.reach)), due: Math.max(...ends.map((r) => r.due)),
  last: ends.some((r) => r.last === 'word') ? 'word' : ends.some((r) => r.last) ? 'other' : start.last, stepped: ends.some((r) => r.stepped),
} : start;

/** A length as KaTeX sets it, in normal-size em: an absolute one (pt, mm) keeps its size; em and ex grow and shrink with an
 *  explicit size (in the font KaTeX picks for it, whose em is wider at small sizes), mu with the style too. */
const quad = (f: number): number => (f >= 0.9 ? 1 : f >= 0.7 ? 1.171 : 1.472);
function length(d: Size, at: At): number {
  if (!d) return 0;
  const n = d.number * (EM[d.unit] ?? 1);
  if (d.unit === 'mu') { const f = at.size * at.style; return n * f * quad(f); }
  if (d.unit === 'em' || d.unit === 'ex') return n * at.size * quad(at.size);
  return n;
}

/** Why a formula is shown as written for what it uses, or '' when it is drawn. Read from what KaTeX makes of the source
 *  once its commands are expanded, every node and text mode too, so neither fonts nor layout decide it. Shown as
 *  written: a lap (but the slash of a struck-through sign); a smash; a raised or lowered box; a rule thicker than a line
 *  both ways, or one of negative size; a fraction bar thicker than a line, or a negative one; rows squeezed (arraystretch
 *  under a half), a row moved up on a line of its own, more than MOVES.row em or past a line drawn between rows; a
 *  direction mark; and space going back
 *  - before the formula's first letter (a character of no width and a rule thinner than a line are none);
 *  - that reaches a word: a word (text, or a font group of two letters or more) right after it, or more of it after a word
 *    than the signs drawn since could make up (each moves on at least NARROW em), but the thin space KaTeX puts between a
 *    word and a \left( after it;
 *  - more than MOVES.back em in one row of an environment or one line, in the size of the smallest letters of that row.
 *  A row moved up within the bound is marked in `found.gaps`: the drawing decides it (`apart`). */
export function uses(tree: unknown, found: { gaps: boolean } = { gaps: false }): string {
  const glyph = (n: Node): string | null => (typeof n.text === 'string' && n.type !== 'spacing' ? n.text : n.type === 'op' && typeof n.name === 'string' ? n.name : n.type === 'verb' && typeof n.body === 'string' ? n.body : null);
  const count = (n: unknown): number => {
    if (Array.isArray(n)) return n.reduce((k: number, x) => k + count(x), 0);
    if (!n || typeof n !== 'object') return 0;
    const g = glyph(n as Node);
    return (g !== null && !NOWIDTH.test(g) ? 1 : 0) + Object.entries(n).reduce((k, [key, v]) => k + (key !== 'loc' && typeof v === 'object' ? count(v) : 0), 0);
  };
  const scale = (at: At): number => at.size * at.style;
  const over = (at: At): boolean => at.row.back > MOVES.back * Math.min(at.row.min, scale(at)) + 1e-9;
  /** Space that went back past the row's last word, once nothing more can make up for it. */
  const settle = (at: At): string => (at.row.reach < -1e-9 ? WHY.back : '');
  /** Something drawn with width, at least `wide` em: the formula has begun; a word drawn while space that went back is not
   *  made up is shown as written, and so is space that went back past a word. */
  const ink = (at: At, word: boolean, wide: number, delimiter = false): string => {
    const r = at.row;
    if (word && r.due > 1e-9) return WHY.back;
    if (delimiter && r.last === 'word' && r.stepped && !at.tight) r.reach += THIN * scale(at);
    const why = settle(at);
    if (why) return why;
    at.seen = true;
    if (word) { r.reach = 0; r.due = 0; } else { r.reach += wide; r.due = Math.max(0, r.due - wide); }
    r.last = word ? 'word' : 'other'; r.stepped = false;
    r.min = Math.min(r.min, scale(at));
    return over(at) ? WHY.back : '';
  };
  const walk = (n: unknown, at: At): string => {
    if (Array.isArray(n)) { for (const x of n) { const why = walk(x, at); if (why) return why; } return ''; }
    if (!n || typeof n !== 'object') return '';
    const node = n as Node;
    switch (node.type) {
      case 'htmlmathml': return walk(node.html, at);                       // what is drawn; the MathML beside it is out of sight
      case 'mathchoice': {                                                 // one of the four is drawn: the worst counts
        const start = at.row, seen = at.seen, ends: Row[] = [];
        let all = true;
        for (const k of ['display', 'text', 'script', 'scriptscript']) {
          at.row = { ...start }; at.seen = seen;
          const why = walk(node[k], at);
          if (why) return why;
          ends.push(at.row); all &&= at.seen;
        }
        at.row = worst(start, ends); at.seen = all;
        return '';
      }
      case 'lap': return struck(node) ? '' : WHY.lap;                    // a slash of no width: the formula does not start with it
      case 'smash': if (!hidden(node)) return WHY.smash; break;
      case 'raisebox': return WHY.vertical;
      case 'cr': {                                                         // a line break: a new line, with a budget of its own
        if (length(node.size as Size, at) < 0) return WHY.rows;
        if (node.newLine) { const why = settle(at); if (why) return why; at.row = row(); at.seen = false; }
        return '';
      }
      case 'array': {                                                      // each row has a budget of its own
        if (typeof node.arraystretch === 'number' && node.arraystretch < 0.5) return WHY.rows;
        const lines = (node.hLinesBeforeRow as unknown[][] | undefined)?.some((h) => h.length) ?? false;
        for (const g of (node.rowGaps as Size[] | undefined) ?? []) {
          const d = length(g, at);
          if (d < 0) { if (-d > MOVES.row + 1e-9 || lines) return WHY.rows; found.gaps = true; }
        }
        const outer = at.row, seen = at.seen, ends: Row[] = [];
        let any = false;
        for (const [r, cells] of ((node.body as unknown[][] | undefined) ?? []).entries()) {
          at.row = row(outer); at.seen = seen;
          const why = walk(cells, at) || walk((node.tags as unknown[] | undefined)?.[r], at) || settle(at);
          if (why) return why;
          ends.push(at.row); any ||= at.seen;
        }
        const end = worst(outer, ends);
        at.row = { ...end, back: outer.back + (ends.length ? end.back : 0), min: Math.min(outer.min, end.min) };
        at.seen = seen || any;
        return over(at) ? WHY.back : '';
      }
      case 'rule': {
        const w = length(node.width as Size, at), h = length(node.height as Size, at);
        if (w < 0 || h < 0 || (w > MOVES.line && h > MOVES.line)) return WHY.bar;
        return w >= MOVES.line ? ink(at, false, w) : '';                  // a rule thinner than a line is not the formula's first letter
      }
      case 'genfrac': {
        const bar = length(node.barSize as Size, at);
        if (bar < 0 || bar > MOVES.line) return WHY.bar;
        break;
      }
      case 'kern': {
        const d = length(node.dimension as Size, at), r = at.row;
        if (d < 0) {
          if (!at.seen) return WHY.back;
          r.back -= d; r.reach += d; r.due -= d; r.stepped = true;
          if (over(at)) return WHY.back;
        } else { r.reach += d; r.due = Math.max(0, r.due - d); }
        return '';
      }
      case 'sizing': case 'styling': {
        const size = at.size, style = at.style, tight = at.tight;
        if (node.type === 'sizing') { at.size = SIZES[(node.size as number) - 1] ?? 1; at.style = 1; }
        else { at.style = STYLES[node.style as string] ?? 1; at.tight = at.style < 1; }
        const why = walk(node.body, at);
        at.size = size; at.style = style; at.tight = tight;
        return why;
      }
      case 'vphantom': {                                                  // of no width and not drawn: its letters are not where anything is,
        const { seen } = at, outer = at.row;                              // so what is in it is read as a row of its own, and the row
        at.row = row();                                                   // around it goes on as if it were not there
        const why = walk(node.body, at);
        at.row = outer; at.seen = seen;
        return why;
      }
      case 'font': case 'operatorname': {                                 // a word, in any font, when it has two letters or more
        if (at.word || (node.type === 'font' && count(node.body) < 2)) break;
        at.word = true;
        const why = walk(node.body, at);
        at.word = false;
        return why;
      }
      case 'leftright': if (node.left !== '.') { const why = ink(at, false, NARROW * scale(at), true); if (why) return why; } break;
      case 'delimsizing': case 'middle': if (node.delim !== '.') { const why = ink(at, false, NARROW * scale(at)); if (why) return why; } break;
      case 'sqrt': { const why = ink(at, false, NARROW * scale(at)); if (why) return why; break; }
    }
    const g = glyph(node);
    if (g !== null) {
      if (BIDI.test(g)) return WHY.rtl;
      if (!SIZED.test(g)) at.letters = true;
      if (!NOWIDTH.test(g)) { const why = ink(at, at.word || node.mode === 'text', SIZED.test(g) ? NARROW * scale(at) : 0); if (why) return why; }
    }
    const parts = node.type === 'supsub' ? ['sup', 'sub'] : node.type === 'genfrac' ? ['numer', 'denom'] : [];
    for (const [k, v] of Object.entries(node)) {
      if (k === 'loc' || typeof v !== 'object') continue;
      const tight = at.tight;
      if (parts.includes(k)) at.tight = true;
      const why = walk(v, at);
      at.tight = tight;
      if (why) return why;
    }
    return '';
  };
  const at: At = { seen: false, size: 1, style: 1, word: false, tight: false, row: row(), letters: false };
  const why = walk(tree, at) || settle(at);
  if (!why && found.gaps && at.letters) return WHY.rows;                 // a row moved up with letters KaTeX has no sizes for
  return why;
}

interface Box { classes?: string[]; children?: Box[]; style?: Record<string, string | undefined>; height?: number; depth?: number }
const ems = (v: string | undefined): number => (v && /em$/.test(v) ? parseFloat(v) : NaN);
/** Whether, by KaTeX's own sizes of what each row holds, every row of every table in a drawing lies below the one before
 *  it: no row reaches into the next, and none is moved above another. Read from KaTeX's built drawing, where each cell is
 *  placed on its row's line and keeps the sizes of what it holds. A table whose rows hold different numbers of cells, or
 *  that is built in another way, is not vouched for. */
export function apart(tree: unknown): boolean {
  const tables: Box[] = [];
  const find = (b: Box): void => { if (b.classes?.includes('mtable')) tables.push(b); for (const c of b.children ?? []) find(c); };
  find(tree as Box);
  return tables.every((table) => {
    const cols = (table.children ?? []).filter((c) => c.classes?.some((k) => k.startsWith('col-align-')));
    const cells = cols.map((col) => {
      let list: Box | undefined;
      const vlist = (b: Box): void => { if (list) return; if (b.classes?.includes('vlist')) { list = b; return; } for (const c of b.children ?? []) vlist(c); };
      vlist(col);
      return (list?.children ?? []).map((wrap) => {
        const [strut, cell] = wrap.children ?? [];
        const line = -(ems(wrap.style?.top) + ems(strut?.style?.height));
        if (!cell || !Number.isFinite(line) || !strut?.classes?.includes('pstrut')) return undefined;
        const inside = cell.children?.length ? cell.children : [cell];
        const up = Math.max(...inside.map((x) => x.height ?? 0)), down = Math.max(...inside.map((x) => x.depth ?? 0));
        return up + down > 0 ? { top: line + up, bottom: line - down } : null;
      });
    });
    if (!cells.length || cells.some((c) => c.length !== cells[0]!.length || c.includes(undefined))) return false;
    let bottom = Infinity;
    for (let r = 0; r < cells[0]!.length; r++) {
      let top = -Infinity, low = Infinity;
      for (const c of cells) { const x = c[r]; if (x) { top = Math.max(top, x.top); low = Math.min(low, x.bottom); } }
      if (low === Infinity) continue;                                      // a row with nothing in it
      if (top > bottom + 1e-6) return false;
      bottom = low;
    }
    return true;
  });
}

/** Why a formula is shown as written for what it uses, or '' when it is drawn: `uses` on KaTeX's parse of it (its own
 *  commands of OWN read as the signs they draw), and for a row moved up within the bound, `apart` on its drawing. Throws
 *  what KaTeX throws for a source it cannot read. */
export function judge(tex: string, display: boolean): string {
  if (BIDI.test(tex)) return WHY.rtl;
  const how = settings(tex, display), found = { gaps: false };
  const why = uses((katex as unknown as Katex).__parse(tex, { ...how, macros: { ...OWN } }), found);
  if (why || !found.gaps) return why;
  return apart((katex as unknown as Katex).__renderToHTMLTree(tex, how)) ? '' : WHY.rows;
}

/** How deep and how large a built formula is; stops counting once it is over either bound. */
export function measure(root: Element): { depth: number; nodes: number } {
  let depth = 0, nodes = 0;
  const walk = (el: Element, d: number): void => {
    if (d > depth) depth = d;
    if (++nodes > MATH.nodes || d > MATH.depth) return;
    for (let c = el.firstElementChild; c && nodes <= MATH.nodes && depth <= MATH.depth; c = c.nextElementSibling) walk(c, d + 1);
  };
  walk(root, 1);
  return { depth, nodes };
}

/** A formula is drawn in the page's ink: its own colours are not taken. What a \phantom hides takes room of its own, so
 *  nothing else lies there: it is drawn faint. What a \vphantom (no width) or an \hphantom (no height) hides can only lie
 *  over other things: nothing of it is drawn, so phantoms side by side add up to nothing. KaTeX sets the one in a box that
 *  laps to the right and the other in a smash; any other lap or smash is never drawn (`uses`). */
export function plain(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>('[style]')) {
    const s = el.style;
    if (s.color === 'transparent' || s.opacity === '0' || s.visibility === 'hidden') el.classList.add(el.closest('.rlap, .katex-smash') ? 'math-none' : 'math-ghost');
    for (const p of ['color', 'background-color', 'border-color', 'opacity', 'visibility']) s.removeProperty(p);
  }
}


/** Whether a display formula has more to its right than its pane shows: its parent says so (`math-more`, and the cue
 *  "Scroll sideways for the rest"). */
export function updateCue(view: HTMLElement): void {
  const width = view.clientWidth;
  if (width) view.parentElement?.classList.toggle('math-more', view.scrollWidth - width - view.scrollLeft > 1);
}

/** Check letter centers at the unscrolled position, allowing for script spacing and small overhangs. */
export function outside(view: HTMLElement, range: Range): boolean {
  const box = view.getBoundingClientRect();
  // The HTML run's layout width includes frames, rules and backgrounds, but
  // excludes ink that laps outside a zero-width strut.
  const drawing = view.querySelector('.katex-html');
  if (drawing && drawing.getBoundingClientRect().width > box.width + 1) return true;
  if (view.scrollWidth <= view.clientWidth + 1) return false;
  const left = box.left - 1, right = box.right + 1;
  const walk = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
  const past = (r: DOMRect) => r.width > 0 && ((r.left + r.right) / 2 > right || (r.left + r.right) / 2 < left);
  // What a \vphantom or an \hphantom holds is not drawn (`plain`): it hides nothing wherever it lies, so it is not looked at
  // (a \mathstrut at the end of a formula laps past its right edge).
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = n.textContent ?? '';
    if (/^[\s\u200b]*$/.test(s) || n.parentElement?.closest('.katex-mathml, .math-none')) continue;
    range.selectNodeContents(n);
    if ([...range.getClientRects()].every((r) => !r.width || (r.left >= left && r.right <= right))) continue;
    for (let i = 0; i < s.length; i++) {
      range.setStart(n, i); range.setEnd(n, i + 1);
      if ([...range.getClientRects()].some(past)) return true;
    }
  }
  return false;
}

