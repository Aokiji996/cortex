// Where a graph's nodes stand (read/graph.tsx draws them): the part of a graph shown from one node (`cut`), the plan its
// hubs start from, and the forces that move it, by the rules of Obsidian's graph view. No DOM, so unit-tested
// (test/read/unit/graph.test.ts).
//
// A graph holds hubs (a collection, a folder, a lesson, a wiki's area) and leaves (a paper, a chapter, a wiki page),
// each leaf on one hub or on several. A hub is as large as what lies under it at every level. A graph of
// forces started anywhere ends tangled, so each hub is first a disc with room for its leaves, several orders of the
// branches are tried, and the one with the fewest crossed links is handed to the forces.

/** What a node is, by its colour: a place to go on from (`hub`), a leaf by how far it is (`none`, `begun`, `under`,
 *  `done`), or a page of the vault's wiki (`wiki`; `stale` once the date it is good until has passed). */
export type Tone = 'hub' | 'none' | 'begun' | 'under' | 'done' | 'wiki' | 'stale';
export const TONES: readonly Tone[] = ['hub', 'none', 'begun', 'under', 'done', 'wiki', 'stale'];
/** The tones that only some graphs or places hold: in the legend only while the part shown holds one. */
export const SOMETIMES: ReadonlySet<Tone> = new Set(['hub', 'wiki', 'stale']);

export interface GraphNode {
  id: string; name: string; tone: Tone; hub: boolean;
  /** Its whole name, shown while it is pointed at, where `name` is a short one. */
  full?: string;
  /** Words the search finds it by, beside its names. */
  words?: string;
  /** A hub: the hub above it ('' at the top). A hub with no `up` belongs wherever one of its leaves, or a hub it is linked to, is shown. */
  up?: string;
  /** A leaf: the hubs it lies on. */
  homes?: readonly string[];
  /** Where a press on it leads; a hub without one becomes the middle of the graph. */
  href?: string;
  /** Where a right press leads (Zotero). */
  aside?: string;
  /** Drawn as a square, not a disc: a node of the wiki, told from the math and the lessons by its shape as well. */
  square?: boolean;
}
/** A graph whole: its nodes by id, the hub at its top, and the links beside those of the hubs and their leaves. */
export interface Graph { nodes: ReadonlyMap<string, GraphNode>; top: string; links?: readonly (readonly [string, string])[] }

/** The part of a graph with `root` in its middle: the hubs under it with how many leaves each holds (all under it
 *  counted), the hub above it (null at the top), and its leaves with those of their hubs that are shown. */
export interface Cut { root: string; parent: string | null; hubs: { id: string; up: string; total: number }[]; leaves: { id: string; homes: string[] }[]; parentTotal: number }

/** Every hub's leaves, those of the hubs under it included. */
export function under(g: Graph): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const n of g.nodes.values()) if (n.hub) out.set(n.id, new Set());
  for (const n of g.nodes.values()) if (!n.hub) for (const h of n.homes ?? []) {
    for (let at: string | undefined = h, seen = new Set<string>(); at && !seen.has(at); at = g.nodes.get(at)?.up) { seen.add(at); out.get(at)?.add(n.id); }
  }
  // a hub that belongs nowhere of its own counts at the top alone
  const top = out.get(g.top);
  if (top) for (const n of g.nodes.values()) if (!n.hub) top.add(n.id);
  return out;
}

