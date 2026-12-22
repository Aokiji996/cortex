// Mermaid blocks of a drawn doc. Each `[data-diagram]` block gets a stage, where pele draws it, and
// a button that switches between the drawing and its source. pele is loaded the first time a doc
// holds a diagram (pele.ts, a part of its own). The source stays the doc's text; the stage and the
// button are the page's own (`data-nodiff`), and no walk over the doc's text reads them. The doc is
// drawn anew only when its bytes change, so nothing here keeps a drawing over a redraw. Browser only.
//
// A comment is made on the drawing itself, where the doc takes comments (a review that is not read
// only): a click on a part of it (a node, an edge, an edge's words, a subgraph, any words drawn) asks
// the page for a comment on that part's words in the source, and a click on its empty ground for one
// on its whole source (the `doc-pick` event, taken by ui/review.tsx: the page's own menu and anchors).
// Where a part stands in the source is worked out in diagram-map.ts. A click is a press and a release
// on the same spot: a press that moved (the diagram scrolled sideways, a touch) is none, a link in a
// node stays a link, and a click with a modifier key is the browser's.
//
// | In the source | On the drawing |
// |---|---|
// | the mark of a comment not sent yet (`mark.hl`), made by a click here or by selecting the source | the part whose place holds it most closely is marked (`data-comments`); a mark in no part's place marks the whole stage. Hovering it says the comment's words, a click shows its card in the margin |
// | what changed since the approval (the source as it was: diff.ts `formerSource`) | a changed or new node, edge or subgraph is marked (`data-changed`); what the diagram holds no more is named in one line under it |
import { POINT_PX } from './anchor.ts';
import { flowChanges, lineChanges, partsAt, placeParts, type Drawn, type FlowModel, type Place, type Span } from './diagram-map.ts';
import { formerSource } from './diff.ts';
import { skipped } from './passage.ts';
import type { DiagramRenderer } from './pele.ts';
import { lostPart } from './parts.ts';

/** What a click on a diagram asks the page for: a comment on these characters of the doc, its menu at this place of the
 *  screen. Sent as the `doc-pick` event from the diagram's block. */
export interface DocPick { range: Range; x: number; y: number }

/** The text nodes of a block's source as the doc holds it now. */
function sourceNodes(code: HTMLElement): Text[] {
  const w = document.createTreeWalker(code, NodeFilter.SHOW_TEXT), out: Text[] = [];
  let n: Node | null;
  while ((n = w.nextNode())) if (!skipped(n)) out.push(n as Text);
  return out;
}

/** Whether the doc around a block takes comments. */
const commented = (block: HTMLElement): boolean => !!block.closest('.review:not([data-ro])');
/** Most lines the diagram held and holds no more that are named under it. */
const GONE_MOST = 6;

let sequence = 0;

class Diagram {
  private readonly block: HTMLElement;
  private readonly pre: HTMLElement;
  private readonly code: HTMLElement;
  private readonly source: string;
  private places = new Map<string, Place>();             // where each part of the drawing stands in the source
  private parts = new Map<string, Element[]>();          // the elements of each part
  private keys = new WeakMap<Element, string>();
  private note: HTMLElement | null = null;               // the line under the drawing: what it holds no more
  private over: string | null = null;
  private down: { x: number; y: number } | null = null;
  private readonly marks: MutationObserver;
  private readonly toggle = document.createElement('button');
  private readonly stage = document.createElement('div');
  private readonly font = document.createElement('span');
  private readonly prefix = 'doc-diagram-' + ++sequence;
  private error: HTMLElement | null = null;
  private renderer: DiagramRenderer | null = null;
  private closed = false;
  private ready = false;
  private sourceView = false;
  private readonly sizes: ResizeObserver;

