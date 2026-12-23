// A graph of the Read views on its canvas (read/graph.tsx): drawn and moved by the rules of Obsidian's graph view. A
// line is one pixel wide at every zoom, a node grows with the square root of it, names fade in with it; what is pointed
// at stands out with what it is linked to, and the rest dims; a node is dragged with the others following; a new
// middle moves in from where it stood. Beside those rules: the hubs' names stay at every zoom, and a small graph keeps
// all of them, above its node where another name or a node stands below. Where the nodes stand is worked out in read/graph-layout.ts.
import { density } from '../layout.ts';
import { cut, fit, FORCES, lay, tick, type Cut, type Dot, type Forces, type Graph, type Laid, type Tone } from './graph-layout.ts';

/** The settings of the panel. `deep`: every level under the middle; `names`: the hubs' names stay; `fade`, `line`: when
 *  names fade in and how wide a link is; the rest are the forces'. `colours`: the tones master set himself. */
export interface GraphLook extends Forces { deep: boolean; names: boolean; fade: number; line: number; colours: Partial<Record<Tone, string>> }
export const LOOK: GraphLook = { ...FORCES, deep: true, names: true, fade: 0, line: 1, colours: {} };

/** The graph's colours, for a light and a dark page: its ground, its words, its links, what is pointed at, and the tones.
 *  The wiki's two stand 3:1 or more from the ground in both, and are told apart by more than their colour: a wiki node is
 *  a square, and a page that is out of date an empty one. */
export type Ground = Record<'bg' | 'text' | 'line' | 'accent' | Tone, string>;
export const GROUNDS: Record<'light' | 'dark', Ground> = {
  light: { bg: '#fffbef', text: '#7d8788', line: '#e0dcc7', accent: '#3a94c5', hub: '#b4dc8c', none: '#a6b0a0', begun: '#e8c33f', under: '#f57d26', done: '#df69ba', wiki: '#6f63c9', stale: '#d0453f' },
  dark: { bg: '#2d353b', text: '#afa692', line: '#4f5b58', accent: '#7fbbb3', hub: '#c8e6a8', none: '#7a8478', begun: '#e6cf7d', under: '#f0905a', done: '#cf95d0', wiki: '#a59cf0', stale: '#ef7d78' },
};
/** A node's outline at its place: a disc, or for a node of the wiki a square of the same area's feel, its corners rounded. */
function outline(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, square: boolean): void {
  ctx.beginPath();
  if (!square) { ctx.arc(x, y, r, 0, 6.2832); return; }
  const h = r * 0.9, c = Math.min(h * 0.3, 3);
  ctx.roundRect(x - h, y - h, 2 * h, 2 * h, c);
}

/** What the drawing shows now. `lit`: the ids a search found, null for no search; `only`: the one tone that is lit. */
export interface Scene { graph: Graph; root: string; look: GraphLook; ground: Ground; lit: ReadonlySet<string> | null; only: Tone | '' }
/** `pick`: what a tap in a phone's window landed on, null for the ground. */
export interface Hands { open(id: string, tab: boolean): void; aside(id: string): void; root(id: string): void; pick(id: string | null): void }

const FONT = 'ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,sans-serif';
const SMALL = 90, FEW = 12, WAY = 700;
/** How far beside a node it is still pointed at, in px: with a pointer, with a finger. */
const BESIDE = 3, FINGER = 22;
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** What of a graph its layout stands on: its nodes, where they lie and its links, not their names or tones. */
const shapes = new WeakMap<Graph, string>();
function shapeOf(g: Graph): string {
  let s = shapes.get(g);
  if (s === undefined) { s = [...g.nodes.values()].map((n) => `${n.id}<${n.up ?? ''}<${(n.homes ?? []).join('+')}`).join('|') + (g.links ?? []).join('|'); shapes.set(g, s); }
  return s;
}

