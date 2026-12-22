// The mermaid renderer (pele), loaded the first time a doc holds a diagram. Taken whole from the old page.
import { detectType, load, mount, parse, type Mounted, type MountOptions } from 'pele/lazy';
import type { FlowModel } from './diagram-map.ts';
import { sanitizeDiagramSvg } from './diagram-svg.ts';

export interface DiagramRenderer {
  update(source: string): void;
  refresh(): void;
  dispose(): void;
}

/** What pele read of a flowchart's source (its nodes, its edges in their order, its subgraphs); null for another kind,
 *  and for a source it does not read. */
function flowOf(source: string): FlowModel | null {
  try {
    const m = parse(source);
    if (m.type !== 'flowchart') return null;
    return { nodes: [...m.nodes.keys()], edges: m.edges.map((e) => ({ id: e.id ?? '', start: e.start, end: e.end })), groups: m.subgraphs.map((g) => ({ id: g.id, title: g.title })) };
  } catch { return null; }
}

/** The observed element survives Markdown redraws, including while another diagram type loads. `drawn` is told the
 *  kind drawn and, of a flowchart, what pele read of it. */
export function diagramRenderer(stage: HTMLElement, font: HTMLElement, prefix: string, hooks: {
  remember(): (() => void) | undefined;
  drawn(type: string, flow: FlowModel | null): void;
  failed(error: unknown): void;
  changed(): void;
}): DiagramRenderer {
  let handle: Mounted | undefined, restore: (() => void) | undefined, disposed = false, revision = 0, text = '';
  const fontSize = () => parseFloat(getComputedStyle(font).fontSize);
  let size = fontSize();
  const settled = () => {
    const back = restore;
    restore = undefined;
    back?.();
    hooks.changed();
  };
  const failed = (error: unknown) => {
    restore ??= hooks.remember();
    hooks.failed(error);
    settled();
  };
  const options = (): MountOptions => ({
    idPrefix: prefix, fontSize: size, responsive: false, zoom: false, images: false,
    linkSchemes: ['http', 'https', 'mailto'],
    sanitize(svg) {
      const drawing = sanitizeDiagramSvg(svg, prefix);
      restore ??= hooks.remember();
      return drawing;
    },
    onRender(result) { hooks.drawn(result.type, result.type === 'flowchart' ? flowOf(text) : null); settled(); },
    onError: failed,
  });
  const fonts = new ResizeObserver(() => {
    const next = fontSize();
    if (next === size) return;
    size = next;
    if (handle && !handle.error) handle.update(handle.source, options());
  });
  fonts.observe(font);
  return {
    update(source) {
      const current = ++revision;
      void load(detectType(source)).then(() => {
        if (disposed || current !== revision) return;
        size = fontSize();
        text = source;
        if (handle) handle.update(source, options());
        else handle = mount(stage, source, options());
      }).catch(error => { if (!disposed && current === revision) failed(error); });
    },
    refresh() { handle?.refresh(); },
    dispose() { disposed = true; fonts.disconnect(); handle?.destroy(); },
  };
}