/** The part of `g` seen from `root` (its top, when it holds no such hub); `deep`: every level under it, else one. */
export function cut(g: Graph, root: string, deep = true): Cut {
  const at = g.nodes.get(root)?.hub && (root === g.top || g.nodes.get(root)!.up !== undefined) ? root : g.top;
  const all = under(g), kids = new Map<string, string[]>();
  for (const n of g.nodes.values()) if (n.hub && n.up !== undefined && n.id !== g.top) kids.set(n.up, [...(kids.get(n.up) ?? []), n.id]);
  const hubs: Cut['hubs'] = [], shown = new Set<string>();
  const visit = (id: string, up: string, level: number) => {
    if (shown.has(id)) return;
    shown.add(id); hubs.push({ id, up, total: all.get(id)?.size ?? 0 });
    if (deep || level < 1) for (const k of kids.get(id) ?? []) visit(k, id, level + 1);
  };
  visit(at, '', 0);
  const mine = all.get(at) ?? new Set<string>(), open = deep ? shown : new Set([at]), leaves: Cut['leaves'] = [], floats = new Map<string, number>();
  for (const n of g.nodes.values()) {
    if (n.hub || !mine.has(n.id)) continue;
    const homes = (n.homes ?? []).filter((h) => g.nodes.has(h)), own = homes.filter((h) => open.has(h)), loose = homes.filter((h) => g.nodes.get(h)!.up === undefined && h !== g.top);
    if (!own.length && (at !== g.top || !loose.length)) continue;                       // it lies on a level that is not shown
    leaves.push({ id: n.id, homes: [...homes.filter((h) => shown.has(h)), ...loose] });
    for (const h of loose) floats.set(h, (floats.get(h) ?? 0) + 1);
  }
  for (const [id, total] of floats) hubs.push({ id, up: at, total });
  const lone = (id: string): boolean => { const n = g.nodes.get(id); return !!n?.hub && n.up === undefined && id !== g.top && !floats.has(id); };
  for (const l of g.links ?? []) for (const [a, b] of [l, [l[1], l[0]] as const]) if (a !== g.top && shown.has(a) && lone(b)) { floats.set(b, 0); hubs.push({ id: b, up: a, total: 0 }); }
  const parent = at === g.top ? null : g.nodes.get(at)!.up || g.top;
  return { root: at, parent, hubs, leaves, parentTotal: parent === null ? 0 : all.get(parent)?.size ?? 0 };
}

/** A search over names and words: the ids of the nodes that hold every word; null for no search. */
export function searchGraph(g: Graph, query: string): Set<string> | null {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const out = new Set<string>();
  for (const n of g.nodes.values()) {
    if (n.id === g.top) continue;
    const hay = `${n.name} ${n.full ?? ''} ${n.words ?? ''}`.toLocaleLowerCase();
    if (words.every((w) => hay.includes(w))) out.add(n.id);
  }
  return out;
}

// ---- the settings of the forces, on the scales of Obsidian's own panel ----
export interface Forces { center: number; repel: number; link: number; distance: number; node: number }
export const FORCES: Forces = { center: 0.5187, repel: 10, link: 1, distance: 250, node: 1 };
const strength = (o: number): number => (0.01 ** (1 - o) - 0.01) / 0.99;              // a slider from 0 to 1 as a strength

// ---- the plan: where the forces start from ----
export interface Size { w: number; h: number }
interface Disc {
  id: string; kind: 'root' | 'hub' | 'parent' | 'group'; kids: Disc[]; own: string[]; homes: Disc[];
  x: number; y: number; r: number; R: number; first: number; lw: number; lh: number; w: number; node?: Dot;
}
interface Way { a: Disc; b: Disc; group: boolean }
interface Plan { discs: Disc[]; ways: Way[]; top: Disc; par: Disc | null }

const DOT = 3.6, STEP = 11.5, GROUND = 6;
/** From the plan's lengths to the forces' own. */
const BLOWN = 7.5;
const room = (rho: number, ways = 0): number => Math.max(1, Math.floor((6.283 * rho - ways * 14) / STEP) - 1);

