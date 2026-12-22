// The layout's numbers tried live (the gear's Layout part, ui/tune.tsx): how wide a document's table may be drawn, as a
// share of the text's width (`--table-share`), and whether a table that needs less room keeps to its content's width
// (`--table-fit`). Their built-in values stand in styles/layout.css, with every other number of the layout; what master
// tries here is set on the page's root over them and kept in this browser (`hub-ui-layout`), until Reset gives the
// page back its built-in values. Nothing here is sent anywhere.
const KEY = 'hub-ui-layout';

export type TableFit = 'content' | 'stretch';
export interface Tuned {
  /** A table's largest width, as a share of the text's width: 0.5 to 1. */
  tableShare?: number;
  tableFit?: TableFit;
}
/** The steps of the table's width the gear offers: 50% to 100%. */
export const SHARE_LEAST = 0.5, SHARE_MOST = 1, SHARE_STEP = 0.05;

/** A share held to its steps between the least and the most; undefined for what is no number. */
export function shareOf(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.round(Math.min(SHARE_MOST, Math.max(SHARE_LEAST, n)) / SHARE_STEP) / Math.round(1 / SHARE_STEP);
}

/** What the storage holds, read defensively: anything else is nothing tried. */
export function parseTuned(text: string | null): Tuned {
  try {
    const v = JSON.parse(text ?? '{}') as Record<string, unknown> | null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Tuned = {};
    const share = shareOf(v.tableShare);
    if (share !== undefined) out.tableShare = share;
    if (v.tableFit === 'content' || v.tableFit === 'stretch') out.tableFit = v.tableFit;
    return out;
  } catch { return {}; }
}

export function keptTuned(): Tuned {
  try { return parseTuned(localStorage.getItem(KEY)); } catch { return {}; }
}

/** Sets what was tried on the root, over the built-in values, and leaves the rest built in. */
export function applyTuned(t: Tuned, root: HTMLElement = document.documentElement): void {
  if (t.tableShare !== undefined) root.style.setProperty('--table-share', String(t.tableShare)); else root.style.removeProperty('--table-share');
  if (t.tableFit) root.style.setProperty('--table-fit', t.tableFit); else root.style.removeProperty('--table-fit');
  markWideTables(root);
}

/** Keeps what was tried in this browser and sets it on the page; nothing tried takes the key away. */
export function keepTuned(t: Tuned): void {
  try { if (t.tableShare === undefined && !t.tableFit) localStorage.removeItem(KEY); else localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* a browser that keeps nothing: the page still works */ }
  applyTuned(t);
}

/** The built-in values (styles/layout.css), as the page has them with nothing tried. */
export function builtIn(root: HTMLElement = document.documentElement): { tableShare: number; tableFit: TableFit } {
  const was = { share: root.style.getPropertyValue('--table-share'), fit: root.style.getPropertyValue('--table-fit') };
  root.style.removeProperty('--table-share');
  root.style.removeProperty('--table-fit');
  const cs = getComputedStyle(root);
  const share = shareOf(cs.getPropertyValue('--table-share')) ?? 1, fit: TableFit = cs.getPropertyValue('--table-fit').trim() === 'stretch' ? 'stretch' : 'content';
  if (was.share) root.style.setProperty('--table-share', was.share);
  if (was.fit) root.style.setProperty('--table-fit', was.fit);
  return { tableShare: share, tableFit: fit };
}

/** Marks a table that scrolls inside itself (`data-wide`: a dashed right edge and a shadow say there is more). */
export function markWideTables(root: ParentNode): void {
  for (const t of root.querySelectorAll<HTMLElement>('.table-wrap')) t.toggleAttribute('data-wide', t.scrollWidth > t.clientWidth + 1);
}

/** At the page's start, before its first paint: what this browser tried. */
export const startTuned = (): void => applyTuned(keptTuned());
