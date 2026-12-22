// What master asked the coordinator for from this tab (a paper's read, a lesson's level, a math chapter): the hub
// carries the line and keeps none, so the tab remembers that it was sent, by a key of what was asked, for six hours or
// until what was asked shows (a worktree, an item in review, the merged file). Kept in the tab (sessionStorage
// `cortex-ui-read-asked`); a tab that cannot keep it still asks, and only forgets.
import { useEffect, useState } from 'preact/hooks';

export const ASKED_KEY = 'cortex-ui-read-asked';
const KEEP_MS = 6 * 3600_000;

/** One thing asked: what master saw as its name, and when the hub took the line. */
export interface Asked { title: string; at: number }

const fns = new Set<() => void>();

/** What the tab remembers as asked, by key; what is older than six hours is left out. */
export function askedNow(now: number = Date.now()): Record<string, Asked> {
  const out: Record<string, Asked> = {};
  try {
    const kept = JSON.parse(sessionStorage.getItem(ASKED_KEY) ?? '{}') as Record<string, Partial<Asked>> | null;
    for (const [key, a] of Object.entries(kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {})) {
      if (a && typeof a.title === 'string' && typeof a.at === 'number' && now - a.at < KEEP_MS) out[key] = { title: a.title, at: a.at };
    }
  } catch { /* nothing kept */ }
  return out;
}

function keep(next: Record<string, Asked>): void {
  try { sessionStorage.setItem(ASKED_KEY, JSON.stringify(next)); } catch { /* not kept */ }
  for (const fn of fns) { try { fn(); } catch { /* a view's own */ } }
}

/** Remembers that `key` was asked. */
export function markAsked(key: string, title: string, now: number = Date.now()): void { keep({ ...askedNow(now), [key]: { title, at: now } }); }

/** Forgets what was asked of these keys: it shows by itself now, or master lets it go. */
export function forgetAsked(...keys: string[]): void {
  const kept = askedNow();
  if (!keys.some((k) => k in kept)) return;
  for (const k of keys) delete kept[k];
  keep(kept);
}

/** What the tab remembers as asked, drawn again when it changes. */
export function useAsked(): Record<string, Asked> {
  const [, redraw] = useState(0);
  useEffect(() => { const fn = () => redraw((n) => n + 1); fns.add(fn); return () => { fns.delete(fn); }; }, []);
  return askedNow();
}
