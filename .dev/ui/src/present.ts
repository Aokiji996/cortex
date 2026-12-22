// The component calls of a drawn progress page. Each `[data-call]` block (markdown.ts) keeps its source as the doc's
// text and gets a stage, the page's own (`data-nodiff`), where the component library's component is drawn
// (.dev/present). The library is React and this page is Preact, so its components are a part of the page of their own
// (.dev/present/part, built apart and copied beside the page's parts), loaded the first time a page holds a call. The
// page draws the Markdown; that part draws only the calls: the text around them is selected, commented and compared as
// in any document.
//
// What master reads of a call is its drawing and its caption. The caption is the call's own words (markdown.ts): it is
// selected and commented on like any sentence, and a changed caption is marked in it; the library draws none here.
// The rest of the source is hidden until there is a reason to show it (doc.css): the component could not be drawn, a
// comment stands on the source, or master pressed the source switch, a small button the component's figure shows among
// its own tools, in its top right corner. A call that is new, changed or removed since master was shown it is no such
// reason: it is drawn (a removed one as it was), with one word above it, "New", "Changed" or "Removed", in the diff's
// colours and gone with the changes hidden; its switch shows its source, with what changed marked in it. Browser only.
import { mediaPath, type DocContext } from './markdown.ts';
import { lostPart } from './parts.ts';
import { skipped } from './passage.ts';

/** The part's script and stylesheet, as the build names them; null when the page was built without the part. */
declare const __PRESENT_PART__: { js: string; css: string } | null;

type Theme = 'light' | 'dark';
interface Mounted { unmount(): void; setTheme(theme: Theme): void }
interface Part {
  mount(calls: { stage: HTMLElement; name: string; source: string; line: number; tools?: HTMLElement }[], files: { fileUrl(written: string): string }, theme: Theme): Mounted;
  disableAllViewers(): void;
  enabledViewers(): number;
  onViewersChange(listener: () => void): () => void;
  /** Absent from a part built before it (a tab that loaded an older part). */
  enlargePicture?(picture: { src: string; alt: string; label: string; theme: Theme; opener: HTMLElement }): () => void;
}

