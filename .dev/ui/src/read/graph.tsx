// The graph of the Library, and that of Math and Learn (read/graph-study.tsx), beside their lists: the switch List / Graph, and a graph with
// its tree, its search, its legend and its panel of settings. Which nodes it holds is read/graph-data.ts, where they
// stand read/graph-layout.ts, how it is drawn and moved read/graph-draw.ts.
//
// The switch: `?view=graph` in the address, else what this browser kept for that entry, else the list. The middle of the
// graph is the place the list shows (the Library's `c`, Math's `dir`, Learn's topic), so the switch keeps the place. The
// panel's settings are kept in this browser, one set for both graphs.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatRoute, type Route } from '../route.ts';
import type { Store } from '../store.ts';
import { Icon } from '../ui/icons.tsx';
import { ReadTree, type Branch } from './common.tsx';
import { GraphDrawing, GROUNDS, LOOK, type GraphLook } from './graph-draw.ts';
import { searchGraph, TONES, under, type Graph, type Tone } from './graph-layout.ts';
import type { ReadTreeKind } from './tree-folds.ts';

// ---- List or Graph ----
type EntryRoute = Extract<Route, { view: 'entry' }>;
const VIEW_KEY = 'cortex-ui-read-view', LOOK_KEY = 'cortex-ui-read-graph';
const kept = <T,>(key: string, none: T): T => { try { const v = JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; return v && typeof v === 'object' ? v : none; } catch { return none; } };
const keep = (key: string, value: unknown): void => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* a browser that keeps nothing */ } };

/** Whether an entry shows its graph: its address says so (`view`), else this browser kept it. */
export function graphShown(kind: ReadTreeKind, query: URLSearchParams): boolean {
  const named = query.get('view');
  return named ? named === 'graph' : kept<Partial<Record<ReadTreeKind, string>>>(VIEW_KEY, {})[kind] === 'graph';
}

/** The switch in an entry's head. `list`: where the list of the graph's place stands, when that is not this address. */
export function ViewSwitch({ store, kind, route, graph, list }: { store: Store; kind: ReadTreeKind; route: EntryRoute; graph: boolean; list?: EntryRoute }) {
  const to = (on: boolean) => {
    if (on === graph) return;
    const at = !on && list ? list : route;
    keep(VIEW_KEY, { ...kept(VIEW_KEY, {}), [kind]: on ? 'graph' : 'list', [at.entry]: on ? 'graph' : 'list' });
    const q = new URLSearchParams(at.query ?? '');
    if (on) { q.set('view', 'graph'); q.delete('topic'); } else q.delete('view');
    store.go({ view: 'entry', entry: at.entry, ...(at.rest ? { rest: at.rest } : {}), ...(q.size ? { query: q.toString() } : {}) });
  };
  return <div class="tabs tabs-sm read-switch" role="group" aria-label="Show as">
    <button type="button" class="tab" aria-pressed={!graph} onClick={() => to(false)}>List</button>
    <button type="button" class="tab" aria-pressed={graph} onClick={() => to(true)}>Graph</button>
  </div>;
}

/** Whether the page stands on a dark theme, followed as it changes. */
function useDark(): boolean {
  const now = () => document.body.dataset.theme === 'dark', [dark, set] = useState(now);
  useEffect(() => {
    const seen = new MutationObserver(() => set(now()));
    seen.observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
    return () => seen.disconnect();
  }, []);
  return dark;
}

/** The panel of settings, on the scales of Obsidian's own. */
function Panel({ look, set, tone, words, close }: { look: GraphLook; set(l: GraphLook): void; tone(t: Tone): string; words: [Tone, string][]; close(): void }) {
  const [open, unfold] = useState<string[]>(['Display']);
  const slide = (name: string, key: 'fade' | 'node' | 'line' | 'center' | 'repel' | 'link' | 'distance', min: number, max: number, step: number | 'any' = 'any') =>
    <label class="read-graph-slide">{name}<input type="range" min={min} max={max} step={step} value={look[key]} onInput={(e) => set({ ...look, [key]: Number(e.currentTarget.value) })} /></label>;
  const check = (name: string, key: 'deep' | 'names') => <label>{name}<input type="checkbox" checked={look[key]} onChange={(e) => set({ ...look, [key]: e.currentTarget.checked })} /></label>;
  const part = (name: string, rows: ComponentChildren) => {
    const on = open.includes(name);
    return <section><h3><button type="button" aria-expanded={on} onClick={() => unfold(on ? open.filter((x) => x !== name) : [...open, name])}><Icon n="chev" cls="chev" />{name}</button></h3>{on && <div>{rows}</div>}</section>;
  };
  return <div class="read-graph-panel" role="group" aria-label="Graph settings" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
    <button type="button" class="icon-btn read-graph-close" aria-label="Close the settings" onClick={close}><Icon n="x" /></button>
    {part('Display', <>{check('All levels', 'deep')}{check('Keep names in view', 'names')}{slide('Text fade threshold', 'fade', -3, 3, 0.1)}{slide('Node size', 'node', 0.1, 5)}{slide('Link thickness', 'line', 0.1, 5)}</>)}
    {part('Colours', words.map(([t, name]) => <label key={t}>{name}<input type="color" data-tone={t} value={tone(t)} onInput={(e) => set({ ...look, colours: { ...look.colours, [t]: e.currentTarget.value } })} /></label>))}
    {part('Forces', <>{slide('Center force', 'center', 0, 1)}{slide('Repel force', 'repel', 0, 20)}{slide('Link force', 'link', 0, 1)}{slide('Link distance', 'distance', 30, 500, 1)}</>)}
    <button type="button" class="btn btn-secondary btn-sm" onClick={() => set(LOOK)}>Restore defaults</button>
  </div>;
}

