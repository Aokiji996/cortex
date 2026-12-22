// Where the parts of a drawn diagram stand in its source, so that a click on a part is a comment on
// its words there (diagram.ts), a comment's mark in the source shows on the part, and what changed in
// the source since the approval is marked on the drawing. Places are character offsets in the
// block's source; the passage itself is made by the page's own anchors (passage.ts).
//
// A flowchart is read here statement by statement (`scanFlow`): each node by its id, each edge by its
// two ends and which of the edges between them it is, each subgraph by its id or its title. What
// pele's own reading of the source holds decides which parts there are; this reading only says where
// they stand, and a part it does not find is looked for by its words like any other kind's.
// Every other kind is matched by its words (`byWords`): a part of the drawing stands where its words
// are written, the longer words first, the first part drawn of several that say the same at the first
// place written. Pure: no DOM.

/** A run of the source: from `s` up to `e`. */
export interface Span { s: number; e: number }

/** A node named in a flowchart's source: its id, the whole of what is written of it there (id and shape), its words. */
export interface NodeAt { id: string; ref: Span; label: Span | null }
/** An edge: its ends, its statement from one end to the other, its words, the arrow as written. */
export interface EdgeAt { start: string; end: string; span: Span; label: Span | null; link: Span; id?: string }
/** A subgraph: its head line after the keyword, its id when one is written, its title. */
export interface GroupAt { id: string | null; head: Span; title: Span | null }
export interface FlowScan { nodes: NodeAt[]; edges: EdgeAt[]; groups: GroupAt[] }

