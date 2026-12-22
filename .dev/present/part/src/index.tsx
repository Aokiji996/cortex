// The component library as a part of the hub's page, with a React of its own: the page (Preact)
// draws a progress page's Markdown itself and hands this part only the component calls, each
// with the element to draw in. They are all drawn from ONE React root, through portals, so one
// host and one live budget cover the page, and the page's own text around them stays the page's:
// selecting it, a comment's anchor and the marks of what changed work as in any document.
//
// What the library's reading rules do for a call in a built site (linkCall,
// ../../components/src/reading/media.ts) is done here for the hub: the attributes read, the
// defaults filled, each file given as the page writes it and loaded from where the hub says.
// A still picture is never named: nothing makes one for the hub. A caption is not drawn here: the
// page draws it itself, as the call's own text, which is selected and commented on
// (`drawsCaptions`). A call may bring an element of the page's own tools, which its figure places
// among its tools.
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Chart } from '../../components/src/components/Chart';
import { Compare } from '../../components/src/components/Compare';
import { Enlarged } from '../../components/src/components/Enlarged';
import { FigureTools } from '../../components/src/components/Figure';
import { Html } from '../../components/src/components/Html';
import { Image } from '../../components/src/components/Image';
import { PointCloud } from '../../components/src/components/PointCloud';
import { Splat } from '../../components/src/components/Splat';
import { Stopped } from '../../components/src/components/Stopped';
import { Svg } from '../../components/src/components/Svg';
import { Video } from '../../components/src/components/Video';
import { Zoomable } from '../../components/src/components/Zoomable';
import { createLiveBudget } from '../../components/src/host/budget';
import { HostContext, type Host } from '../../components/src/host/context';
import { findComponent } from '../../components/src/registry';
import '../../components/src/theme.css';

export { disableAllViewers, enabledViewers, onViewersChange } from '../../components/src/components/three/switch';

/** One component call of a drawn page. */
export interface Call {
  /** The element the component is drawn in. */
  stage: HTMLElement;
  /** The call's name (`chart`, `compare`). */
  name: string;
  /** The call as the page writes it: its one line, or the block with its marker lines. */
  source: string;
  /** Its first line in the page's file, counted from 1. */
  line: number;
  /** An element holding the page's own tools for this call; its figure places it among its tools. */
  tools?: HTMLElement;
}

/** Where the hub serves a file a page names. */
export interface Files {
  /** The hub's address of a file, by its path as the page writes it (`media/clip.mp4`). */
  fileUrl(written: string): string;
}

/** The calls of one page, drawn. */
export interface Mounted {
  unmount(): void;
  setTheme(theme: Theme): void;
}

type Theme = 'light' | 'dark';

/** The components a page calls, by the name table's component names. */
const COMPONENTS: Record<string, (props: any) => ReactNode> = { Chart, Svg, Html, Splat, PointCloud, Video, Compare };

/**
 * Reads a call's braces as the page's Markdown reader for a built site does: `name="value"`,
 * `name='value'`, `name=value`, and a name alone, which is the empty text.
 */