function seeded(text: string): () => number {
  let a = 7;
  for (const ch of text) a = (a * 31 + ch.charCodeAt(0)) | 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function planOf(g: Graph, c: Cut, size: Size): Plan {
  const at = new Map<string, Disc>(), discs: Disc[] = [], ways: Way[] = [];
  const name = (id: string) => g.nodes.get(id)?.name ?? id;
  const disc = (id: string, kind: Disc['kind'], total: number): Disc => {
    const r = 3.2 + Math.sqrt(total) * 1.35;                                            // the area grows with what lies under it
    const b: Disc = { id, kind, kids: [], own: [], homes: [], x: 0, y: 0, r: kind === 'root' ? Math.max(10, r) : kind === 'parent' ? Math.min(24, r) : r, R: 0, first: 0, lw: 0, lh: 0, w: 0 };
    discs.push(b);
    return b;
  };
  for (const h of c.hubs) {
    const b = disc(h.id, h.id === c.root ? 'root' : 'hub', h.total), up = at.get(h.up);
    at.set(h.id, b);
    if (up) { up.kids.push(b); ways.push({ a: up, b, group: false }); }
  }
  const top = at.get(c.root)!, groups = new Map<string, Disc>();
  // a leaf of one hub lies around it; the leaves that hubs share lie together between them
  for (const leaf of c.leaves) {
    const homes = leaf.homes.map((h) => at.get(h)).filter((h): h is Disc => !!h);
    if (homes.length < 2) { (homes[0] ?? top).own.push(leaf.id); continue; }
    const id = homes.map((h) => h.id).join('\n');
    let b = groups.get(id);
    if (!b) { b = disc(id, 'group', 0); b.homes = homes; groups.set(id, b); for (const h of homes) ways.push({ a: h, b, group: true }); }
    b.own.push(leaf.id);
  }
  for (const b of discs) {
    if (b.kind === 'group') { b.R = 6.4 * Math.sqrt(b.own.length) + DOT; b.r = 0; continue; }
    b.first = b.r + (b.kind === 'root' ? 28 : 15 + Math.min(8, b.own.length / 8));
    const links = ways.filter((e) => e.a === b || e.b === b).length + (b.kind === 'root' && c.parent !== null ? 1 : 0);
    let left = b.own.length, rho = b.first;
    while (left > room(rho, links)) { left -= room(rho, links); rho += STEP; }
    b.R = b.own.length ? rho + DOT + (b.own.length < 6 ? 0 : GROUND) : b.r + 5;
    b.lw = name(b.id).length * 6.5; b.lh = 18;
  }
  let par: Disc | null = null;
  if (c.parent !== null) { par = disc(c.parent, 'parent', c.parentTotal); par.R = par.r + 3; par.first = par.r; par.lh = 20; par.lw = name(c.parent).length * 7; }
  const p: Plan = { discs, ways, top, par };
  // several orders of the branches are tried; the one with the fewest crossed links and the largest drawing stays
  const aspect = Math.max(0.6, Math.min(2.2, size.w / size.h)), rand = seeded(c.root), many = discs.length > 45;
  let best = Infinity, keep: [number, number][] = [];
  for (let i = 0; i < (many ? 10 : 14); i++) {
    start(p, aspect, i ? rand : null);
    relax(p, many ? 260 : 320, aspect);
    const cost = tangle(p) + 26 / Math.min(1.6, spread(p, size));
    if (cost < best) { best = cost; keep = discs.map((b) => [b.x, b.y]); }
  }
  discs.forEach((b, i) => { [b.x, b.y] = keep[i]!; });
  return p;
}

/** Around the root, each branch with an angle as wide as it needs. */
function start(p: Plan, aspect: number, rand: (() => number) | null): void {
  const wide = (b: Disc): number => (b.w = Math.max(b.R + 14, b.kids.reduce((s, k) => s + wide(k), 0)));
  wide(p.top);
  const sx = aspect ** 0.8;
  const put = (b: Disc, from: number, to: number, rho: number) => {
    const kids = [...b.kids], sum = kids.reduce((s, k) => s + k.w, 0);
    if (rand) for (let i = kids.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [kids[i], kids[j]] = [kids[j]!, kids[i]!]; }
    let a = from;
    for (const k of kids) {
      const span = ((to - from) * k.w) / sum, mid = a + span / 2, d = rho + b.R + k.R + 40;
      k.x = Math.cos(mid) * d * sx; k.y = (Math.sin(mid) * d) / sx;
      put(k, a, a + span, d); a += span;
    }
  };
  p.top.x = p.top.y = 0;
  const gap = p.par ? 0.45 : 0;
  put(p.top, -Math.PI / 2 + gap, Math.PI * 1.5 - gap, 0);
  if (p.par) { p.par.x = 0; p.par.y = -(p.top.R + 80 + p.par.r); }
  for (const b of p.discs) if (b.kind === 'group') { b.x = b.homes.reduce((s, h) => s + h.x, 0) / b.homes.length + 1; b.y = b.homes.reduce((s, h) => s + h.y, 0) / b.homes.length + 1; }
}
const fixed = (b: Disc): boolean => b.kind === 'root' || b.kind === 'parent';
const shove = (b: Disc, x: number, y: number): void => { if (!fixed(b)) { b.x += x; b.y += y; } };
const box = (b: Disc, pad: number): [number, number, number, number] => {
  const half = Math.max(b.R, b.lw / 2) + pad, over = b.kind === 'parent';
  return [b.x - half, b.y - b.R - (over ? b.lh : 0) - pad, b.x + half, b.y + b.R + (over ? 0 : b.lh) + pad];
};
/** From a link to a disc: the way out and how far away it is. */
function near(e: Pick<Way, 'a' | 'b'>, b: Disc): { x: number; y: number; d: number; t: number } {
  const { a, b: c } = e, dx = c.x - a.x, dy = c.y - a.y, t = Math.max(0, Math.min(1, ((b.x - a.x) * dx + (b.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  const x = b.x - a.x - dx * t, y = b.y - a.y - dy * t, d = Math.hypot(x, y) || 0.01;
  return { x: x / d, y: y / d, d, t };
}
function apart(discs: Disc[]): void {
  for (let i = 0; i < discs.length; i++) for (let j = i + 1; j < discs.length; j++) {
    const a = discs[i]!, b = discs[j]!, pad = a.kind === 'root' || b.kind === 'root' ? 24 : 5;
    const p = box(a, pad), q = box(b, pad), ox = Math.min(p[2], q[2]) - Math.max(p[0], q[0]), oy = Math.min(p[3], q[3]) - Math.max(p[1], q[1]);
    if (ox <= 0 || oy <= 0) continue;
    const by = fixed(a) || fixed(b) ? 0.9 : 0.45;
    if (ox < oy) { const s = p[0] + p[2] < q[0] + q[2] ? 1 : -1; shove(a, -s * ox * by, 0); shove(b, s * ox * by, 0); }
    else { const s = p[1] + p[3] < q[1] + q[3] ? 1 : -1; shove(a, 0, -s * oy * by); shove(b, 0, s * oy * by); }
  }
}
function relax({ discs, ways, par, top }: Plan, rounds: number, aspect: number): void {
  const links = par ? [...ways, { a: top, b: par }] : ways;
  for (let it = 0; it < rounds; it++) {
    const heat = 1 - it / rounds;
    for (let i = 0; i < discs.length; i++) for (let j = i + 1; j < discs.length; j++) {
      const a = discs[i]!, b = discs[j]!, dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy + 1, f = (heat * 95) / d2;
      if (d2 < 160000) { shove(a, -dx * f, -dy * f); shove(b, dx * f, dy * f); }
    }
    for (const e of ways) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy) || 1;
      const f = ((d - (e.a.R + e.b.R + (e.group ? 16 : e.a.kind === 'root' ? 74 : 26))) / d) * (e.group ? 0.07 : 0.1);
      shove(e.b, -dx * f, -dy * f); shove(e.a, dx * f * 0.5, dy * f * 0.5);
    }
    for (const b of discs) shove(b, -b.x * 0.003 * heat, -b.y * 0.003 * aspect ** 3 * heat);
    for (const e of links) for (const b of discs) {
      if (b === e.a || b === e.b) continue;
      const n = near(e, b), over = b.R + 9 - n.d;
      if (over > 0) { shove(b, n.x * over * 0.3, n.y * over * 0.3); shove(e.b, -n.x * over * 0.15 * n.t, -n.y * over * 0.15 * n.t); }
    }
    apart(discs);
  }
  for (let i = 0; i < 40; i++) apart(discs);
}
/** How tangled a plan is: its crossed links, and the discs a link runs through. */
function tangle({ discs, ways }: Plan): number {
  let n = 0;
  const side = (p: Disc, q: Disc, r: Disc) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  for (let i = 0; i < ways.length; i++) for (let j = i + 1; j < ways.length; j++) {
    const { a, b, group: g } = ways[i]!, { a: c, b: d, group: h } = ways[j]!;
    if (a === c || a === d || b === c || b === d) continue;
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) n += 1 + Math.min(2, Math.sqrt(Math.max(g ? b.own.length : 0, h ? d.own.length : 0)) / 3);
  }
  for (const e of ways) for (const b of discs) if (b !== e.a && b !== e.b && near(e, b).d < b.R) n += 2;
  return n;
}
/** How large a plan can be drawn. */
function spread({ discs }: Plan, size: Size): number {
  let x0 = -70, x1 = 70, y0 = -70, y1 = 70;
  for (const b of discs) { const q = box(b, 0); x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[2]); y1 = Math.max(y1, q[3]); }
  return Math.min(size.w / (x1 - x0), size.h / (y1 - y0));
}

/** Where a disc's leaves stand: on rings, with a gap wherever a link leaves; a few fan out into the widest gap. */
function places(p: Plan, b: Disc): [number, number][] {
  const n = b.own.length;
  if (b.kind === 'group') return b.own.map((_, i) => { const a = i * 2.39996, d = 6.4 * Math.sqrt(i + (n > 1 ? 0.5 : 0)); return [Math.cos(a) * d, Math.sin(a) * d]; });
  const ways: { a: number; half: number }[] = [];
  const way = (o: Disc, half: number) => ways.push({ a: Math.atan2(o.y - b.y, o.x - b.x), half });
  for (const e of p.ways) if (e.a === b || e.b === b) { const o = e.a === b ? e.b : e.a; way(o, e.group ? Math.min(0.9, Math.atan2(o.R, Math.hypot(o.x - b.x, o.y - b.y))) : 0); }
  if (b === p.top && p.par) way(p.par, 0);
  const off = (a: number, w: number) => Math.abs(((a - w + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  const cuts = ways.length ? ways.map((w) => w.a).sort((x, y) => x - y) : [Math.PI / 2];
  let from = 0, wide = 0;
  cuts.forEach((a, i) => { const next = i + 1 < cuts.length ? cuts[i + 1]! : cuts[0]! + Math.PI * 2; if (next - a > wide) { wide = next - a; from = a; } });
  if (n <= room(b.first) * 0.6 && wide * b.first > (n + 1) * STEP) {
    const s = Math.min(0.62, wide / (n + 1)), mid = from + wide / 2;
    return b.own.map((_, i) => { const a = mid + (i - (n - 1) / 2) * s; return [Math.cos(a) * b.first, Math.sin(a) * b.first]; });
  }
  const out: [number, number][] = [];
  for (let rho = b.first; out.length < n; rho += STEP) {
    const all = Math.floor((Math.PI * 2 * rho) / STEP), free: number[] = [];
    for (let i = 0; i < all; i++) { const a = (i / all) * Math.PI * 2 + rho; if (!ways.some((w) => off(a, w.a) < w.half + 6.5 / rho)) free.push(a); }
    const take = Math.min(free.length, n - out.length);
    for (let i = 0; i < take; i++) { const a = free[Math.floor(((i + 0.5) * free.length) / take)]!; out.push([Math.cos(a) * rho, Math.sin(a) * rho]); }
    if (rho > 900) while (out.length < n) out.push([rho, 0]);
  }
  return out;
}

// ---- the forces: Obsidian's links, repulsion, pull to the middle and small collision ----
/** A node as it stands: `x`, `y` where the forces hold it, `X`, `Y` where it is drawn, `sx`, `sy`, `sr` on the screen. */
export interface Dot {
  id: string; hub: boolean; parent: boolean; r: number; x: number; y: number; vx: number; vy: number;
  X: number; Y: number; ox: number; oy: number; sx: number; sy: number; sr: number; fx: number | null; fy: number;
  deg: number; near: Set<Dot>; homes: Dot[]; fade: number; down: number; lines: string[] | null; wide: number;
}
export interface Link { a: Dot; b: Dot; fade: number; k: number; bias: number }
/** A cut laid out. `alpha`: how hot the forces are (0 at rest); `target`: where that goes, above 0 while a node is dragged. */
export interface Laid { dots: Dot[]; links: Link[]; by: Map<string, Dot>; root: Dot; alpha: number; target: number; swell: number }

/** A node's size: Obsidian's 3·√(weight+1), a hub's weight what lies under it, with no upper bound. */
export const sizeOf = (hub: boolean, total: number): number => (hub ? 6 + 3 * Math.sqrt(total + 1) : 8);

/** Lays a cut out for a window of `size`: the same cut always the same way. */
export function lay(g: Graph, c: Cut, size: Size, f: Forces = FORCES): Laid {
  const p = planOf(g, c, size), dots: Dot[] = [], links: Link[] = [], by = new Map<string, Dot>(), totals = new Map(c.hubs.map((h) => [h.id, h.total]));
  const add = (id: string, hub: boolean, r: number, x: number, y: number, parent = false): Dot => {
    const n: Dot = { id, hub, parent, r, x: x * BLOWN, y: y * BLOWN, vx: 0, vy: 0, X: 0, Y: 0, ox: 0, oy: 0, sx: 0, sy: 0, sr: 0, fx: null, fy: 0, deg: 0, near: new Set(), homes: [], fade: 1, down: 0, lines: null, wide: 0 };
    dots.push(n); by.set(id, n);
    return n;
  };
  const link = (a: Dot, b: Dot) => { if (a === b || a.near.has(b)) return; links.push({ a, b, fade: 1, k: 1, bias: 0.5 }); a.deg++; b.deg++; a.near.add(b); b.near.add(a); };
  for (const b of p.discs) if (b.kind !== 'group') b.node = add(b.id, true, b.kind === 'parent' ? Math.min(40, sizeOf(true, c.parentTotal)) : sizeOf(true, totals.get(b.id) ?? 0), b.x, b.y, b.kind === 'parent');
  for (const e of p.ways) if (!e.group) link(e.a.node!, e.b.node!);
  if (p.par) link(p.par.node!, p.top.node!);
  for (const b of p.discs) places(p, b).forEach(([x, y], i) => {
    const n = add(b.own[i]!, false, sizeOf(false, 0), b.x + x, b.y + y);
    n.homes = (b.kind === 'group' ? b.homes : [b]).map((h) => h.node!);
    for (const h of n.homes) link(h, n);
  });
  for (const [a, b] of g.links ?? []) { const x = by.get(a), y = by.get(b); if (x && y) link(x, y); }
  for (const l of links) { l.k = 1 / Math.min(l.a.deg, l.b.deg); l.bias = l.a.deg / (l.a.deg + l.b.deg); }
  const out: Laid = { dots, links, by, root: p.top.node!, alpha: 0.5, target: 0, swell: 1 };
  for (let i = 0; i < (dots.length > 400 ? 130 : 200); i++) { if (i % 20 === 0) out.swell = swellOf(dots, size); tick(out, f); }
  out.alpha = 0;
  return out;
}
/** How much larger than their own size the nodes stand in the forces' lengths, when all of them are in view. */
function swellOf(dots: Dot[], size: Size): number {
  let x = 1, y = 1;
  for (const n of dots) { x = Math.max(x, Math.abs(n.x)); y = Math.max(y, Math.abs(n.y)); }
  return Math.sqrt(1 / Math.min(1, Math.max(50, size.w - 130) / (2 * x), Math.max(50, size.h - 110) / (2 * y)));
}

/** One step of the forces. */
export function tick(g: Laid, f: Forces = FORCES): void {
  const { dots, links } = g, pull = strength(f.center), hold = strength(f.link), push = Math.max(1, f.repel ** 3);
  g.alpha += (g.target - g.alpha) * 0.0228;
  const a = g.alpha;
  for (const n of dots) { n.vx -= n.x * pull * a; n.vy -= n.y * pull * a; }
  for (const l of links) {
    const s = l.a, t = l.b, dx = t.x + t.vx - s.x - s.vx || 0.01, dy = t.y + t.vy - s.y - s.vy || 0.01, d = Math.hypot(dx, dy);
    const long = f.distance + (t.hub ? (s.r + t.r) * 3 : s.r);                          // a large node needs a longer link to stand clear
    const by = ((d - long) / d) * a * l.k * hold;
    t.vx -= dx * by * l.bias; t.vy -= dy * by * l.bias; s.vx += dx * by * (1 - l.bias); s.vy += dy * by * (1 - l.bias);
  }
  for (let i = 0; i < dots.length; i++) {
    const p = dots[i]!, cp = push * (p.hub ? p.r / 8 : 1);
    for (let j = i + 1; j < dots.length; j++) {
      const q = dots[j]!, dx = q.x - p.x, dy = q.y - p.y;
      let d2 = dx * dx + dy * dy;
      if (d2 < 900) d2 = Math.sqrt(900 * (d2 || 1));
      const u = (push * (q.hub ? q.r / 8 : 1) * a) / d2, v = (cp * a) / d2;
      p.vx -= dx * u; p.vy -= dy * u; q.vx += dx * v; q.vy += dy * v;
      if (p.hub || q.hub) {                                                             // a hub keeps a clear edge around its disc
        const d = Math.sqrt(d2), free = (p.r + q.r) * g.swell * f.node + 110;
        if (d < free) { const c = ((free - d) / d) * 0.3; if (!p.hub || q.hub) { p.vx -= dx * c; p.vy -= dy * c; } if (!q.hub || p.hub) { q.vx += dx * c; q.vy += dy * c; } }
      } else if (d2 < 14400) { const d = Math.sqrt(d2), c = ((120 - d) / d) * 0.25; p.vx -= dx * c; p.vy -= dy * c; q.vx += dx * c; q.vy += dy * c; }
    }
  }
  for (const n of dots) {
    if (n.fx !== null) { n.x = n.fx; n.y = n.fy; n.vx = n.vy = 0; continue; }
    if (n === g.root) { n.x = n.y = n.vx = n.vy = 0; continue; }                        // the root is the middle
    n.vx *= 0.6; n.vy *= 0.6; n.x += n.vx; n.y += n.vy;
  }
}

/** The view that holds every node: its scale (never above the nodes' own size) and where the middle stands. */
export function fit(dots: readonly Dot[], size: Size): { x: number; y: number; k: number } {
  let x0 = -1, x1 = 1, y0 = -1, y1 = 1;
  for (const n of dots) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
  const k = Math.min(1, Math.max(50, size.w - 130) / (x1 - x0), Math.max(50, size.h - 110) / (y1 - y0));
  return { k, x: size.w / 2 - ((x0 + x1) / 2) * k, y: size.h / 2 - ((y0 + y1) / 2) * k };
}
