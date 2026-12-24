// The window's size (src/layout.ts) as a view follows it: drawn again in the frame a limit is crossed, so the layout the
// stylesheets ask for and the one the page draws change together.
import { useLayoutEffect, useState } from 'preact/hooks';
import { NARROW, onSize, sizeNow, THREE_PANES, type Size } from '../layout.ts';

/** The window's size now, followed as it changes. */
export function useSize(): Size {
  const [size, set] = useState(sizeNow);
  useLayoutEffect(() => { const stop = onSize(set); set(sizeNow()); return stop; }, []);
  return size;
}

/** Whether the window answers a query of src/layout.ts, followed as it changes. */
function useWindow(query: string): boolean {
  const [holds, set] = useState(() => { try { return matchMedia(query).matches; } catch { return false; } });
  useLayoutEffect(() => {
    let q: MediaQueryList;
    try { q = matchMedia(query); } catch { return; }
    const change = () => set(q.matches);
    change();
    q.addEventListener('change', change);
    return () => q.removeEventListener('change', change);
  }, []);
  return holds;
}

/** Whether the window is narrower than `medium`, whatever its height. */
export const useNarrow = (): boolean => useWindow(NARROW);

/** Whether a LaTeX source, its PDF and the comments stand beside each other. */
export const useThreePanes = (): boolean => useWindow(THREE_PANES);
