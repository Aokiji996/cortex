// A drawn doc's pictures, looked at closely (51): a click, or Enter on a picture, opens it over the
// page on the same stage as a picture's review (zoom, pan, ground). Escape, the close button or a
// click outside the picture closes it, and the focus goes back to the picture in the doc. And a
// picture of a doc that is cut short or damaged (52) is not drawn: the page's short notice stands in
// its place ("loss.png could not be drawn whole: it is cut short."). Called once a doc is drawn
// (src/ui/viewers/doc.tsx); answers how to let the doc go.
import { render } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { compositionKey } from '../keys.ts';
import { damageOf, undrawnShort } from '../pictures.ts';
import { turnsNamed } from '../text.ts';
import { actual, FIT, STEP, zoomAt, type View } from '../zoom.ts';
import { Icon } from './icons.tsx';
import { Words } from './parts.tsx';
import { BgTools, keptBg, Stage, ZoomTools, type Bg, type Geo } from './stage.tsx';

let place: HTMLElement | null = null, opener: HTMLElement | null = null;

/** What the bytes of a doc's picture tell, by its address: read once while the page stays, not at every drawing. */
const told = new Map<string, Promise<Uint8Array | null>>();
function bytesOf(src: string): Promise<Uint8Array | null> {
  let p = told.get(src);
  if (!p) {
    p = fetch(src, { cache: 'no-store' }).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))))).then((b) => new Uint8Array(b), () => null);
    if (told.size > 200) told.clear();
    told.set(src, p);
  }
  return p;
}

/** The path a picture's address names (`asset?item=&path=`). */
const pathOf = (img: HTMLImageElement): string => { try { return new URL(img.src).searchParams.get('path') ?? ''; } catch { return ''; } };

/** Makes the pictures of a drawn doc open larger, and guards them. `read(path)` is the hub's address of a picture the
 *  doc names (the doc's guards already chose it). `open`, when given, opens a picture in its stead of this lightbox (a
 *  progress page's, in the component library's view: present.ts). */
export function pictures(root: HTMLElement, _read: (path: string) => string, open: (img: HTMLImageElement) => void = openLightbox): () => void {
  let live = true;
  const imgs = [...root.querySelectorAll<HTMLImageElement>('img')];
  for (const img of imgs) {
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    img.setAttribute('aria-label', `Look at the picture closely: ${img.alt || 'a picture'}`);
    img.dataset.zoom = '';
    guard(img, () => live);
  }
  const click = (e: MouseEvent) => {
    const img = (e.target as Element).closest?.<HTMLImageElement>('img[data-zoom]');
    if (!img || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (getSelection()?.toString()) return;             // a selection that ends on a picture is a selection
    e.preventDefault();
    open(img);
  };
  const key = (e: KeyboardEvent) => {
    if (compositionKey(e)) return;
    const img = (e.target as Element).closest?.<HTMLImageElement>('img[data-zoom]');
    if (img && (e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); open(img); }
  };
  root.addEventListener('click', click);
  root.addEventListener('keydown', key);
  return () => { live = false; root.removeEventListener('click', click); root.removeEventListener('keydown', key); };
}

/** A picture of the doc that the browser could not draw, or not whole, stands as the page's short notice: what its
 *  bytes tell, from an attribute, so the doc's text (what a comment's passage is found in) stays as it was. */
function guard(img: HTMLImageElement, live: () => boolean): void {
  const path = pathOf(img);
  if (!path || /\.svg$/i.test(path)) return;
  const off = (bytes: Uint8Array | null, damage: string | null) => {
    if (!live() || !img.isConnected) return;
    const why = undrawnShort(path, bytes, damage), note = document.createElement('span');
    note.className = 'pic-off';
    note.setAttribute('role', 'img');
    note.setAttribute('aria-label', why);
    note.dataset.why = why;
    note.dataset.nodiff = '';
    note.title = path;
    img.replaceWith(note);
  };
  const look = (failed: boolean) => void bytesOf(img.src).then(async (b) => {
    const damage = b ? await damageOf(b) : null;
    if (failed || damage) off(b, damage);
  });
  if (img.complete && img.src) { if (img.naturalWidth) look(false); }      // a picture that failed is named by the doc itself (pictureFailed)
  else img.addEventListener('load', () => look(false), { once: true });
}

export function openLightbox(img: HTMLImageElement): void {
  closeLightbox(false);
  opener = img;
  place = document.createElement('div');
  place.className = 'lb-place';
  document.body.append(place);
  const path = pathOf(img);
  render(<Lightbox src={img.currentSrc || img.src} alt={img.alt} path={path} />, place);
  window.addEventListener('hashchange', away);
}

const away = () => closeLightbox(false);              // master went elsewhere (Back, a link): the picture goes with the place

export function closeLightbox(back = true): void {
  window.removeEventListener('hashchange', away);
  if (!place) return;
  render(null, place);
  place.remove();
  place = null;
  if (back && opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}

function Lightbox({ src, alt, path }: { src: string; alt: string; path: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(FIT), [bg, setBg] = useState<Bg>(keptBg), [geo, setGeo] = useState<Geo>({ pic: { w: 0, h: 0 }, port: { w: 0, h: 0 } });
  useLayoutEffect(() => { box.current?.querySelector<HTMLElement>('.stage')?.focus({ preventScroll: true }); }, []);
  const name = path || alt || 'Picture';
  const key = (e: KeyboardEvent) => {
    e.stopPropagation();                                // the page behind takes no key while the picture is open
    if (compositionKey(e)) return;
    if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); return; }
    if (e.key === 'Tab') {                              // the focus stays inside
      const all = [...box.current!.querySelectorAll<HTMLElement>('button, [tabindex="0"]')].filter((el) => !el.hasAttribute('disabled'));
      const i = all.indexOf(document.activeElement as HTMLElement), next = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : (i === all.length - 1 ? 0 : i + 1);
      e.preventDefault();
      all[next]?.focus();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).closest('.stage')) return;      // the stage took its own
    const k: Record<string, () => void> = {
      '+': () => setView(zoomAt(view, STEP, geo.pic, geo.port)), '=': () => setView(zoomAt(view, STEP, geo.pic, geo.port)), '-': () => setView(zoomAt(view, 1 / STEP, geo.pic, geo.port)),
      '0': () => setView(FIT), '1': () => setView(actual(view, geo.pic, geo.port)),
    };
    if (k[e.key]) { e.preventDefault(); k[e.key]!(); }
  };
  return <div class="lb" ref={box} role="dialog" aria-modal="true" aria-label={`The picture ${name}`} onKeyDown={key}
    onPointerDown={(e) => { if (e.target === e.currentTarget) closeLightbox(); }}>
    <div class="lb-bar">
      <Icon n="image" /><span class="lb-name" title={turnsNamed(name)}><Words text={name} /></span>{alt && alt !== name && <span class="lb-alt cap"><Words text={alt} /></span>}
      <span class="spacer" />
      <ZoomTools view={view} geo={geo} onView={setView} />
      <BgTools bg={bg} onBg={setBg} />
      <button type="button" class="icon-btn lb-close" aria-label="Close" title="Close  (Esc)" onClick={() => closeLightbox()}><Icon n="x" /></button>
    </div>
    <div class="lb-body" onPointerDown={(e) => { if (e.target === e.currentTarget) closeLightbox(); }}>
      <Stage layers={[{ key: 'pic', src, alt: alt || name }]} view={view} onView={setView} bg={bg} label={`The picture ${name}`} fill onGeo={setGeo} onOutside={() => closeLightbox()} />
    </div>
  </div>;
}
