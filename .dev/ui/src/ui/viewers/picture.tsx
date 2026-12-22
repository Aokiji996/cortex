// A picture under review, in one column, fed the bytes the page read so that master's decision names
// exactly what is on screen. It stands on a stage (ui/stage.tsx): fitted to the column, zoomed with
// the buttons, + - 0 1, Ctrl and the wheel or a double click, panned by a drag once it is larger, on
// a light, dark or checkered ground. A picture that changed since master approved it is compared
// with the version approved (or, never approved, with the one at the merge base):
//
// | Mode | Shows |
// |---|---|
// | Swipe (the first) | the version approved under the one now, a handle between them, one column |
// | Blink | the two in turn; f flips them by hand |
// | Side by side | the two side by side, zoom and pan locked together |
//
// The mode master picks is kept in this browser (`hub.picture.compare`); h hides and shows the
// comparison in every mode, as on a doc. "Comment on a region" draws a box (a drag) or a point (a
// click) on the picture; the region's menu offers Comment, Explain and Approve. The comments'
// regions stand on the picture as boxes.
//
// Before it is drawn, its bytes are looked at (src/pictures.ts): a picture cut short or damaged is
// not drawn, and one the browser drew as one flat colour is said so. Such a picture is approved only
// with the button ("Approve unseen", "Approve as drawn"), never with the key a.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isPoint, rectFrom } from '../../anchor.ts';
import { shortName } from '../../names.ts';
import { NO_BASE, NOTHING, offerFlip, offerSteps, offerZoom } from '../../changes.ts';
import { animated, damageKnown, damageOf, flatColour, flatWhy, pictureType, undrawnWhy } from '../../pictures.ts';
import type { Open } from '../../store.ts';
import { size } from '../../text.ts';
import type { PictureRegion } from '../../types.ts';
import { actual, FIT, placement, STEP, zoomAt, type Box, type View } from '../../zoom.ts';
import { Icon } from '../icons.tsx';
import { Empty } from '../parts.tsx';
import { usePhone } from '../phone.tsx';
import { BgTools, keptBg, Stage, ZoomTools, type At, type Bg, type Geo } from '../stage.tsx';

export type Mode = 'swipe' | 'blink' | 'sides';
const MODES: readonly [Mode, string, string][] = [
  ['swipe', 'Swipe', 'The version you approved under the one now, with a handle to drag across'],
  ['blink', 'Blink', 'The version you approved and the one now in turn; f flips them'],
  ['sides', 'Side by side', 'The two side by side, zoomed and moved together'],
];
const MODE_KEY = 'hub.picture.compare';
/** The way master last chose to compare a picture, in this browser; Swipe until master picks another. */
export function keptMode(): Mode {
  try { const v = localStorage.getItem(MODE_KEY); return v === 'blink' || v === 'sides' ? v : 'swipe'; } catch { return 'swipe'; }
}
const keepMode = (m: Mode) => { try { localStorage.setItem(MODE_KEY, m); } catch { /* a browser that keeps nothing */ } };

/** The region to draw on the picture of a comment master has not sent (`d:<id>`), or of the one being written (`d:`).
 *  A comment master sent is not drawn. */
export interface PictureMark { id: string; anchor: PictureRegion; kind?: 'explain' | 'approve'; words: string }

/** What the picture is compared with: nothing to compare (`off`: not in review, deleted), a first review (`first`), a
 *  version approved the hub does not keep (`none`), the same bytes (`same`), or another picture (`ready`). */
type Compare = 'off' | 'first' | 'none' | 'same' | 'ready';

function compareOf(o: Open): Compare {
  if (o.ro || o.gone) return 'off';
  if (o.pictureBase === undefined) return 'first';
  if (o.pictureBase === null) return 'none';
  return o.pictureBase.hash === o.hash ? 'same' : 'ready';
}