const ID = /(?:[\p{L}\p{N}_!#$%'*+.?\\/]|-(?![->.]))+/uy;
const OPEN = ['(((', '((', '([', '[[', '[(', '[/', '[\\', '{{', '(', '[', '{', '>'];
const CLOSE: Record<string, string[]> = { '(((': [')))'], '((': ['))'], '([': ['])'], '[[': [']]'], '[(': [')]'], '[/': ['/]', '\\]'], '[\\': ['\\]', '/]'], '{{': ['}}'], '(': [')'], '[': [']'], '{': ['}'], '>': [']'] };
const LINKS: { whole: RegExp; open: RegExp; close: RegExp }[] = [
  { whole: /[xo<]?--+[-xo>]/y, open: /[xo<]?--/y, close: /--+[-xo>]/g },
  { whole: /[xo<]?==+[=xo>]/y, open: /[xo<]?==/y, close: /==+[=xo>]/g },
  { whole: /[xo<]?-?\.+-[xo>]?/y, open: /[xo<]?-\./y, close: /-?\.+-[xo>]?/g },
  { whole: /~~~+/y, open: /(?!)/y, close: /(?!)/g },
];
const WORDS = /^(?:end|direction|style|classDef|class|click|linkStyle|accTitle|accDescr|interpolate)\b/;

/** The words inside quotes and backticks, with their place. */
function bare(src: string, s: number, e: number): Span | null {
  while (s < e && /\s/.test(src[s]!)) s++;
  while (e > s && /\s/.test(src[e - 1]!)) e--;
  for (const q of ['"', '`']) if (e - s >= 2 && src[s] === q && src[e - 1] === q) { s++; e--; }
  while (s < e && /\s/.test(src[s]!)) s++;
  while (e > s && /\s/.test(src[e - 1]!)) e--;
  return e > s ? { s, e } : null;
}

/** Reads a flowchart's source: where each node, edge and subgraph is written. */
export function scanFlow(src: string): FlowScan {
  const out: FlowScan = { nodes: [], edges: [], groups: [] };
  let p = 0;
  const n = src.length;
  const at = (re: RegExp, q = p): RegExpExecArray | null => { re.lastIndex = q; return re.exec(src); };
  const blank = () => { while (p < n && (src[p] === ' ' || src[p] === '\t')) p++; };
  const lineEnd = (q = p) => { const k = src.indexOf('\n', q); return k < 0 ? n : k; };

  function node(): NodeAt | null {
    const m = at(ID);
    if (!m) return null;
    const start = p;
    let label: Span | null = null;
    p += m[0].length;
    const open = OPEN.find((o) => src.startsWith(o, p));
    if (open) {
      let q = p + open.length;
      while (q < n && (src[q] === ' ' || src[q] === '\t')) q++;
      let stop = -1, after = -1;
      if (src[q] === '"') {                               // quoted words may hold the closing signs, and run over lines
        const k = src.indexOf('"', q + 1);
        if (k >= 0) { stop = k + 1; const c = /[\])}/\\]+/y; c.lastIndex = stop; after = stop + (c.exec(src)?.[0].length ?? 0); }
      }
      if (stop < 0) {
        const end = lineEnd(q);
        for (const c of CLOSE[open]!) { const k = src.indexOf(c, q); if (k >= 0 && k < end && (stop < 0 || k < stop)) { stop = k; after = k + c.length; } }
      }
      if (stop < 0) return null;
      label = bare(src, p + open.length, stop);
      p = after;
    }
    const cls = at(/:::[\w-]+/y);
    if (cls) p += cls[0].length;
    if (src.startsWith('@{', p)) {                        // the long form: A@{ shape: rect, label: "words" }
      const k = src.indexOf('}', p);
      if (k < 0) return null;
      const said = /\blabel\s*:\s*(?:"([^"]*)"|([^,}\n]+))/.exec(src.slice(p, k));
      if (said) { const s = p + said.index + said[0].length - (said[1] !== undefined ? said[1].length + 1 : said[2]!.length); label = bare(src, s, s + (said[1] ?? said[2]!).length) ?? label; }
      p = k + 1;
    }
    return { id: m[0], ref: { s: start, e: p }, label };
  }

  function group(): NodeAt[] | null {
    const first = node();
    if (!first) return null;
    const all = [first];
    for (;;) {
      const back = p;
      blank();
      if (src[p] !== '&') { p = back; break; }
      p++; blank();
      const next = node();
      if (!next) { p = back; break; }
      all.push(next);
    }
    return all;
  }

  function link(): { span: Span; label: Span | null; id?: string } | null {
    const start = p;
    if (/[xo]/.test(src[p] ?? '') && p > 0 && !/\s/.test(src[p - 1]!)) return null;      // an x or an o that ends a name is the name's
    let id: string | undefined;
    const named = at(/([^\s"@]+)@(?=[-=.~xo<])/y);
    if (named) { id = named[1]!; p += named[0].length; }
    for (const kind of LINKS) {
      const whole = at(kind.whole);
      if (whole) {
        p += whole[0].length;
        let label: Span | null = null;
        const back = p;
        blank();
        if (src[p] === '|') { const k = src.indexOf('|', p + 1); if (k >= 0 && k <= lineEnd()) { label = bare(src, p + 1, k); p = k + 1; } else p = back; } else p = back;
        return { span: { s: start, e: p }, label, ...(id ? { id } : {}) };
      }
      const open = at(kind.open);
      if (open) {                                         // the words stand inside the arrow: A -- words --> B
        const from = p + open[0].length, end = lineEnd(from);
        kind.close.lastIndex = from;
        const close = kind.close.exec(src);
        if (close && close.index < end) { p = close.index + close[0].length; return { span: { s: start, e: p }, label: bare(src, from, close.index), ...(id ? { id } : {}) }; }
      }
    }
    p = start;
    return null;
  }

  const front = /^\s*---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(src);     // a front matter block is not the diagram's
  if (front) p = front[0].length;
  let head = false;
  while (p < n) {
    blank();
    if (src[p] === '\n' || src[p] === '\r' || src[p] === ';') { p++; continue; }
    if (src.startsWith('%%', p)) { p = lineEnd(); continue; }
    if (!head) {                                          // flowchart TD, graph LR; statements may follow on the line
      head = true;
      const h = at(/(?:flowchart(?:-elk)?|graph)\b[ \t]*(?:TB|TD|BT|RL|LR|[<>^v])?/y);
      if (h) { p += h[0].length; continue; }
    }
    const rest = src.slice(p, lineEnd());
    const sub = /^subgraph(?:[ \t]+|$)/.exec(rest);
    if (sub) {
      const s = p + sub[0].length, e = lineEnd(), words = bare(src, s, e);
      const both = /^([^\s[\]"]+)[ \t]*\[([\s\S]*)\][ \t]*$/.exec(src.slice(s, e).trimEnd());
      if (both) out.groups.push({ id: both[1]!, head: { s, e }, title: bare(src, s + both[0].indexOf('[') + 1, s + both[0].lastIndexOf(']')) });
      else if (words) { const said = src.slice(words.s, words.e); out.groups.push({ id: /[\s"]/.test(src.slice(s, e).trim()) ? null : said, head: { s, e }, title: words }); }
      else out.groups.push({ id: null, head: { s, e }, title: null });
      p = e;
      continue;
    }
    if (WORDS.test(rest)) { p = lineEnd(); continue; }
    let left = group();
    if (!left) { p = lineEnd(); continue; }               // not read: the rest of the line is passed over
    out.nodes.push(...left);
    for (;;) {
      const back = p;
      blank();
      const l = link();
      if (!l) { p = back; break; }
      blank();
      const right = group();
      if (!right) { p = back; break; }
      out.nodes.push(...right);
      const span = { s: left[0]!.ref.s, e: right[right.length - 1]!.ref.e };
      for (const a of left) for (const b of right) out.edges.push({ start: a.id, end: b.id, span, label: l.label, link: l.span, ...(l.id ? { id: l.id } : {}) });
      left = right;
    }
    blank();
    if (p < n && src[p] !== '\n' && src[p] !== '\r' && src[p] !== ';') p = lineEnd();   // what follows was not read
  }
  return out;
}

/** A part of the drawing as the page finds it there: `key` names it in the drawing, `words` is what it says. */
export interface Drawn { key: string; kind: 'node' | 'edge' | 'cluster' | 'text'; id: string; words: string }
/** Where a part stands in the source: a comment on it is anchored on `at`; a mark inside one of `spans` shows on it.
 *  Of a flowchart's part also: `part`, what it is in any text of the diagram (`node:A`, `edge:A>B#1`, `group:S1`);
 *  `name`, the same in words; `said`, what is written of it, compared between two texts. */
export interface Place { at: Span; spans: Span[]; part?: string; name?: string; said?: string }
/** What pele read of a flowchart: its nodes, its edges in their order, its subgraphs. */
export interface FlowModel { nodes: string[]; edges: { id: string; start: string; end: string }[]; groups: { id: string; title: string }[] }

const pair = (a: string, b: string) => `${a}\u0000${b}`;
const even = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The parts of a flowchart by their names (`node:A`, `edge:A>B#1`, `group:S1`), each with where it stands. */
export function flowPlaces(src: string): Map<string, Place> {
  const scan = scanFlow(src), out = new Map<string, Place>();
  const byId = new Map<string, NodeAt[]>();
  for (const r of scan.nodes) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  for (const [id, refs] of byId) {
    const said = refs.filter((r) => r.label).at(-1);     // a node's words are those written last
    const first = refs[0]!;
    out.set(`node:${id}`, {
      part: `node:${id}`, at: said?.label ?? { s: first.ref.s, e: first.ref.s + id.length }, spans: refs.map((r) => r.ref),
      name: said ? `${id} “${even(src.slice(said.label!.s, said.label!.e))}”` : id, said: said ? src.slice(said.ref.s, said.ref.e) : id,
    });
  }
  const seen = new Map<string, number>();
  for (const e of scan.edges) {
    const k = seen.get(pair(e.start, e.end)) ?? 0;
    seen.set(pair(e.start, e.end), k + 1);
    const words = e.label ? ` “${even(src.slice(e.label.s, e.label.e))}”` : '';
    out.set(`edge:${e.start}>${e.end}#${k}`, { part: `edge:${e.start}>${e.end}#${k}`, at: e.label ?? e.span, spans: e.label ? [e.span, e.label] : [e.span], name: `${e.start} → ${e.end}${words}`, said: src.slice(e.link.s, e.link.e) });
  }
  scan.groups.forEach((g, i) => {
    const title = g.title ? even(src.slice(g.title.s, g.title.e)) : '';
    const part = `group:${g.id ?? `"${title}"#${i}`}`;
    out.set(part, { part, at: g.title ?? g.head, spans: [g.head], name: `subgraph “${title || g.id || ''}”`, said: src.slice(g.head.s, g.head.e).trim() });
  });
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where words stand in the source, spaces and line breaks apart: every place, whole words only. */
function wordsAt(src: string, words: string): Span[] {
  const chars = [...words.replace(/\s+/g, '')];
  if (!chars.length || chars.length > 400) return [];
  const edge = (c: string) => (/[\p{L}\p{N}_]/u.test(c) ? '(?![\\p{L}\\p{N}_])' : '');
  const re = new RegExp(`${edge(chars[0]!).replace('?!', '?<!')}${chars.map(escape).join('(?:\\s|<br\\s*/?>)*')}${edge(chars.at(-1)!)}`, 'gu');
  const out: Span[] = [];
  for (let m = re.exec(src); m; m = re.exec(src)) { out.push({ s: m.index, e: m.index + m[0].length }); if (!m[0].length) re.lastIndex++; }
  return out;
}

const within = (a: Span, b: Span) => a.s >= b.s && a.e <= b.e;
const apart = (a: Span, b: Span) => a.e <= b.s || b.e <= a.s;
/** The line of the source a place stands on. */
export function lineOf(src: string, at: number): Span {
  const s = src.lastIndexOf('\n', at - 1) + 1, k = src.indexOf('\n', at);
  return { s, e: k < 0 ? src.length : k };
}

/** Places parts by their words: the longest words first, each at the first place written that no part took yet; a
 *  part's line is its too, for a mark on what stands around its words. `taken`: what other parts stand on already. */
export function byWords(src: string, drawn: Drawn[], taken: Span[] = []): Map<string, Place> {
  const out = new Map<string, Place>(), used = [...taken];
  const order = drawn.map((d, i) => ({ d, i })).filter((x) => x.d.words.trim()).sort((a, b) => b.d.words.length - a.d.words.length || a.i - b.i);
  for (const { d } of order) {
    const tries = [d.words, d.words.trim().replace(/^[[("'«]+|[\])"'»]+$/g, '')];
    for (const words of tries) {
      const free = wordsAt(src, words).find((x) => used.every((u) => apart(x, u)));
      if (!free) continue;
      used.push(free);
      out.set(d.key, { at: free, spans: [free, lineOf(src, free.s)] });
      break;
    }
  }
  return out;
}

/** Where every part of a drawing stands in its source. With pele's reading of a flowchart (`model`), by ids; a part not
 *  found so, and every part of another kind, by its words. A part that stands nowhere is left out: a click on it is a
 *  click on the whole diagram. */
export function placeParts(src: string, drawn: Drawn[], model: FlowModel | null): Map<string, Place> {
  const out = new Map<string, Place>();
  if (model) {
    const flow = flowPlaces(src), groups = [...flow.keys()].filter((k) => k.startsWith('group:'));
    for (const id of model.nodes) { const at = flow.get(`node:${id}`); if (at) out.set(`node:${id}`, at); }
    const count = new Map<string, number>(), written = new Map<string, number>();
    for (const e of model.edges) count.set(pair(e.start, e.end), (count.get(pair(e.start, e.end)) ?? 0) + 1);
    for (const k of flow.keys()) { const m = /^edge:(.*)>(.*)#\d+$/s.exec(k); if (m) written.set(pair(m[1]!, m[2]!), (written.get(pair(m[1]!, m[2]!)) ?? 0) + 1); }
    const nth = new Map<string, number>();
    for (const e of model.edges) {
      const key = pair(e.start, e.end), k = nth.get(key) ?? 0;
      nth.set(key, k + 1);
      // as many edges between the two as pele read: the k-th read is the k-th written
      const at = count.get(key) === written.get(key) ? flow.get(`edge:${e.start}>${e.end}#${k}`) : undefined;
      if (at) out.set(`edge:${e.id}`, at);
    }
    for (const g of model.groups) {
      const k = groups.find((x) => x === `group:${g.id}`) ?? groups.find((x) => x.startsWith(`group:"${even(g.title)}"#`));
      if (k) { out.set(`cluster:${g.id}`, flow.get(k)!); groups.splice(groups.indexOf(k), 1); }
    }
  }
  const rest = drawn.filter((d) => !out.has(d.key));
  const taken = [...out.values()].flatMap((x) => [x.at]);
  for (const [k, v] of byWords(src, rest, taken)) out.set(k, v);
  return out;
}

/** The parts a mark of the source shows on: those whose place holds it most closely; none when it stands in no part's
 *  place (the whole diagram's then). */
export function partsAt(places: Map<string, Place>, mark: Span): string[] {
  let best = Infinity, out: string[] = [];
  for (const [key, place] of places) {
    for (const span of place.spans.concat([place.at])) {
      if (!within(mark, span)) continue;
      const size = span.e - span.s;
      if (size < best) { best = size; out = [key]; } else if (size === best && !out.includes(key)) out.push(key);
    }
  }
  return out;
}

/** What changed between two texts of a diagram, part by part. `changed` and `added`: keys of `places`; `gone`: what
 *  the text as it was held and this one does not, in words. */
export interface PartChanges { changed: string[]; added: string[]; gone: string[] }

/** A flowchart's parts compared by their names: a node by its id, an edge by its ends, a subgraph by its id or title. */
export function flowChanges(before: string, places: Map<string, Place>, now: string): PartChanges {
  const was = flowPlaces(before), is = flowPlaces(now), out: PartChanges = { changed: [], added: [], gone: [] };
  for (const [key, place] of places) {
    if (!place.part) continue;
    const old = was.get(place.part);
    if (!old) out.added.push(key);
    else if (even(old.said ?? '') !== even(place.said ?? '')) out.changed.push(key);
  }
  for (const [name, old] of was) if (!is.has(name)) out.gone.push(old.name ?? name);
  return out;
}

/** Any other kind compared line by line: a part whose words stand on a line the text did not hold before is changed;
 *  a line it held and holds no more is named. */
export function lineChanges(before: string, places: Map<string, Place>, now: string): PartChanges {
  const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);
  const had = new Map<string, number>(), has = new Map<string, number>();
  for (const l of lines(before)) had.set(l, (had.get(l) ?? 0) + 1);
  for (const l of lines(now)) has.set(l, (has.get(l) ?? 0) + 1);
  const out: PartChanges = { changed: [], added: [], gone: [] };
  for (const [key, place] of places) {
    const l = lineOf(now, place.at.s), text = now.slice(l.s, l.e).trim();
    if ((has.get(text) ?? 0) > (had.get(text) ?? 0)) out.changed.push(key);
  }
  for (const [l, k] of had) if (k > (has.get(l) ?? 0)) out.gone.push(l);
  return out;
}