  constructor(block: HTMLElement) {
    this.block = block;
    this.pre = block.querySelector<HTMLElement>(':scope > pre')!;
    this.code = this.pre.querySelector<HTMLElement>('code') ?? this.pre;
    this.source = sourceNodes(this.code).map((n) => n.data).join('');
    this.stage.className = 'doc-diagram-view';
    this.stage.id = this.prefix + '-drawing';
    this.toggle.className = 'btn btn-ghost btn-sm doc-diagram-toggle';
    this.toggle.type = 'button';
    this.toggle.setAttribute('aria-controls', this.stage.id);
    this.font.className = 'doc-diagram-font';
    this.stage.dataset.nodiff = this.toggle.dataset.nodiff = this.font.dataset.nodiff = '';
    this.toggle.onclick = (event) => {
      event.stopPropagation();
      this.sourceView = !this.sourceView;
      this.show();
      this.renderer?.refresh();
      this.overflow();
    };
    this.sizes = new ResizeObserver(this.overflow);
    this.sizes.observe(this.stage);
    this.stage.addEventListener('scroll', this.overflow, { passive: true });
    this.stage.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    this.stage.addEventListener('click', this.click);
    this.stage.addEventListener('pointerover', this.point);
    this.stage.addEventListener('pointerleave', this.point);
    // the marks of comments are set and taken off the source by the doc's viewer: the drawing follows them
    this.marks = new MutationObserver(() => this.mark());
    this.marks.observe(this.pre, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    block.prepend(this.toggle, this.stage, this.font);
    this.show();
  }

  start(): void {
    void import('./pele.ts').then(({ diagramRenderer }) => {
      if (this.closed) return;
      this.renderer = diagramRenderer(this.stage, this.font, this.prefix, {
        remember: () => undefined,
        drawn: (type, flow) => this.drawn(type, flow),
        failed: (error) => this.failed(error),
        changed: () => undefined,
      });
      this.renderer.update(this.source);
    }).catch((error: unknown) => { if (!this.closed) this.failed(error); });
  }

  dispose(): void {
    this.closed = true;
    this.sizes.disconnect();
    this.marks.disconnect();
    this.stage.removeEventListener('scroll', this.overflow);
    this.renderer?.dispose();
  }

  private drawn(type: string, flow: FlowModel | null): void {
    const svg = this.stage.querySelector('svg');
    if (svg && !svg.hasAttribute('aria-labelledby')) {
      const name = svg.querySelector(':scope > desc, .pele-title')?.textContent?.trim();
      const count = svg.querySelectorAll('.pele-node').length;
      svg.setAttribute('aria-label', name || `Diagram: ${type}${count ? ` with ${count} node${count === 1 ? '' : 's'}` : ''}`);
    }
    this.error?.remove();
    this.error = null;
    this.ready = true;
    if (svg) this.read(svg, flow);
    this.show();
    this.overflow();
    this.mark();
  }

  /** Finds the parts of the drawing and where each stands in the source; marks what changed since the approval. */
  private read(svg: SVGSVGElement, flow: FlowModel | null): void {
    this.parts = new Map();
    this.keys = new WeakMap();
    this.over = null;
    const drawn: Drawn[] = [];
    const add = (kind: Drawn['kind'], id: string, el: Element) => {
      const key = `${kind}:${id}`, had = this.parts.get(key);
      this.keys.set(el, key);
      if (had) had.push(el); else { this.parts.set(key, [el]); drawn.push({ key, kind, id, words: '' }); }
    };
    for (const el of svg.querySelectorAll('[data-id]')) {
      const c = el.classList;
      // a flowchart's parts are found by their ids; an edge and its words are one part, a subgraph and its title too
      const kind = !flow ? 'text' : c.contains('pele-node') ? 'node' : c.contains('pele-edge') || c.contains('pele-edge-label') ? 'edge'
        : c.contains('pele-cluster') || c.contains('pele-cluster-title') ? 'cluster' : 'text';
      add(kind, el.getAttribute('data-id') ?? '', el);
    }
    const said = (t: Element) => t.textContent?.trim() ?? '';
    for (const d of drawn) {
      for (const el of this.parts.get(d.key)!) {
        const texts = el.localName === 'text' ? [el] : [...el.querySelectorAll('text')].filter((t) => t.closest('[data-id]') === el);
        d.words = texts.map(said).find(Boolean) ?? '';
        if (d.words) break;
      }
    }
    // words drawn outside every named part, and further words inside one (a class's members, an entity's rows), are
    // parts of their own
    const named = new Map(drawn.map((d) => [d.key, d.words]));
    let bare = 0;
    for (const t of svg.querySelectorAll('text')) {
      const owner = t.closest('[data-id]'), words = said(t);
      if (!words || (owner && named.get(this.keys.get(owner) ?? '') === words)) continue;
      add('text', `#${bare++}`, t);
      drawn[drawn.length - 1]!.words = words;
    }
    this.places = placeParts(this.source, drawn, flow);
    for (const [key, els] of this.parts) {
      if (!this.places.has(key)) continue;
      for (const el of els) {
        el.setAttribute('data-part', key.slice(0, key.indexOf(':')));
        // an edge is a thin line: a wider one over it, not painted, takes the pointer
        const line = el.classList.contains('pele-edge') ? el.querySelector(':scope > path:not(.pele-marker)') : null;
        if (!line) continue;
        const hit = line.cloneNode(false) as Element;
        for (const a of [...hit.attributes]) if (a.name !== 'd') hit.removeAttribute(a.name);
        hit.setAttribute('class', 'doc-diagram-hit');
        el.append(hit);
      }
    }
    this.note?.remove();
    this.note = null;
    const was = formerSource(this.block);
    if (was === undefined) return;
    const ch = flow ? flowChanges(was, this.places, this.source) : lineChanges(was, this.places, this.source);
    for (const [how, keys] of [['changed', ch.changed], ['added', ch.added]] as const) for (const key of keys) for (const el of this.parts.get(key) ?? []) el.setAttribute('data-changed', how);
    const p = document.createElement('p');
    p.className = 'cap doc-diagram-gone';
    p.dataset.nodiff = '';
    if (ch.gone.length) {
      p.append('Removed: ');
      ch.gone.slice(0, GONE_MOST).forEach((words, i) => {
        const del = document.createElement('del');
        del.className = 'df-x';
        del.textContent = words;
        p.append(i ? ', ' : '', del);
      });
      if (ch.gone.length > GONE_MOST) p.append(` and ${ch.gone.length - GONE_MOST} more`);
    } else if (!ch.changed.length && !ch.added.length) p.textContent = 'Changed in its source only: no part of the drawing shows it.';
    if (!p.childNodes.length) return;
    this.stage.after(p);
    this.note = p;
  }

  /** The characters of the source from `at.s` up to `at.e`, as a range of the doc. */
  private rangeOf(at: Span): Range | null {
    const range = document.createRange();
    let pos = 0, open = false;
    for (const n of sourceNodes(this.code)) {
      const end = pos + n.data.length;
      if (!open && at.s < end) { range.setStart(n, Math.max(0, at.s - pos)); open = true; }
      if (open && at.e <= end) { range.setEnd(n, Math.max(0, at.e - pos)); return range; }
      pos = end;
    }
    return null;
  }

  /** The part of the drawing an element belongs to, when its place in the source is known. */
  private partAt(target: EventTarget | null): string | null {
    for (let el = target instanceof Element ? target : null; el && el !== this.stage; el = el.parentElement) {
      const key = this.keys.get(el);
      if (key) return this.places.has(key) ? key : null;
    }
    return null;
  }

  /** A click on a part asks for a comment on its words in the source; on the ground, on the whole source. */
  private click = (e: MouseEvent): void => {
    const down = this.down;
    this.down = null;
    if (!this.ready || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !commented(this.block)) return;
    if ((e.target as Element | null)?.closest?.('a[href]')) return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= POINT_PX) return;   // the press moved: not a click
    const key = this.partAt(e.target), place = key ? this.places.get(key) : undefined;
    const range = this.rangeOf(place ? place.at : { s: 0, e: this.source.length });
    if (!range) return;
    // the menu opens over a node or over words drawn; at the pointer on an edge, a subgraph or the ground
    const el = key && !/^(edge|cluster):/.test(key) ? this.parts.get(key)?.find((x) => x.getClientRects().length) : undefined;
    const box = el?.getBoundingClientRect();
    const detail: DocPick = { range, x: box ? box.left : e.clientX, y: box ? box.top : e.clientY };
    this.block.dispatchEvent(new CustomEvent('doc-pick', { bubbles: true, detail }));
    const ids = (key ? this.parts.get(key)?.[0] : this.stage)?.getAttribute('data-comments');
    if (ids) showCards(ids.split(' '));
  };

