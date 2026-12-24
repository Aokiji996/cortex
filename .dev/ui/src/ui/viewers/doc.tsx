// A markdown doc drawn: its text as the page's own markup (markdown.ts, sanitize.ts), pictures (one the
// hub does not serve is named in its place), wide tables
// that scroll and say so, formulas drawn (math.ts), mermaid diagrams drawn (diagram.ts), the
// passages of comments marked, and what changed since master last approved the doc drawn in place
// (diff.ts: the approved text drawn too and compared, block by block, then word by word). The
// markup is set in a layout effect, and only there, from the clean markup each time the doc's
// bytes change; the marks of comments are taken off and set again when the comments change. Its
// pictures open larger on a click (ui/lightbox.tsx; a progress page's in the component library's view, present.ts). A progress page's component calls are drawn in place (present.ts);
// while a 3D viewer of it is enabled, a line over the doc says so and offers "Disable all".
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { NO_BASE, offerSteps } from '../../changes.ts';
import { drawDiagrams } from '../../diagram.ts';
import { markChanges, propertyChanges, stepChange } from '../../diff.ts';
import { renderDoc, type DocContext } from '../../markdown.ts';
import { drawMath } from '../../math.ts';
import { markPassage } from '../../passage.ts';
import { keepTopBlock, topBlock } from '../../place.ts';
import { disableAll, drawCalls, enlargeInPart } from '../../present.ts';
import { sanitize } from '../../sanitize.ts';
import { plural } from '../../text.ts';
import { markWideTables } from '../../tune.ts';
import type { Passage } from '../../types.ts';
import { openLightbox, pictures as enlargeable } from '../lightbox.tsx';

/** The passage to mark of a comment master has not sent: `id` is `d:<id>`, or `d:` for the one being written; `kind` the
 *  comment's (`explain`, `approve`), set on its mark as `data-kind`. A comment master sent is not marked, save one on a
 *  paper's source, kept with the paper's PDF until the writer deals with it (`sent`, `id` `c:<id>`): a solid line. */
export interface TextMark { id: string; anchor: Passage; kind?: 'explain' | 'approve'; sent?: boolean }

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

/** The head of a text: its path, and the doc's properties folded under it. */
export function Head({ path, properties }: { path: string; properties: [string, string][] }) {
  const at = <span class="fm-path"><span class="dir">{dirOf(path)}</span>{nameOf(path)}</span>;
  if (!properties.length) return <div class="fm">{at}</div>;
  return <details class="fm">
    <summary>{at}<span class="fm-more">{plural(properties.length, 'property').replace('propertys', 'properties')}</span></summary>
    <dl>{properties.map(([k, v]) => <><dt>{k}</dt><dd>{v}</dd></>)}</dl>
  </details>;
}

/** Takes every comment's mark off a drawn text. */
export function clearMarks(root: HTMLElement): void {
  for (const m of root.querySelectorAll('mark.hl')) m.replaceWith(...m.childNodes);
  for (const el of root.querySelectorAll<HTMLElement>('.hl-lines')) { el.classList.remove('hl-lines'); delete el.dataset.comment; delete el.dataset.draft; delete el.dataset.sent; delete el.dataset.kind; }
  root.normalize();
}

/** Marks the unsent comments' passages (`data-draft`); answers where each was found (null: not in the text). */
export function markAll(root: HTMLElement, marks: TextMark[]): Record<string, [number, number] | null> {
  const found: Record<string, [number, number] | null> = {};
  for (const m of marks) {
    found[m.id.slice(2)] = markPassage(root, m.anchor, { comment: m.id, ...(m.sent ? { sent: '' } : { draft: '' }), ...(m.kind ? { kind: m.kind } : {}) });
  }
  return found;
}

/** A picture the hub does not serve: the next place a wiki embed names is tried, and when none is left the picture
 *  is named in its place, as markdown.ts names one it does not load. The name is the page's (`data-nodiff`): no passage
 *  reads it. */