export interface GraphPageProps {
  store: Store; kind: ReadTreeKind;
  /** The tree's name for its top, and what the search looks through. */
  top: string; find: string;
  graph: Graph; root: string; query: URLSearchParams;
  /** The address with another node in the middle. */
  link(id: string): string;
  /** The words of each tone in this graph's legend, in its order; a tone that is not named is not in it. */
  words: Partial<Record<Tone, string>>;
  children?: ComponentChildren;
}

/** An entry's graph: its tree on the left, the graph with its search, its legend and its settings. */
export function GraphPage({ store, kind, top, find, graph, root, query, link, words, children }: GraphPageProps) {
  const [look, setLook] = useState<GraphLook>(() => ({ ...LOOK, ...kept<Partial<GraphLook>>(LOOK_KEY, {}) })), [only, light] = useState<Tone | ''>(''), [panel, setPanel] = useState(false);
  const dark = useDark(), ground = GROUNDS[dark ? 'dark' : 'light'], canvas = useRef<HTMLCanvasElement>(null), drawing = useRef<GraphDrawing | null>(null);
  const search = query.get('q') ?? '', lit = useMemo(() => searchGraph(graph, search), [graph, search]);
  const at = graph.nodes.get(root)?.hub ? root : graph.top;
  const now = useRef({ graph, link });
  now.current = { graph, link };
  useLayoutEffect(() => {
    const follow = (href: string) => { const a = document.createElement('a'); a.href = href; a.click(); };
    const d = new GraphDrawing(canvas.current!, {
      open: (id, tab) => { const href = now.current.graph.nodes.get(id)?.href; if (href) { if (tab) window.open(href, '_blank', 'noopener'); else location.hash = href; } },
      aside: (id) => { const to = now.current.graph.nodes.get(id)?.aside; if (to) follow(to); },
      root: (id) => { location.hash = now.current.link(id); },
    });
    drawing.current = d;
    return () => { d.stop(); drawing.current = null; };
  }, []);
  useLayoutEffect(() => { drawing.current?.show({ graph, root: at, look, ground, lit, only }); }, [graph, at, look, ground, lit, only]);
  const change = (l: GraphLook) => { setLook(l); keep(LOOK_KEY, l); };
  const part = useMemo(() => GraphDrawing.part({ graph, root: at, look }), [graph, at, look.deep]);
  const count = (t: Tone) => [...part.leaves, ...part.hubs].filter((n) => n.id !== at && graph.nodes.get(n.id)?.tone === t).length;
  const shown = TONES.filter((t) => words[t] && ((t !== 'hub' && t !== 'source') || count(t)));
  const tone = (t: Tone) => look.colours[t] ?? ground[t];
  const branches: Branch[] = useMemo(() => {
    const totals = under(graph);
    return [...graph.nodes.values()].filter((n) => n.hub && n.up !== undefined && n.id !== graph.top)
      .map((n) => ({ key: n.id, parent: n.up!, name: n.name, count: totals.get(n.id)?.size ?? 0, title: n.full ?? n.name }));
  }, [graph]);
  const total = useMemo(() => under(graph).get(graph.top)?.size ?? 0, [graph]);
  const seek = (value: string) => { const q = new URLSearchParams(location.hash.split('?')[1] ?? ''); if (value) q.set('q', value); else q.delete('q'); const r = store.state.route; if (r.view === 'entry') store.go({ ...r, query: q.toString() }, true); };
  const row = (e: Event): string | null => (e.target as HTMLElement).closest<HTMLElement>('[data-branch]')?.dataset.branch ?? null;
  return <div class="read-layout read-graph-layout" data-tree={branches.length ? 'on' : 'off'} style={{ '--graph-bg': ground.bg, '--graph-ink': ground.text }}
    onPointerOver={(e) => { const id = row(e); if (id !== null) drawing.current?.point(id); }} onPointerOut={(e) => { if (row(e) !== null) drawing.current?.point(null); }}>
    {branches.length > 0 && <ReadTree tree={kind} root={top} branches={branches} current={at} total={total} link={link} />}
    <section class="read-graph" aria-label={`${top} as a graph`} data-graph={kind} data-root={at}>
      <canvas ref={canvas} role="img" aria-label={`${graph.nodes.get(at)?.name ?? top}: ${shown.map((t) => `${count(t)} ${words[t]!.toLowerCase()}`).join(', ')}. The list shows the same as text.`} />
      <label class="read-graph-find"><input class="input" type="search" placeholder={find} aria-label={find} value={search} onInput={(e) => seek(e.currentTarget.value)} />
        {lit && <small role="status">{lit.size ? `${lit.size} found` : 'Nothing has these words'}</small>}</label>
      {children}
      <div class="read-graph-legend" role="group" aria-label="Colours">{shown.map((t) => <button key={t} type="button" data-tone={t} aria-pressed={only === t} title={only === t ? 'Show all alike' : `Light only: ${words[t]!}`}
        onClick={() => light(only === t ? '' : t)}><i style={{ background: tone(t) }} />{words[t]} <small>{count(t)}</small></button>)}</div>
      {panel ? <Panel look={look} set={change} tone={tone} words={shown.map((t) => [t, words[t]!])} close={() => setPanel(false)} />
        : <button type="button" class="icon-btn read-graph-gear" aria-label="Graph settings" onClick={() => setPanel(true)}><Icon n="gear" /></button>}
    </section>
  </div>;
}

/** An entry's address with other parts of its query, for the graph's links. */
export const entryHref = (entry: EntryRoute['entry'], query: URLSearchParams, rest = ''): string => formatRoute({ view: 'entry', entry, ...(rest ? { rest } : {}), ...(query.size ? { query: query.toString() } : {}) });
