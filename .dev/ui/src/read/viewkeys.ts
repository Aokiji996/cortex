// The keys of the read views: a view that takes keys before the page's own (a list's `j k / Enter`, the Console's and
// Candidates' rows, Learn's `h n p` and Alt+E) registers a handler with `useViewKeys`. One keydown listener of the
// document, in its capture phase, asks the handlers, the view shown last first, while neither the list of keys nor the
// settings is open and neither Ctrl nor Meta is held; the view decides where the focus must be. A handler answers true
// when it took the press: its default is prevented, so the page's own listener (src/ui/keys.tsx) passes it over.
import { useEffect, useRef } from 'preact/hooks';
import { compositionKey, pageKey } from '../keys.ts';
import type { KeyHandler } from '../keyreg.ts';
import type { Store } from '../store.ts';

export type { KeyPress } from '../keyreg.ts';

const views: KeyHandler[] = [];
let watched: Store | null = null;

function onKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || !views.length || watched?.state.pop) return;
  const target = e.target as Element | null;
  if (compositionKey(e) && target?.closest?.('input, textarea, select, [contenteditable], .qcard')) return;     // an input method typing in a box: its own
  const p = { key: pageKey(e), alt: e.altKey, shift: e.shiftKey, repeat: e.repeat, event: e };
  for (const h of [...views].reverse()) if (h(p)) { e.preventDefault(); return; }
}

/** Starts the one listener, once for the page; the store says whether the list of keys or the settings is open. */
export function watchViewKeys(store: Store): void {
  if (watched) return;
  watched = store;
  document.addEventListener('keydown', onKey, true);
}

/** A view's keys while the view is shown; the handler of the last drawing is the one asked. */
export function useViewKeys(h: KeyHandler): void {
  const now = useRef(h);
  now.current = h;
  useEffect(() => {
    const mine: KeyHandler = (p) => now.current(p);
    views.push(mine);
    return () => { const i = views.indexOf(mine); if (i >= 0) views.splice(i, 1); };
  }, []);
}