  /** The part under the pointer shows that a click takes it; a commented one says its comments. */
  private point = (e: PointerEvent): void => {
    const key = e.type !== 'pointerleave' && this.ready && commented(this.block) ? this.partAt(e.target) : null;
    if (key === this.over) return;
    for (const el of this.parts.get(this.over ?? '') ?? []) el.classList.remove('is-over');
    this.over = key;
    for (const el of this.parts.get(key ?? '') ?? []) el.classList.add('is-over');
    if (!key) return;
    const els = this.parts.get(key) ?? [], ids = els[0]?.getAttribute('data-comments');
    for (const el of els) {
      el.querySelector(':scope > title.doc-diagram-says')?.remove();
      const words = ids ? saysOf(ids.split(' ')) : '';
      if (!words) continue;
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.setAttribute('class', 'doc-diagram-says');
      title.textContent = words;
      el.prepend(title);
    }
  };

  /** Shows on the drawing the comments marked in the source: each on the part whose place holds its mark most
   *  closely, or on the whole stage. */
  private mark(): void {
    for (const el of [this.stage, ...this.stage.querySelectorAll('[data-comments]')]) { el.removeAttribute('data-comments'); el.removeAttribute('data-comment-kind'); }
    this.stage.removeAttribute('title');
    if (!this.ready) return;
    const found = new Map<string, { at: Span; kind: string }>();
    let pos = 0;
    for (const n of sourceNodes(this.code)) {
      // a mark may stand inside another: a comment on a part, and one on the whole diagram around it
      for (let m = n.data.trim() ? n.parentElement?.closest<HTMLElement>('mark.hl, .hl-lines') : null; m && this.pre.contains(m); m = m.parentElement?.closest<HTMLElement>('mark.hl, .hl-lines')) {
        const id = m.dataset.comment;
        if (id === undefined) continue;
        const lead = n.data.length - n.data.trimStart().length, at = { s: pos + lead, e: pos + n.data.trimEnd().length }, had = found.get(id);
        found.set(id, had ? { at: { s: Math.min(had.at.s, at.s), e: Math.max(had.at.e, at.e) }, kind: had.kind } : { at, kind: m.dataset.kind ?? '' });
      }
      pos += n.data.length;
    }
    for (const [id, m] of found) {
      const keys = partsAt(this.places, m.at), els = keys.length ? keys.flatMap((k) => this.parts.get(k) ?? []) : [this.stage];
      for (const el of els) {
        el.setAttribute('data-comments', [...(el.getAttribute('data-comments')?.split(' ') ?? []), id].join(' '));
        if (m.kind && !el.hasAttribute('data-comment-kind')) el.setAttribute('data-comment-kind', m.kind);
      }
    }
    const whole = this.stage.getAttribute('data-comments');
    if (whole) { const words = saysOf(whole.split(' ')); if (words) this.stage.title = words; }
  }

