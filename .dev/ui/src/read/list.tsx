// The keys of a list of the read views, as the old lists had them: while the focus is in the
// list, `j` `k` ↑ ↓ move through its rows (`[data-read-row]`), Enter opens the focused row's link
// (`a[data-read-open]`), `/` goes to the list's search (`input[type="search"]`) and Esc out of it,
// all before the page's own keys (read/viewkeys.ts `useViewKeys`). A view adds its own keys (`more`):
// they are asked first, with the focused row. The page's `u` acts only when the focus is in no list.
import type { RefObject } from 'preact';
import { useViewKeys, type KeyPress } from './viewkeys.ts';

const ROW = '[data-read-row]';

/** Whether the focus is in the list under `root`. */
export const focusIn = (root: HTMLElement | null): boolean => !!root && !!document.activeElement && root.contains(document.activeElement);

/** The list keys of the list under `root`. `more`: the view's own keys, asked first with the focused row; true when taken.
 *  Keys of a box (the search) are the box's, but Esc. */
export function useReadList(root: RefObject<HTMLElement | null>, more?: (p: KeyPress, row: HTMLElement | null) => boolean): void {
  useViewKeys((p) => {
    const box = root.current;
    if (!box || !focusIn(box)) return false;
    const target = document.activeElement as HTMLElement, row = target.closest<HTMLElement>(ROW);
    if (more?.(p, row)) return true;
    if (target.matches('input, textarea, select, [contenteditable]')) {
      if (p.key !== 'Escape') return false;
      (row ?? box.querySelector<HTMLElement>(ROW) ?? box).focus();
      return true;
    }
    if (p.alt) return false;
    if (p.key === '/') { const search = box.querySelector<HTMLElement>('input[type="search"]'); if (!search) return false; search.focus(); return true; }
    if (p.key === 'Enter' && row === target) { const a = row.querySelector<HTMLAnchorElement>('a[data-read-open]'); if (!a) return false; a.click(); return true; }
    const by = p.key === 'j' || p.key === 'ArrowDown' ? 1 : p.key === 'k' || p.key === 'ArrowUp' ? -1 : 0;
    if (!by) return p.key === 'u';                       // inside a list, u is the list's: the page's u waits for the focus to leave it
    const rows = [...box.querySelectorAll<HTMLElement>(ROW)].filter((r) => !r.closest('[hidden]'));
    const at = row ? rows.indexOf(row) : -1, next = rows[at < 0 ? (by > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, at + by))];
    next?.focus();
    return true;
  });
}

/** While the focus is in no box and no list (on the page itself), `j` or ↓ goes to the first row of the list under `root`,
 *  `k` or ↑ to its last and `/` to its search, so the list's keys work without a click first. The page's `u` still acts
 *  from there. */
export function useFirstRow(root: RefObject<HTMLElement | null>): void {
  useViewKeys((p) => {
    const box = root.current, at = document.activeElement;
    if (!box || p.alt || (at && at !== document.body && at.id !== 'main')) return false;
    if (p.key === '/') { const search = box.querySelector<HTMLElement>('input[type="search"]'); if (!search) return false; search.focus(); return true; }
    const by = p.key === 'j' || p.key === 'ArrowDown' ? 1 : p.key === 'k' || p.key === 'ArrowUp' ? -1 : 0;
    if (!by) return false;
    const rows = [...box.querySelectorAll<HTMLElement>(ROW)].filter((r) => !r.closest('[hidden]'));
    const row = by > 0 ? rows[0] : rows.at(-1);
    if (!row) return false;
    row.focus();
    return true;
  });
}