let part: Promise<Part> | null = null, loaded: Part | null = null;
function loadPart(): Promise<Part> {
  if (!__PRESENT_PART__) return Promise.reject(new Error('this page was built without the component part (.dev/present/part.sh)'));
  const { js, css } = __PRESENT_PART__;
  if (!document.querySelector('link[data-present-part]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(css, document.baseURI).href;
    link.dataset.presentPart = '';
    document.head.append(link);
  }
  part ??= (import(new URL(js, document.baseURI).href) as Promise<Part>).then((p) => (loaded = p), (e: unknown) => { part = null; throw e; });
  return part;
}

const themeNow = (): Theme => (document.body.dataset.theme === 'dark' ? 'dark' : 'light');

/** Where the hub serves a file a progress page names: one of the project's media (`media/…`), else a picture of the
 *  `openspec` folder, as the doc's own pictures. */
export function callFile(ctx: DocContext, written: string): string {
  const media = ctx.present ? mediaPath(written) : null;
  return media !== null ? ctx.present!.mediaUrl(media) : ctx.assetUrl(written);
}

let closePicture: (() => void) | null = null;

/** Opens a progress page's picture enlarged in the component library's own view (the part's `enlargePicture`), the same
 *  view an exported page opens a picture in: as large as the window allows, zoomed at the pointer by the wheel, moved by a
 *  drag, its pixels sharp past 1:1 and the pixel under the pointer named. The label is the picture's caption (the doc's
 *  own `.doc-caption` beside it), else its words. Answers false when the part cannot be had or has no such view (a part
 *  built before it): the caller then opens its own lightbox. */
export async function enlargeInPart(img: HTMLImageElement): Promise<boolean> {
  let p: Part;
  try { p = await loadPart(); } catch { return false; }
  if (!p.enlargePicture || !img.isConnected) return !!p.enlargePicture;
  const caption = img.closest('.doc-fig')?.querySelector('.doc-caption')?.textContent?.trim();
  closePicture?.();
  const close = p.enlargePicture({ src: img.currentSrc || img.src, alt: img.alt, label: caption || img.alt || 'The picture', theme: themeNow(), opener: img });
  const away = () => { window.removeEventListener('hashchange', away); close(); };
  window.addEventListener('hashchange', away);              // master went elsewhere (Back, a link): the picture goes too
  closePicture = away;
  return true;
}

/** Disables every 3D viewer enabled on the page: each frees its 3D surface, its workers and its scene. */
export function disableAll(): void { loaded?.disableAllViewers(); }

/** A call's source as the file holds it: the text of its block without what was removed since the approval and is
 *  shown struck in it. */
function sourceOf(pre: HTMLElement): string {
  let out = '';
  const w = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (!skipped(n)) out += (n as Text).data;
  return out;
}

const SOURCE_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/></svg>';

/** The page's own tools for one call, which its figure places among its tools: the switch that shows and hides the
 *  call's source. */
function toolsOf(block: HTMLElement): HTMLElement {
  const tools = document.createElement('span'), flip = document.createElement('button');
  tools.className = 'doc-call-tools';
  tools.dataset.nodiff = '';
  flip.type = 'button';
  flip.className = 'doc-call-tool';
  flip.dataset.act = 'call-source';
  flip.innerHTML = SOURCE_ICON;
  const say = () => {
    const shown = block.hasAttribute('data-source'), words = shown ? 'Hide the source' : 'Show the source';
    flip.setAttribute('aria-label', words);
    flip.title = words;
    flip.setAttribute('aria-pressed', String(shown));
  };
  flip.onclick = (event) => {
    event.stopPropagation();
    block.toggleAttribute('data-source');
    say();
  };
  say();
  tools.append(flip);
  return tools;
}

/** Draws every component call under `root`; answers what lets them go. `onEnabled` is told how many 3D viewers of the
 *  page are enabled, whenever that changes. */
export function drawCalls(root: HTMLElement, ctx: DocContext, onEnabled?: (n: number) => void): () => void {
  const blocks = [...root.querySelectorAll<HTMLElement>('[data-call]')].filter((b) => b.querySelector(':scope > pre'));
  if (!blocks.length) return () => undefined;
  let closed = false, mounted: Mounted | null = null, unheard: (() => void) | null = null;
  const calls = blocks.map((block) => {
    const pre = block.querySelector<HTMLElement>(':scope > pre')!, stage = document.createElement('div');
    // a call removed since the approval is drawn as it was, from its source as it was (all of it struck)
    const gone = block.classList.contains('df-x');
    stage.className = 'doc-call-view';
    stage.dataset.nodiff = '';
    block.prepend(stage);
    return { block, stage, name: block.dataset.call ?? '', source: gone ? pre.textContent ?? '' : sourceOf(pre), line: Number(/^(\d+)-/.exec(pre.dataset.l ?? '')?.[1] ?? 0), tools: toolsOf(block) };
  });
  const seen = new MutationObserver(() => mounted?.setTheme(themeNow()));
  seen.observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
  void loadPart().then((p) => {
    if (closed) return;
    mounted = p.mount(calls, { fileUrl: (written) => callFile(ctx, written) }, themeNow());
    if (onEnabled) unheard = p.onViewersChange(() => onEnabled(p.enabledViewers()));
  }).catch((error: unknown) => {
    if (closed) return;
    const lost = lostPart(error);
    for (const c of calls) {
      c.block.dataset.failed = '';                      // its source is what is left to read
      c.stage.className = 'cap doc-diagram-error';
      c.stage.textContent = lost ? 'The components could not be loaded; if the page was updated, reload the tab.' : `This component could not be drawn: ${error instanceof Error ? error.message : String(error)}`;
    }
  });
  return () => {
    closed = true;
    seen.disconnect();
    unheard?.();
    mounted?.unmount();
    onEnabled?.(0);
  };
}