  private failed(error: unknown): void {
    if (!this.error) {
      this.error = document.createElement('div');
      this.error.className = 'cap doc-diagram-error';
      this.error.dataset.nodiff = '';
      this.block.prepend(this.error);
    }
    const message = lostPart(error) ? 'The diagram drawer could not be loaded; if the page was updated, reload the tab.' : error instanceof Error ? error.message : String(error);
    const lines = message.split(/[\r\n\u2028\u2029]+/).map((s) => s.trim()).filter(Boolean);
    this.error.textContent = `This diagram could not be drawn: ${lines.length > 1 ? `${lines[0]} ${lines.at(-1)}` : lines[0] || 'Unknown error.'}`;
    this.error.title = this.error.textContent;
    this.ready = false;
    this.stage.replaceChildren();
    this.note?.remove();
    this.note = null;
    this.show();
    this.mark();
  }

  /** Before it is drawn, and when it cannot be, the source shows; once drawn, the drawing or the source as chosen. */
  private show(): void {
    this.toggle.hidden = !this.ready;
    this.toggle.textContent = this.sourceView ? 'Diagram' : 'Source';
    this.stage.hidden = !this.ready || this.sourceView;
    if (this.note) this.note.hidden = this.stage.hidden;
    this.pre.hidden = this.ready && !this.sourceView;
  }

  private overflow = (): void => {
    if (this.stage.hidden) return;
    const remaining = this.stage.scrollWidth - this.stage.clientWidth;
    this.stage.toggleAttribute('data-wide', remaining > 1);
    this.stage.toggleAttribute('data-end', remaining > 1 && remaining - this.stage.scrollLeft <= 1);
  };
}

/** The cards of the comments not sent yet that a part of a drawing carries (`d:<id>`; `d:` is the one being written). */
const cardsOf = (ids: string[]): HTMLElement[] => ids.filter((id) => id.length > 2).flatMap((id) => [...document.querySelectorAll<HTMLElement>(`.review .cmt[data-draft="${CSS.escape(id.slice(2))}"]`)]);

/** What the comments on a part say, for its hint: their words as the margin shows them. */
function saysOf(ids: string[]): string {
  const said = cardsOf(ids).map((c) => c.querySelector('.cmt-text')?.textContent?.trim() ?? '').filter(Boolean);
  if (!said.length) return ids.includes('d:') ? 'The comment being written' : '';
  return `${said.length === 1 ? 'Your comment, not sent' : `Your ${said.length} comments, not sent`}: ${said.join(' · ')}`;
}

/** Shows the cards of a part's comments in the margin for a moment, as a click on a card shows its mark. */
function showCards(ids: string[]): void {
  const cards = cardsOf(ids);
  cards[0]?.scrollIntoView({ block: 'nearest' });
  for (const c of cards) c.classList.add('is-active');
  window.setTimeout(() => { for (const c of cards) c.classList.remove('is-active'); }, 1500);
}

/** Draws every diagram block under `root`; answers what lets them go. */
export function drawDiagrams(root: HTMLElement): () => void {
  // a component call of a progress page (`data-call`) is drawn by present.ts
  const all = [...root.querySelectorAll<HTMLElement>('[data-diagram]:not([data-call])')].filter((b) => b.querySelector(':scope > pre')).map((b) => new Diagram(b));
  for (const d of all) d.start();
  return () => { for (const d of all) d.dispose(); };
}