export function readBraces(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_:][\w:.-]*)(?:=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`{}]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out[m[1]!] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/** A call's first line in its parts: the label in brackets and the braces' text. */
const HEAD = /^:{2,}[a-z-]+(?:\[([^\]]*)\])?(?:\{([^}]*)\})?\s*$/;

/** A call written inside a block: its name, its label in brackets and its braces' text. */
const ITEM = /^::([a-z-]+)(?:\[([^\]]*)\])?(?:\{([^}]*)\})?$/;

/** The element one call draws; null for a name the table does not hold. */
function elementOf(call: Call): ReactNode {
  const spec = findComponent(call.name);
  if (!spec) return null;
  const rows = call.source.split('\n');
  const head = HEAD.exec(rows[0]!.trim()) ?? [];
  const written = readBraces(head[2] ?? '');
  const values: Record<string, unknown> = {};
  // An attribute the component does not have is left out, as the reading rules leave it.
  for (const attribute of spec.attributes) {
    const value = written[attribute.name] ?? attribute.default;
    if (value !== undefined) values[attribute.name] = value;
  }
  if (spec.form === 'container' && head[1] !== undefined) values.label = head[1];
  values.line = String(call.line);
  let children: ReactNode[] = [];
  if (spec.form === 'container') {
    // A block's items are its image lines, each a picture or a video by its file's ending, and
    // the calls written inside it (`::chart[Ours]{src=…}`), each its own component with its
    // label as its words.
    const closed = /^:{3,}\s*$/.test((rows.at(-1) ?? '').trim());
    const inner = rows.slice(1, closed ? -1 : undefined);
    inner.forEach((row, i) => {
      const line = String(call.line + 1 + i);
      const item = ITEM.exec(row.trim());
      const inside = item && findComponent(item[1]!);
      if (item && inside && inside.form === 'leaf') {
        const written = readBraces(item[3] ?? '');
        const own: Record<string, unknown> = { key: children.length, line };
        for (const attribute of inside.attributes) {
          const value = written[attribute.name] ?? attribute.default;
          if (value !== undefined) own[attribute.name] = value;
        }
        children.push(createElement(COMPONENTS[inside.component]!, own, item[2] ?? ''));
        return;
      }
      for (const m of row.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
        children.push(createElement(Image, { key: children.length, src: decoded(m[2]!), alt: m[1], line }));
      }
    });
  }
  return createElement(COMPONENTS[spec.component]!, values, ...children);
}

/** An address as the file's path: `my%20plot.png` names `my plot.png`. */
function decoded(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function Islands(props: { calls: { call: Call; element: ReactNode }[]; files: Files; theme: Theme; bind(set: (theme: Theme) => void): void }) {
  const [theme, setTheme] = useState(props.theme);
  useEffect(() => props.bind(setTheme), []);
  // One budget for the page: at most eight components live at once, those on the screen.
  const [requestLive] = useState(() => createLiveBudget({ max: 8 }));
  const [assetUrl] = useState(() => (path: string) => props.files.fileUrl(path));
  const host: Host = { target: 'docs', exporting: false, theme, scale: () => 1, assetUrl, requestLive, drawsCaptions: true };
  return createElement(
    HostContext.Provider,
    { value: host },
    props.calls.map(({ call, element }, i) => createPortal(createElement(Stopped, null, createElement(FigureTools.Provider, { value: call.tools }, element)), call.stage, String(i))),
  );
}

/**
 * Draws the calls of one page, each in its own element.
 *
 * @param calls - The page's calls.
 * @param files - Where the hub serves a file the page names.
 * @param theme - The page's theme now; `setTheme` of the answer follows a change.
 * @returns What takes the drawings away again, freeing every live component.
 */
export function mount(calls: Call[], files: Files, theme: Theme): Mounted {
  const made = calls.map((call) => ({ call, element: elementOf(call) }));
  const root = createRoot(document.createElement('div'));
  let set: (theme: Theme) => void = () => undefined;
  root.render(createElement(Islands, { calls: made, files, theme, bind: (s) => (set = s) }));
  return { unmount: () => root.unmount(), setTheme: (t) => set(t) };
}

/** A picture of the page's own text (a progress page's `![…](media/…)`, which the page draws itself) to enlarge. */
export interface Picture {
  /** Its address, as the page's `<img>` loads it. */
  src: string;
  alt: string;
  /** What the view says at its top: the picture's caption, else its words. */
  label: string;
  theme: Theme;
  /** Where the focus goes back when the view closes: the picture in the page. */
  opener: HTMLElement;
}

/**
 * Opens a picture of the page enlarged over it, in the library's own view (Enlarged, Zoomable), the
 * same the exported site opens a picture in: the hub's pictures and the export's are looked at
 * alike. Escape, Close or a click on the ground closes it, and the focus goes back to the picture.
 *
 * @returns What closes it from outside (the page left).
 */
export function enlargePicture(picture: Picture): () => void {
  const root = createRoot(document.createElement('div'));
  let open = true;
  // Unmounted after the event that closes it, never inside React's handling of it.
  const close = () => {
    if (!open) return;
    open = false;
    queueMicrotask(() => root.unmount());
  };
  root.render(
    createElement(
      Enlarged,
      { label: picture.label, theme: picture.theme, onClose: close, returnFocus: { current: picture.opener } },
      createElement(Zoomable, { picture: { kind: 'img', src: picture.src, alt: picture.alt }, onGround: close }),
    ),
  );
  return close;
}