export function pictureFailed(img: HTMLImageElement, pictures: string): void {
  const [next, ...rest] = (img.dataset.try ?? '').split(' ').filter(Boolean);
  const tried = [...(img.dataset.tried ? img.dataset.tried.split('\n') : []), new URL(img.src).searchParams.get('path') ?? img.src];
  if (next && next.startsWith(pictures)) {
    img.dataset.tried = tried.join('\n');
    if (rest.length) img.dataset.try = rest.join(' '); else delete img.dataset.try;
    img.src = next;
    return;
  }
  const off = document.createElement('span');
  off.className = 'img-off';
  off.dataset.nodiff = '';
  off.title = `Not in the openspec folder at ${tried.join(', ')}`;
  off.textContent = `image not loaded: ${img.alt || tried[0]}`;
  img.replaceWith(off);
}

export function DocView({ text, before, ctx, pictures, marks, onPlaced, onChanges }: {
  text: string; ctx: DocContext; pictures: string; marks: TextMark[];
  /** The text as master approved it; null: nothing to compare. */
  before: string | null;
  onPlaced(found: Record<string, [number, number] | null>): void;
  /** The number of changes drawn, or NO_BASE. */
  onChanges?(n: number): void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const files = [...ctx.files].join('\n'), media = ctx.present?.mediaBase ?? '';
  const [enabled, setEnabled] = useState(0);            // the 3D viewers of the page that are enabled now
  const out = useMemo(() => {
    const r = renderDoc(text, ctx);
    return { html: sanitize(r.html, pictures, media), properties: r.properties };
  }, [text, ctx.path, files, pictures, media]);
  const was = useMemo(() => {
    if (before === null) return null;
    const r = renderDoc(before, ctx);
    return { html: sanitize(r.html, pictures, media), properties: r.properties };
  }, [before, ctx.path, files, pictures, media]);
  const marksKey = JSON.stringify(marks);

  useLayoutEffect(() => {                              // the doc itself, its changes, tables, formulas, diagrams
    const root = body.current;
    if (!root) return;
    root.innerHTML = out.html;
    const n = was ? markChanges(root, was.html, propertyChanges(was.properties, out.properties)) : NO_BASE;
    for (const t of root.querySelectorAll<HTMLElement>('.table-wrap')) t.style.setProperty('--cols', t.dataset.cols ?? '1');
    markWideTables(root);
    for (const img of root.querySelectorAll('img')) img.addEventListener('error', () => pictureFailed(img, pictures));
    const stopMath = drawMath(root);
    const stop = drawDiagrams(root);
    const stopCalls = ctx.present ? drawCalls(root, ctx, setEnabled) : null;
    // a progress page's pictures open in the component library's view, as in its export; any other doc's in the lightbox
    const letPictures = enlargeable(root, (w) => ctx.assetUrl(w), ctx.present ? (img) => void enlargeInPart(img).then((ok) => { if (!ok) openLightbox(img); }) : undefined);
    onChanges?.(n);
    return () => { stop(); stopCalls?.(); stopMath?.(); letPictures(); };
  }, [out.html, was]);

  useLayoutEffect(() => {                              // the comments' passages
    const root = body.current;
    if (!root) return;
    clearMarks(root);
    onPlaced(markAll(root, marks));
  }, [out.html, was, marksKey]);

  useEffect(() => {                                    // the place read, kept when the pane takes another width
    const root = body.current, scroller = root?.closest<HTMLElement>('.pane-scroll');
    return root && scroller ? keepTopBlock(scroller, () => topBlock(scroller, root)) : undefined;
  }, []);

  useEffect(() => (onChanges ? offerSteps({ step: (d) => (body.current ? stepChange(body.current, d) : 0) }) : undefined), []);

  return <article class="doc md">
    <Head path={ctx.path} properties={out.properties} />
    {enabled > 0 && <div class="doc-live" role="status">
      <span class="cap muted">{plural(enabled, '3D viewer')} enabled</span>
      <button type="button" class="btn btn-secondary btn-sm" data-act="disable-all" title="Frees every enabled 3D viewer of this page: its 3D surface, its workers and its scene" onClick={() => disableAll()}>Disable all</button>
    </div>}
    <div class="doc-body annotatable" ref={body} />
    {!text.trim() && <p class="doc-empty muted">This doc is empty.</p>}
  </article>;
}
