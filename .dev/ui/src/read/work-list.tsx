// The keys of the Console's and Candidates' lists (as the old lists had them). Their rows stand in
// groups: the tasks, a task's preview rows, a run's candidates. `j` `k` ↑ ↓ move among the rows of the focused row's
// group; from the page itself (the focus in no row) they go to the first or the last row. Each group has one Tab stop,
// the row last focused in it, so Tab enters and leaves a group in one step. Enter on a focused row opens its link
// (`a[data-read-open]`), `/` goes to the search. A view's own keys (`command`) are asked first, with the focused row.
// The keys of a box master types in are the box's; inside a dialog or a confirmation the list takes none.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { useViewKeys, type KeyPress } from './viewkeys.ts';
import { fieldEditing } from './work-ui.tsx';

const ROW = '[data-read-row]';
const rowWithKey = (key: string) => `[data-read-row="${CSS.escape(key)}"]`;

/** One Tab stop for the rows that are children of the group (`ref`): the row last focused in it, else its first.
 *  `remembered`: where the row's key is kept while the group is not drawn (a run folded and opened again). */
export function useReadTabStop<T extends HTMLElement>(options: { remembered?: { current: string | null | undefined } } = {}) {
  const ref = useRef<T>(null), stop = useRef<HTMLElement | null>(null);
  const move = (row: HTMLElement | null) => {
    if (stop.current === row) return;
    if (stop.current) stop.current.tabIndex = -1;
    if (row) row.tabIndex = 0;
    stop.current = row;
  };
  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    if (stop.current?.parentElement === group) return;
    const key = options.remembered?.current;
    const saved = key ? group.querySelector<HTMLElement>(`:scope > ${rowWithKey(key)}`) : null;
    move(saved ?? group.querySelector<HTMLElement>(`:scope > ${ROW}`));
  });
  return { ref, onFocusIn: (e: FocusEvent) => {
    for (let row = e.target as HTMLElement | null; row && row !== ref.current; row = row.parentElement) {
      if (row.parentElement !== ref.current || !row.matches(ROW)) continue;
      move(row);
      if (options.remembered) options.remembered.current = row.dataset.readRow;
      break;
    }
  } };
}

/** The keys of the list under `root`. `command(p, row, target)`: the view's own keys, asked first; true when taken. */
export function useWorkList(root: RefObject<HTMLElement | null>, command?: (p: KeyPress, row: HTMLElement | null, target: HTMLElement) => boolean, options: { preventScroll?: boolean } = {}): void {
  useViewKeys((p) => {
    const box = root.current;
    if (!box) return false;
    const active = document.activeElement as HTMLElement | null;
    const atPage = !active || active === document.body || active.id === 'main' || active === box;
    if (!atPage && !box.contains(active)) return false;
    const target = active ?? box;
    if (target.closest('dialog, [role="dialog"], .read-confirm')) return false;
    const row = atPage ? null : target.closest<HTMLElement>(ROW);
    if (command?.(p, row, target)) return true;
    if (p.alt || fieldEditing(target)) return false;
    if (p.key === '/') {
      const search = box.querySelector<HTMLElement>('input[type="search"]');
      if (!search?.getClientRects().length) return false;
      search.focus();
      return true;
    }
    if (p.key === 'Enter' && row && row === target) {
      const a = row.querySelector<HTMLAnchorElement>('a[data-read-open]');
      if (!a) return false;
      a.click();
      return true;
    }
    const by = p.key === 'j' || p.key === 'ArrowDown' ? 1 : p.key === 'k' || p.key === 'ArrowUp' ? -1 : 0;
    if (!by) return p.key === 'u' && !!row;              // inside a row, u is the list's: the page's u waits for the focus to leave it
    const focus = (el: HTMLElement) => el.focus({ preventScroll: options.preventScroll });
    if (row) {
      const sibling = by > 0 ? 'nextElementSibling' : 'previousElementSibling';
      for (let next = row[sibling]; next; next = next[sibling]) {
        if (next instanceof HTMLElement && next.matches(ROW) && !next.closest('[hidden]')) { focus(next); break; }
      }
      return true;
    }
    const visible = [...box.querySelectorAll<HTMLElement>(ROW)].filter((r) => !r.closest('[hidden]'));
    const top = visible.filter((r) => !r.closest('[data-read-group]')), rows = top.length ? top : visible;
    const first = by > 0 ? rows[0] : rows.at(-1);
    if (!first) return false;
    focus(first);
    return true;
  });
}
