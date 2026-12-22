// What master set in this browser: the theme, Notify, whether a review shows what changed since the
// approval, the projects unfolded in the side menu and the folders of their docs trees master
// unfolded. Kept in the browser's own storage; the hub holds none of it. A record of folded
// folders, which an earlier page kept while every folder stood open, is not read: it says nothing
// of what master unfolded, and it goes with the next thing kept.
export interface Prefs {
  theme: 'light' | 'dark';
  /** A browser notification when an item or a question comes to wait for master. Off until master turns it on. */
  notify: boolean;
  /** A review shows what changed since the approval, in place (h switches it). Shown until master hides it. */
  diff: boolean;
  /** Projects unfolded in the side menu. */
  open: Record<string, true>;
  /** Folders of a docs tree master unfolded, by `foldKey` (tree.ts); every other folder stands folded. */
  dirs: Record<string, true>;
}

const KEY = 'hub-ui';
/** At most this many unfolded projects and unfolded folders are kept: the newest stay. */
export const KEPT_FOLDS = 2000;
export const defaultPrefs = (): Prefs => ({ theme: 'light', notify: false, diff: true, open: {}, dirs: {} });

function flags(v: unknown): Record<string, true> {
  const out: Record<string, true> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const on = Object.entries(v as Record<string, unknown>).filter(([, x]) => x === true).slice(-KEPT_FOLDS);
  for (const [k] of on) out[k] = true;
  return out;
}

export function parsePrefs(text: string | null): Prefs {
  if (!text) return defaultPrefs();
  try {
    const v = JSON.parse(text) as Partial<Record<keyof Prefs, unknown>> | null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return defaultPrefs();
    return { theme: v.theme === 'dark' ? 'dark' : 'light', notify: v.notify === true, diff: v.diff !== false, open: flags(v.open), dirs: flags(v.dirs) };
  } catch {
    return defaultPrefs();
  }
}

export function loadPrefs(): Prefs {
  try { return parsePrefs(localStorage.getItem(KEY)); } catch { return defaultPrefs(); }
}

export function savePrefs(p: Prefs): void {
  const trim = (m: Record<string, true>) => flags(m);
  try { localStorage.setItem(KEY, JSON.stringify({ theme: p.theme, notify: p.notify, diff: p.diff, open: trim(p.open), dirs: trim(p.dirs) })); } catch { /* a browser that keeps nothing: the page still works */ }
}
