// Which columns the review of a LaTeX source shows: both, the source beside its PDF (the default),
// or one of them alone across the whole width. Master picks it in the line under the review's head, or with the key
// l, which goes round the three; it is kept in this browser (`hub.latex.columns`) and holds for every
// LaTeX source, in every tab, until master picks another. Where the two have not the room beside each
// other the PDF stands under the source (styles/app.css), and one alone fills the pane.

export type Columns = 'both' | 'source' | 'pdf';

/** The three, in the order the head shows them and l goes round them, with their words and what each shows. */
export const COLUMNS: readonly (readonly [Columns, string, string])[] = [
  ['both', 'Both', 'The source and its PDF'],
  ['source', 'Source', 'The source alone, across the width'],
  ['pdf', 'PDF', 'The PDF alone, across the width'],
];

const KEY = 'hub.latex.columns';

/** What master last picked in this browser; both until master picks another. */
export function keptColumns(): Columns {
  try { const v = localStorage.getItem(KEY); return v === 'source' || v === 'pdf' ? v : 'both'; } catch { return 'both'; }
}

const heard = new Set<(c: Columns) => void>();

/** Keeps master's pick, and tells every review shown. */
export function keepColumns(c: Columns): void {
  try { if (c === 'both') localStorage.removeItem(KEY); else localStorage.setItem(KEY, c); } catch { /* a browser that keeps nothing: this tab still follows */ }
  for (const f of heard) f(c);
}

/** Hears every pick; gives back what stops it. A pick in another tab is heard too. */
export function onColumns(f: (c: Columns) => void): () => void {
  heard.add(f);
  const other = (e: StorageEvent) => { if (e.key === KEY || e.key === null) f(keptColumns()); };
  window.addEventListener('storage', other);
  return () => { heard.delete(f); window.removeEventListener('storage', other); };
}

/** The pick after `c`, as l goes round them. */
export const nextColumns = (c: Columns): Columns => COLUMNS[(COLUMNS.findIndex(([x]) => x === c) + 1) % COLUMNS.length]![0];