/** A blob address for bytes, let go when they change or the viewer goes. */
function useBlob(bytes: ArrayBuffer | undefined, type: string): string {
  const url = useMemo(() => (bytes ? URL.createObjectURL(new Blob([bytes], { type })) : ''), [bytes, type]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

/** What is wrong with a picture's bytes (src/pictures.ts `damageOf`): what their structure tells at once, and their
 *  picture data once it is read; `checking` until then. */
export function useDamage(bytes: ArrayBuffer | undefined): { checking: boolean; damage: string | null } {
  const now = bytes ? damageKnown(new Uint8Array(bytes)) : null, [, bump] = useState(0);
  useEffect(() => {
    if (!bytes || now !== undefined) return;
    let live = true;
    void damageOf(new Uint8Array(bytes)).then(() => { if (live) bump((n) => n + 1); });
    return () => { live = false; };
  }, [bytes]);
  return now === undefined ? { checking: true, damage: null } : { checking: false, damage: now };
}

const px = (b: Box | undefined) => (b ? `${b.w.toLocaleString('en')} × ${b.h.toLocaleString('en')} px` : '');
const pct = (v: number) => `${(v * 100).toFixed(4)}%`;
/** Where a region stands over its picture, in fractions of it. */
const placeOf = (r: PictureRegion['rect']) => (isPoint(r) ? `left:${pct(r[0])};top:${pct(r[1])}` : `left:${pct(r[0])};top:${pct(r[1])};width:${pct(r[2])};height:${pct(r[3])}`);

export function PictureView({ o, name, marks, onRegion, diff, onChanges, onUnseen, say, href }: {
  o: Open; name: string; marks: PictureMark[];
  /** A region master drew; without it no region can be drawn (a picture not in review). */
  onRegion?(r: PictureRegion): void;
  /** The comparison is shown (h hides it). */
  diff: boolean;
  /** What the head counts: 1 (changed), 0 (the same), NO_BASE (a first review) or NOTHING (with why). */
  onChanges?(n: number, why?: string): void;
  /** The bytes could not be drawn, or were drawn as one flat colour, or (null) were drawn. */
  onUnseen?(how: 'undrawn' | 'flat' | null): void;
  /** Words for master, in the page's notice. */
  say(words: string): void;
  /** The hub's address of the file, for a new tab. */
  href: string;
}) {
  const path = shortName(o.item), type = pictureType(o.item), nowUrl = useBlob(o.bytes, type);
  const baseBytes = o.pictureBase ? o.pictureBase.bytes : undefined, wasUrl = useBlob(baseBytes, type);
  const compare = compareOf(o), comparing = compare === 'ready' && diff;
  const fromBase = o.baseFrom === 'baseline';
  const wasWords = fromBase ? 'At the merge base' : 'As you approved it';

  // the bytes are looked at before they are drawn: a picture cut short is drawn in part, or blank, and the browser says nothing
  const { checking, damage } = useDamage(o.bytes);
  const [failed, setFailed] = useState<ArrayBuffer | null>(null), broken = !!damage || (!!o.bytes && failed === o.bytes);
  const [flat, setFlat] = useState<{ bytes: ArrayBuffer; colour: string } | null>(null), flatNow = flat && flat.bytes === o.bytes ? flat.colour : '';
  const moves = useMemo(() => (o.bytes ? animated(new Uint8Array(o.bytes)) : false), [o.bytes]);
  const bytesNow = useRef(o.bytes);
  bytesNow.current = o.bytes;
  const tellUnseen = useRef(onUnseen);
  tellUnseen.current = onUnseen;
  useEffect(() => { if (!checking) tellUnseen.current?.(broken ? 'undrawn' : flatNow ? 'flat' : null); }, [checking, broken, flatNow, o.n]);
  const onFailed = (key: string) => { if (key === 'now' && o.bytes) setFailed(o.bytes); };
  const onDrawn = (key: string, img: HTMLImageElement) => {
    const bytes = o.bytes;
    if (key !== 'now' || moves || !bytes) return;
    void img.decode().then(async () => {
      if (bytesNow.current !== bytes) return;
      const colour = await drawnColour(img, bytes, type);
      if (colour && bytesNow.current === bytes) setFlat({ bytes, colour });
    }, () => { if (bytesNow.current === bytes) setFailed(bytes); });
  };

  const tell = useRef(onChanges);
  tell.current = onChanges;
  useEffect(() => {
    if (compare === 'off') return;
    if (compare === 'first') tell.current?.(NO_BASE);
    else if (compare === 'none') tell.current?.(NOTHING, 'The picture as you approved it was not kept, so nothing is compared.');
    else tell.current?.(compare === 'ready' ? 1 : 0);
  }, [compare]);

  const [view, setView] = useState<View>(FIT), [bg, setBg] = useState<Bg>(keptBg), [keptNow, setModeNow] = useState<Mode>(keptMode);
  // a phone's window has no drag for the handle, and nothing moves in it by itself: the two stand one under the other, or
  // take turns at a press; what is chosen there is not kept for the desk
  const phone = usePhone(), [phoneMode, setPhoneMode] = useState<Mode>('sides'), mode = phone ? phoneMode : keptNow;
  const [geo, setGeo] = useState<Geo>({ pic: { w: 0, h: 0 }, port: { w: 0, h: 0 } }), [dims, setDims] = useState<Record<string, Box>>({});
  const natural = (key: string, b: Box) => setDims((d) => (d[key]?.w === b.w && d[key]?.h === b.h ? d : { ...d, [key]: b }));
  const setMode = (m: Mode) => { if (phone) { setPhoneMode(m); return; } setModeNow(m); keepMode(m); };
  const [swipe, setSwipe] = useState(0.5), [flipped, setFlipped] = useState(false), [playing, setPlaying] = useState(true);
  useEffect(() => {                                      // the blink: the two in turn, until master flips them by hand
    if (!comparing || mode !== 'blink' || !playing) return;
    const t = window.setInterval(() => setFlipped((x) => !x), 800);
    return () => window.clearInterval(t);
  }, [comparing, mode, playing]);
  useEffect(() => { setFlipped(false); setPlaying(!phone); }, [mode, comparing, phone]);

  // the page's keys: + - 0 1 zoom, f flips in Blink, n and p say a picture is compared whole (src/changes.ts)
  const live = useRef({ view, geo, comparing, mode, compare, broken, checking });
  live.current = { view, geo, comparing, mode, compare, broken, checking };
  useLayoutEffect(() => offerZoom({
    ready: () => !live.current.checking && !live.current.broken && live.current.geo.pic.w > 0,
    by: (d) => setView(zoomAt(live.current.view, d > 0 ? STEP : 1 / STEP, live.current.geo.pic, live.current.geo.port)),
    fit: () => setView(FIT),
    own: () => setView(actual(live.current.view, live.current.geo.pic, live.current.geo.port)),
  }), []);
  useLayoutEffect(() => offerFlip({
    flip: () => {
      const l = live.current;
      if (l.compare !== 'ready') return `${name} is not compared: f flips a changed picture between the version you approved and now, in Blink.`;
      if (!l.comparing) return 'The comparison is hidden: h shows it, and in Blink f flips the two.';
      if (l.mode !== 'blink') return 'f flips the two pictures in Blink: choose Blink above the picture.';
      setPlaying(false); setFlipped((x) => !x);
      return '';
    },
  }), [name]);
  useLayoutEffect(() => offerSteps({ step: () => { say('A picture is compared as a whole: h shows or hides the comparison, and in Blink f flips the two.'); return 0; } }), []);

  // regions: drawn on the picture as it is now, in Side by side or with the comparison hidden
  const offers = !!onRegion && !broken && !checking, canMark = offers && !!dims.now && (!comparing || mode === 'sides');
  const [marking, setMarking] = useState(false), [drawing, setDrawing] = useState<PictureRegion['rect'] | null>(null);
  useEffect(() => { if (!canMark) { setMarking(false); setDrawing(null); } }, [canMark]);
  const shownSize = (): Box => {                         // the picture as drawn now, in screen pixels: a press under 4 of them is a point
    const g = live.current.geo, s = g.pic.w ? placement(live.current.view, g.pic, g.port).scale : 1;
    return { w: Math.max(1, g.pic.w * s), h: Math.max(1, g.pic.h * s) };
  };
  const onMarking = (a: At, b: At, done: boolean) => {
    const shown = shownSize(), rect = rectFrom(a, b, shown.w, shown.h);
    if (!done) { setDrawing(rect); return; }
    setDrawing(null); setMarking(false);
    if (dims.now) onRegion?.({ rect, size: [dims.now.w, dims.now.h] });
  };
  const overlay = <>
    {marks.map((m) => <span key={m.id} class="pic-region pic-mark" data-comment={m.id} data-draft="" data-kind={m.kind}
      data-point={isPoint(m.anchor.rect) ? '' : undefined} style={placeOf(m.anchor.rect)} title={m.words} />)}
    {drawing && <span class="pic-region pic-mark is-drawing" data-point={isPoint(drawing) ? '' : undefined} style={placeOf(drawing)} />}
  </>;
  const keyOnStage = (e: KeyboardEvent) => { if (e.key === 'Escape' && marking) { e.preventDefault(); e.stopPropagation(); setMarking(false); setDrawing(null); } };
  const marker = marking ? { marking: onMarking, onKey: keyOnStage } : {};
  const hint = marking && !phone && <span class="pill pic-tag pic-hint" data-at="left">Drag a box, or click a point · Esc stops</span>;

  if (checking) return <figure class="imgview" data-checking=""><Empty icon="image" title="Reading the picture" text={`The page checks that ${name} is whole before it draws it.`} /></figure>;
  if (broken) return <figure class="imgview" data-undrawn="">
    <Empty icon="image" title="This picture cannot be shown in the page" text={undrawnWhy(path, new Uint8Array(o.bytes ?? new ArrayBuffer(0)), damage)}>
      {onUnseen && <p class="muted">Approve unseen approves the file as it stands, though you never saw it; the <kbd>a</kbd> key does not approve a picture you could not see.</p>}
      <p><a class="btn btn-secondary btn-sm" href={href} target="_blank" rel="noopener noreferrer"><Icon n="external" />Open it in a new tab</a></p>
    </Empty>
  </figure>;

  const label = `The picture ${path}`, frame = comparing ? dims.now : undefined;      // the version before is drawn in the frame of now
  const common = { view, onView: setView, bg, onNatural: natural, onFailed, onDrawn, frame };
  const now = { key: 'now', src: nowUrl, alt: path, overlay: !comparing || mode === 'sides' ? overlay : undefined };
  const then = { key: 'was', src: wasUrl, alt: `${path}: ${wasWords.toLowerCase()}` };
  let stage;
  if (!comparing || !wasUrl) stage = <Stage {...common} layers={[now]} label={label} onGeo={setGeo} {...marker}>{hint}</Stage>;
  else if (mode === 'sides') stage = <div class="pic-sides">
    <figure class="pic-side" data-side="was"><figcaption class="cap">{wasWords}</figcaption><Stage {...common} layers={[then]} label={`${label}: ${wasWords.toLowerCase()}`} /></figure>
    <figure class="pic-side" data-side="now"><figcaption class="cap">Now</figcaption><Stage {...common} layers={[now]} label={`${label} as it is now`} onGeo={setGeo} {...marker}>{hint}</Stage></figure>
  </div>;
  else if (mode === 'swipe') stage = <Stage {...common} layers={[then, { ...now, clip: swipe }]} label={`${label}: now over the version before`} onGeo={setGeo}>
    <Handle at={swipe} onAt={setSwipe} />
    <span class="pill pic-tag" data-at="left">{wasWords}</span><span class="pill pic-tag" data-at="right">Now</span>
  </Stage>;
  else stage = <Stage {...common} layers={[{ ...then, hidden: !flipped }, { ...now, hidden: flipped }]} label={`${label}: the version before and now in turn`} onGeo={setGeo}>
    <span class="pill pic-tag" data-at="left" aria-live="polite" data-shows={flipped ? 'was' : 'now'}>{flipped ? wasWords : 'Now'}</span>
  </Stage>;

  const sizes = comparing && wasUrl
    ? <span class="pic-sizes cap"><span><b>{wasWords}</b> {px(dims.was)}{dims.was ? ' · ' : ''}{size(baseBytes?.byteLength ?? 0)}</span><Icon n="arrow" /><span><b>Now</b> {px(dims.now)}{dims.now ? ' · ' : ''}{size(o.bytes?.byteLength ?? 0)}</span></span>
    : <span class="pic-sizes cap"><b class="pic-name">{name}</b>{dims.now ? ` · ${px(dims.now)}` : ''} · {size(o.bytes?.byteLength ?? 0)}</span>;
  return <figure class="imgview" data-compare={comparing ? mode : undefined} data-flat={flatNow ? '' : undefined} data-was={compare}>
    {flatNow && <div class="pic-note" role="note">
      <Icon n="alert" />
      <div>
        <p>{flatWhy(path, flatNow, dims.now ?? { w: 0, h: 0 })}</p>
        {onUnseen && <p class="muted">The <kbd>a</kbd> key does not approve it: Approve as drawn, if you press it, approves the file as it stands.</p>}
        <p><a class="btn btn-secondary btn-sm" href={href} target="_blank" rel="noopener noreferrer"><Icon n="external" />Open it in a new tab</a></p>
      </div>
    </div>}
    {phone && sizes}
    <div class="pic-bar" data-marking={marking ? '' : undefined}>
      {phone && marking && <span class="ph-says" role="status">{drawing ? 'Now tap the opposite corner' : 'Tap one corner of the place, then the opposite one'}</span>}
      {!phone && sizes}
      <span class="spacer" />
      {compare === 'ready' && <div class="zt pic-modes" role="group" aria-label="How the two are compared">
        {MODES.filter(([m]) => !phone || m !== 'swipe').map(([m, words, title]) => <button type="button" key={m} class="btn btn-ghost btn-sm" data-mode={m} aria-pressed={mode === m} title={title} onClick={() => setMode(m)}>{!phone ? words : m === 'sides' ? 'Both' : 'In turn'}</button>)}
      </div>}
      {comparing && mode === 'blink' && <div class="zt" role="group" aria-label="Blink">
        {!phone && <button type="button" class="btn btn-ghost btn-sm" data-act="blink-play" aria-pressed={!playing} onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>}
        <button type="button" class="btn btn-ghost btn-sm" data-act="blink-flip" title="Show the other one  (f)" onClick={() => { setPlaying(false); setFlipped(!flipped); }}>Flip<kbd>f</kbd></button>
      </div>}
      {offers && <button type="button" class="btn btn-ghost btn-sm pic-mark-btn" aria-pressed={marking} disabled={!canMark}
        title={canMark ? 'Draw a box on the picture, or click a point, and write a comment on it' : 'Choose Side by side, or hide the comparison (h), to draw a region'}
        onClick={() => { setMarking(!marking); setDrawing(null); }}><Icon n={phone && marking ? 'x' : 'region'} /><span class="mark-words">{phone && marking ? 'Stop' : 'Comment on a region'}</span></button>}
      <ZoomTools view={view} geo={geo} onView={setView} />
      <BgTools bg={bg} onBg={setBg} />
    </div>
    {compare === 'ready' && !diff && <p class="cap muted pic-line" role="status">The comparison is hidden. h shows it.</p>}
    {stage}
    <figcaption class="vh">{path} · {size(o.bytes?.byteLength ?? 0)}</figcaption>
  </figure>;
}

/** The swipe's handle: dragged, or moved with the arrow keys, between the version before (left of it) and now (right). */
function Handle({ at, onAt }: { at: number; onAt(v: number): void }) {
  const grab = useRef(false);
  const to = (e: PointerEvent) => {
    const box = (e.currentTarget as HTMLElement).closest('.stage')!.getBoundingClientRect();
    onAt(Math.min(1, Math.max(0, (e.clientX - box.left) / (box.width || 1))));
  };
  return <div class="pic-swipe" style={`left:${(at * 100).toFixed(3)}%`}>
    <button type="button" class="pic-handle" role="slider" aria-label="Where the version before ends and now begins" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(at * 100)} aria-valuetext={`${Math.round(at * 100)}% the version before`}
      onPointerDown={(e) => { grab.current = true; (e.currentTarget as Element).setPointerCapture(e.pointerId); e.preventDefault(); }}
      onPointerMove={(e) => { if (grab.current) to(e); }} onPointerUp={() => { grab.current = false; }}
      onKeyDown={(e) => {
        const by: Record<string, number> = { ArrowLeft: -0.05, ArrowRight: 0.05, Home: -1, End: 1 };
        if (by[e.key] === undefined) return;
        e.preventDefault(); e.stopPropagation();
        onAt(Math.min(1, Math.max(0, at + by[e.key]!)));
      }}><Icon n="chev" cls="flip" /><Icon n="chev" /></button>
  </div>;
}

declare const __FLAT_WORKER__: string | undefined;      // the worker's file, named by build.mjs

/** The one colour a drawn picture has, from its bytes, looked at in the page's worker (src/flat-worker.ts) so that the
 *  page answers meanwhile: what it said, or undefined when it could not decode them or there is no worker. */
function flatAway(bytes: ArrayBuffer, type: string, w: number, h: number): Promise<string | null | undefined> {
  if (typeof __FLAT_WORKER__ === 'undefined' || typeof Worker === 'undefined') return Promise.resolve(undefined);
  return new Promise((done) => {
    let worker: Worker;
    try { worker = new Worker(new URL(__FLAT_WORKER__, location.href).href); } catch { done(undefined); return; }
    const end = (v: string | null | undefined) => { window.clearTimeout(late); worker.terminate(); done(v); };
    const late = window.setTimeout(() => end(undefined), 60_000);
    worker.onmessage = (e: MessageEvent<{ colour?: string | null; failed?: boolean }>) => end(e.data.failed ? undefined : e.data.colour ?? null);
    worker.onerror = () => end(undefined);
    worker.postMessage({ bytes: bytes.slice(0), type, w, h });
  });
}

/** The one colour a drawn picture has, if it has one: read from a copy of at most about a million pixels, made in the
 *  page's worker; a picture the worker cannot decode is scaled from its drawing on the page. Null when it has more than
 *  one colour, or cannot be read. */
async function drawnColour(img: HTMLImageElement, bytes: ArrayBuffer, type: string): Promise<string | null> {
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !h) return null;
  const away = await flatAway(bytes, type, w, h);
  if (away !== undefined) return away;
  const k = Math.min(1, Math.sqrt(1e6 / (w * h))), cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.imageSmoothingQuality = 'high';
  try { g.drawImage(img, 0, 0, cw, ch); return flatColour(g.getImageData(0, 0, cw, ch).data); } catch { return null; }
}