export class GraphDrawing {
  private readonly canvas: HTMLCanvasElement;
  private readonly hands: Hands;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sizes: ResizeObserver;
  /** The graphs laid out so far, each once: a place looks the same each time, and keeps what was dragged. */
  private readonly laid = new Map<string, Laid>();
  private scene: Scene | null = null;
  private g: Laid | null = null;
  private key = '';
  private w = 0;
  private h = 0;
  private view = { x: 0, y: 0, k: 1 };
  private zoomTo = 1;
  private zoomAt: [number, number] | null = null;
  private hover: Dot | null = null;
  private drag: { node: Dot | null; hit: Dot | null; x: number; y: number; vx: number; vy: number; moved: boolean } | null = null;
  private last: { x: number; y: number } | null = null;
  private follow = true;
  private tween: { from: { x: number; y: number; k: number }; to: { x: number; y: number; k: number }; at: number } | null = null;
  private frame = 0;
  private before = 0;
  private step = 1;
  private taps = false;

  constructor(canvas: HTMLCanvasElement, hands: Hands) {
    this.canvas = canvas; this.hands = hands; this.ctx = canvas.getContext('2d')!;
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.drop);
    canvas.addEventListener('pointerleave', this.leave);
    canvas.addEventListener('contextmenu', this.menu);
    canvas.addEventListener('dblclick', this.whole);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    this.sizes = new ResizeObserver(() => this.resize());
    this.sizes.observe(canvas);
    this.measure();
    (canvas as { graph?: GraphDrawing }).graph = this;                                  // for the tests
  }

  stop(): void { this.sizes.disconnect(); cancelAnimationFrame(this.frame); this.frame = -1; }

  /** Nothing moves and nothing fades. */
  get quiet(): boolean { return this.frame === 0; }
  /** What is drawn, and where. */
  get now(): { dots: Dot[]; root: string; k: number } { return { dots: this.g?.dots ?? [], root: this.g?.root.id ?? '', k: this.view.k }; }
  /** The part of the graph shown. */
  static part(s: Pick<Scene, 'graph' | 'root' | 'look'>): Cut { return cut(s.graph, s.root, s.look.deep); }

  show(scene: Scene): void {
    const old = this.scene, key = `${scene.root}\n${scene.look.deep}\n${shapeOf(scene.graph)}`;
    this.scene = scene;
    if (key !== this.key) { this.key = key; this.build(); }
    else if (old && (['center', 'repel', 'link', 'distance', 'node'] as const).some((k) => old.look[k] !== scene.look[k]) && this.g) this.g.alpha = Math.max(this.g.alpha, 0.3);
    if (old && old.graph !== scene.graph) for (const n of this.g?.dots ?? []) n.lines = null;
    this.wake();
  }

  /** In a phone's window (`on`) a tap says what it landed on and opens nothing, a finger moves the whole graph and never a
   *  node, and so does the wheel, which a swipe is in Orca's browser. The canvas shows no hand there: Orca would take it for
   *  a button and press it without saying where. */
  phone(on: boolean): void {
    if (on === this.taps) return;
    this.taps = on; this.last = null; this.hover = null; this.canvas.style.cursor = '';
    this.wake();
  }
  /** Zooms about the middle of the view. */
  zoom(by: number): void { this.zoomTo = clamp(this.zoomTo * by, 1 / 128, 8); this.zoomAt = null; this.follow = false; this.wake(); }
  /** Everything in view again. */
  fit(): void { if (this.g) { this.follow = true; this.go(fit(this.g.dots, this.size())); } }
  /** Moves the lit node up when it stands under what covers the lowest `px` of the canvas. */
  uncover(px: number): void {
    const n = this.hover, over = n && !this.tween ? n.sy + n.sr + 40 - (this.h - px) : 0;
    if (over > 0) { this.follow = true; this.go({ ...this.view, y: this.view.y - over }); }
  }
  /** Draws it anew at the window's density, which may change while its size does not. */
  sharpen(): void { if (this.canvas.width !== Math.round(this.canvas.getBoundingClientRect().width * density())) this.resize(); }

  /** Lights a node from outside the graph (its row in the tree); null lights none. */
  point(id: string | null): void { this.hover = id === null ? null : this.g?.by.get(id) ?? null; this.wake(); }

  private build(): void {
    const s = this.scene!, old = this.g, was = old?.by.get(s.root);
    let g = this.laid.get(this.key);
    if (!g) {
      g = lay(s.graph, GraphDrawing.part(s), { w: Math.max(200, this.w), h: Math.max(200, this.h) }, s.look);
      if (this.laid.size > 40) this.laid.clear();
      this.laid.set(this.key, g);
    }
    if (old) old.alpha = old.target = 0;
    this.g = g; this.hover = null; this.follow = true;
    if (!old) { for (const n of g.dots) { n.X = n.x; n.Y = n.y; } this.view = fit(g.dots, this.size()); this.zoomTo = this.view.k; return; }
    // the new middle stays where it was pressed and moves from there, a node not shown before from its hub
    const ox = was?.X ?? 0, oy = was?.Y ?? 0;
    this.view.x += ox * this.view.k; this.view.y += oy * this.view.k;
    const at = (n: Dot): [number, number] | null => { const o = old.by.get(n.id); return o ? [o.X - ox, o.Y - oy] : null; };
    const from = g.dots.map((n): [number, number] => at(n) ?? n.homes.map(at).find((p) => p) ?? [0, 0]);
    g.dots.forEach((n, i) => { [n.X, n.Y] = from[i]!; });
    this.go(fit(g.dots, this.size()));
  }
  private size(): { w: number; h: number } { return { w: this.w, h: this.h }; }
  private go(to: { x: number; y: number; k: number }): void {
    for (const n of this.g!.dots) { n.ox = n.X; n.oy = n.Y; }
    this.tween = { from: { ...this.view }, to, at: performance.now() };
    this.zoomTo = to.k;
    this.wake();
  }
  private measure(): void {
    const b = this.canvas.getBoundingClientRect(), dpr = density();
    this.w = b.width; this.h = b.height;
    this.canvas.width = Math.round(this.w * dpr); this.canvas.height = Math.round(this.h * dpr);
  }
  private resize(): void {
    this.measure();
    if (!this.g || !this.w || !this.h) return;
    if (this.follow && !this.tween) { this.view = fit(this.g.dots, this.size()); this.zoomTo = this.view.k; }
    this.draw(); this.wake();
  }

  private wake(): void { if (this.frame === 0 && this.g) this.frame = requestAnimationFrame(this.turn); }
  private readonly turn = (now: number): void => {
    const g = this.g!;
    this.step = this.before ? (now - this.before) / 16.7 : 1; this.before = now;
    let moving = false;
    if (this.tween) {
      const still = matchMedia('(prefers-reduced-motion:reduce)').matches, u = still ? 1 : clamp((now - this.tween.at) / WAY, 0, 1), t = 1 - (1 - u) ** 3, { from, to } = this.tween;
      for (const n of g.dots) { n.X = n.ox + (n.x - n.ox) * t; n.Y = n.oy + (n.y - n.oy) * t; }
      if (this.follow) this.view = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, k: from.k + (to.k - from.k) * t };
      if (u >= 1) this.tween = null; else moving = true;
    } else if (g.alpha > 0.001 || g.target) {                                           // the forces, while something was moved or set
      tick(g, this.scene!.look);
      for (const n of g.dots) { n.X = n.x; n.Y = n.y; }
      moving = true;
    }
    if (!this.tween && Math.abs(this.zoomTo / this.view.k - 1) > 0.002) {               // the zoom glides to where the wheel asked
      const k = this.view.k + (this.zoomTo - this.view.k) * Math.min(1, 0.15 * Math.max(1, this.step)), f = k / this.view.k, a = this.zoomAt ?? [this.w / 2, this.h / 2];
      this.view = { k, x: a[0] - (a[0] - this.view.x) * f, y: a[1] - (a[1] - this.view.y) * f };
      moving = true;
    }
    if (moving && this.last && !this.drag) this.rest();                                 // nodes move under a resting pointer
    if (this.draw()) moving = true;
    if (moving) this.frame = requestAnimationFrame(this.turn); else { this.frame = 0; this.before = 0; }
  };

  // ---- drawing ----
  /** A name in lines of at most 300, at its own size. */
  private linesOf(text: string, size: number): { lines: string[]; wide: number } {
    this.ctx.font = `${size}px ${FONT}`;
    const out: string[] = [];
    let line = '';
    for (const w of text.split(/\s+/)) { const next = line ? `${line} ${w}` : w; if (line && this.ctx.measureText(next).width > 300) { out.push(line); line = w; } else line = next; }
    out.push(line);
    return { lines: out, wide: Math.max(...out.map((l) => this.ctx.measureText(l).width)) };
  }

  /** Draws the graph as it stands; answers whether something still fades. */
  private draw(): boolean {
    const g = this.g!, { graph, look, ground, lit, only } = this.scene!, ctx = this.ctx, dpr = density(), { x, y, k } = this.view, shrink = Math.sqrt(k);
    const me = this.drag?.moved && this.drag.node ? this.drag.node : this.hover, tint = (t: Tone) => look.colours[t] ?? ground[t];
    let fading = false;
    const ease = (now: number, to: number): number => { const d = to - now; if (Math.abs(d) <= 0.004) return to; fading = true; return now + d * 0.1 * Math.min(3, Math.max(1, this.step)); };
    const on = (n: Dot): boolean => (me ? n === me || me.near.has(n) : lit ? lit.has(n.id) : only ? graph.nodes.get(n.id)?.tone === only : true);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, this.w, this.h);
    for (const n of g.dots) { n.sx = n.X * k + x; n.sy = n.Y * k + y; n.sr = n.r * look.node * shrink; n.fade = ease(n.fade, on(n) ? 1 : 0.2); }
    for (const l of g.links) {                                                          // from edge to edge
      const mine = !!me && (l.a === me || l.b === me);
      l.fade = ease(l.fade, me ? (mine ? 1 : 0.2) : (lit || only) && !(on(l.a) && on(l.b)) ? 0.2 : 1);
      const dx = l.b.sx - l.a.sx, dy = l.b.sy - l.a.sy, d = Math.hypot(dx, dy);
      if (d <= l.a.sr + l.b.sr) continue;
      ctx.globalAlpha = l.fade; ctx.strokeStyle = mine ? ground.accent : ground.line; ctx.lineWidth = look.line;
      ctx.beginPath(); ctx.moveTo(l.a.sx + (dx * l.a.sr) / d, l.a.sy + (dy * l.a.sr) / d); ctx.lineTo(l.b.sx - (dx * l.b.sr) / d, l.b.sy - (dy * l.b.sr) / d); ctx.stroke();
    }
    for (const n of g.dots) {
      if (n.sx + n.sr < 0 || n.sx - n.sr > this.w || n.sy + n.sr < 0 || n.sy - n.sr > this.h) continue;
      const node = graph.nodes.get(n.id), square = !!node?.square, tone = node?.tone ?? 'none';
      ctx.globalAlpha = n.fade * (n.parent ? 0.55 : 1);
      outline(ctx, n.sx, n.sy, n.sr, square);
      if (tone === 'stale' && n !== me) {                                               // out of date: an empty square, its edge in its colour
        const w = Math.max(1.5, n.sr * 0.38);
        ctx.fillStyle = ground.bg; ctx.fill();
        outline(ctx, n.sx, n.sy, n.sr - w / 2, square); ctx.strokeStyle = tint(tone); ctx.lineWidth = w; ctx.stroke();
      } else { ctx.fillStyle = n === me ? ground.accent : tint(tone); ctx.fill(); }
      if (n === me) { const w = Math.max(1, shrink); ctx.strokeStyle = ground.accent; ctx.lineWidth = w; outline(ctx, n.sx, n.sy, n.sr + w / 2, square); ctx.stroke(); }
    }
    // Names fade in with the zoom. A hub's stays, and every name of a small graph or of a few found, where no larger one stands
    const zoomed = clamp(Math.log2(k) + 1 - look.fade, 0, 1), taken: [number, number, number, number][] = [], small = g.dots.length <= SMALL, few = !!lit && lit.size <= FEW;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = ground.text; ctx.strokeStyle = ground.bg; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    const stays = (n: Dot): boolean => look.names && (n.hub || small || (few && lit!.has(n.id)));
    const rank = (n: Dot): number => (n === me ? 5 : n === g.root ? 4 : n.parent ? 3 : n.hub ? 2 : graph.nodes.get(n.id)?.tone !== 'none' ? 1 : 0);
    const order = g.dots.filter((n) => n === me || stays(n)).sort((a, b) => rank(b) - rank(a) || b.r - a.r);
    for (const n of [...order, ...(zoomed > 0 ? g.dots.filter((m) => m !== me && !stays(m)) : [])]) {
      const mine = n === me, kept = stays(n), node = graph.nodes.get(n.id);
      n.down = ease(n.down, mine ? 15 : 0);
      const alpha = mine ? 1 : n.fade * (kept ? 1 : zoomed);
      if (alpha < 0.01 || n.sx < -300 || n.sx > this.w + 300 || n.sy > this.h || n.sy < -200) continue;
      const own = 14 + n.r / 4, size = mine && k < 1 ? own : kept ? Math.max(this.taps ? 13 : 11, own * shrink) : own * shrink, up = n.parent ? '↑ ' : '';
      let lines = n.lines, wide = n.wide;
      if (mine && node?.full) ({ lines, wide } = this.linesOf(up + node.full, own));
      else if (!lines) { ({ lines, wide } = this.linesOf(up + (node?.name ?? n.id), own)); n.lines = lines; n.wide = wide; }
      const half = (wide * size) / own / 2, tall = lines.length * size * 1.2, below = n.sy + n.sr + 5 * shrink + n.down;
      // a long name pointed at (a wiki page's description) stands above its node where below it would run past the bottom
      let top = mine && below + tall > this.h - 44 && n.sy - n.sr - tall - 3 * shrink > 0 ? n.sy - n.sr - 3 * shrink - tall : below;
      if (kept || mine) {
        const left = n.sx - half, right = n.sx + half;
        const clear = (y0: number) => !small || !g.dots.some((d) => d !== n && d.sx + d.sr > left && d.sx - d.sr < right && d.sy + d.sr > y0 && d.sy - d.sr < y0 + tall);      // of the nodes
        const free = (y0: number) => !taken.some((o) => left < o[2] + 4 && right > o[0] - 4 && y0 < o[3] && y0 + tall > o[1]);                                               // of the names
        if (!mine) {
          const above = n.sy - n.sr - 3 * shrink - tall, y0 = [below, above].find((v) => free(v) && clear(v)) ?? (n.hub ? [below, above].find(free) : undefined);
          if (y0 === undefined) continue;
          top = y0;
        }
        taken.push([n.sx - half, top, n.sx + half, top + tall]);
      }
      ctx.globalAlpha = alpha; ctx.font = `${size}px ${FONT}`;
      lines.forEach((l, i) => { if (kept || mine) ctx.strokeText(l, n.sx, top + i * size * 1.2); ctx.fillText(l, n.sx, top + i * size * 1.2); });
    }
    ctx.globalAlpha = 1;
    return fading;
  }

  // ---- the pointer ----
  private at(e: { clientX: number; clientY: number }): { x: number; y: number; node: Dot | null } {
    const b = this.canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    return { x, y, node: this.under(x, y) };
  }
  private under(x: number, y: number): Dot | null {
    let best: Dot | null = null, far = this.taps ? FINGER : BESIDE;
    for (const n of this.g?.dots ?? []) { const d = Math.hypot(n.sx - x, n.sy - y) - n.sr; if (d < far) { far = d; best = n; } }
    return best;
  }
  /** What the resting pointer points at now; true when that changed. */
  private rest(): boolean {
    if (this.taps) return false;                                                        // what was tapped stays lit
    const node = this.last ? this.under(this.last.x, this.last.y) : null, changed = node !== this.hover;
    this.canvas.style.cursor = node && this.leads(node) ? 'pointer' : 'default';
    this.hover = node;
    return changed;
  }
  private leads(n: Dot): boolean { return n.hub ? n !== this.g?.root || !!this.scene?.graph.nodes.get(n.id)?.href : !!this.scene?.graph.nodes.get(n.id)?.href; }

  private readonly down = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const { x, y, node } = this.at(e);
    this.drag = { node: this.taps ? null : node, hit: node, x, y, vx: this.view.x, vy: this.view.y, moved: false };
    this.canvas.setPointerCapture(e.pointerId);
  };
  private readonly move = (e: PointerEvent): void => {
    const { x, y } = this.at(e), d = this.drag, g = this.g;
    if (!this.taps) this.last = { x, y };
    if (!g) return;
    if (!d) { if (this.rest()) this.wake(); return; }
    if (!d.moved && Math.hypot(x - d.x, y - d.y) < 5) return;
    d.moved = true; this.follow = false; if (!this.taps) this.canvas.style.cursor = 'grabbing';
    if (d.node && !this.tween) {                                                        // the node is held at the pointer, and the forces carry the rest along
      d.node.fx = (x - this.view.x) / this.view.k; d.node.fy = (y - this.view.y) / this.view.k;
      g.target = 0.3; g.alpha = Math.max(g.alpha, 0.3);
    } else { this.view.x = d.vx + x - d.x; this.view.y = d.vy + y - d.y; this.zoomTo = this.view.k; }
    this.wake();
  };
  private readonly drop = (): void => {
    const d = this.drag;
    this.drag = null;
    if (d?.node) { d.node.fx = null; if (this.g) this.g.target = 0; }
    this.rest(); this.wake();
  };
  private readonly up = (e: PointerEvent): void => {
    const d = this.drag;
    this.drop();
    if (this.taps) { if (d && !d.moved) { this.hover = d.hit; this.hands.pick(d.hit?.id ?? null); } return; }
    if (!d || d.moved || !d.node) return;
    const node = this.scene?.graph.nodes.get(d.node.id);
    if (node?.href) this.hands.open(node.id, e.ctrlKey || e.metaKey); else if (node?.hub && d.node !== this.g?.root) this.hands.root(node.id);
  };
  private readonly leave = (): void => { this.last = null; if (!this.drag && !this.taps) { this.hover = null; this.wake(); } };
  private readonly menu = (e: MouseEvent): void => {
    const { node } = this.at(e);
    if (!node) return;
    e.preventDefault();
    if (this.scene?.graph.nodes.get(node.id)?.aside) this.hands.aside(node.id);
  };
  private readonly whole = (e: MouseEvent): void => { if (!this.taps && !this.at(e).node) this.fit(); };   // the ground pressed twice: everything in view again
  private readonly wheel = (e: WheelEvent): void => {
    e.preventDefault();
    const { x, y } = this.at(e), px = e.deltaMode ? 40 : 1;
    if (this.taps && !e.ctrlKey) { this.view.x -= e.deltaX * px; this.view.y -= e.deltaY * px; this.follow = false; this.wake(); return; }
    this.zoomTo = clamp(this.zoomTo * 1.5 ** (-(e.deltaMode ? e.deltaY * 40 : e.deltaY) / 120), 1 / 128, 8);
    this.zoomAt = [x, y]; this.follow = false; this.wake();
  };
}
