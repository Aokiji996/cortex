/**
 * The switch of a 3D viewer: a viewer starts disabled, as a box naming its file, and loads its
 * engine and its file only once somebody enables it; disabled again, it frees them.
 *
 * A scene is tens to hundreds of megabytes and a browser keeps few 3D surfaces, so a page never
 * loads one by itself. The viewers enabled on a page are counted here, so a host can offer one
 * control that disables them all. Safe on the server: nothing here touches the browser outside
 * an effect.
 */
import { useCallback, useEffect, useState } from 'react';

/** What a viewer component gets from its switch. */
export interface ViewerSwitch {
  /** Whether the viewer was enabled and not disabled since. */
  enabled: boolean;
  enable(): void;
  disable(): void;
}

/** One function per enabled viewer on the page, which disables it. */
const enabled = new Set<() => void>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of [...listeners]) listener();
}

/** Returns how many 3D viewers on the page are enabled now. */
export function enabledViewers(): number {
  return enabled.size;
}

/** Disables every enabled 3D viewer on the page: each frees its 3D surface, its workers and its scene. */
export function disableAllViewers(): void {
  for (const disable of [...enabled]) disable();
}

/**
 * Calls `listener` whenever a viewer on the page is enabled or disabled.
 *
 * @returns A function that stops the calls.
 */
export function onViewersChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Runs one viewer's switch: disabled at first, counted among the page's viewers while enabled. */
export function useViewerSwitch(): ViewerSwitch {
  const [on, setOn] = useState(false);
  const enable = useCallback(() => setOn(true), []);
  const disable = useCallback(() => setOn(false), []);
  useEffect(() => {
    if (!on) return;
    enabled.add(disable);
    changed();
    return () => {
      enabled.delete(disable);
      changed();
    };
  }, [on, disable]);
  return { enabled: on, enable, disable };
}

/**
 * A file's size in words: `812 B`, `34.5 kB`, `12.3 MB`, `1.24 GB` (1 kB is 1000 bytes).
 *
 * @param bytes - The size in bytes.
 */
export function sizeInWords(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = -1;
  do {
    value /= 1000;
    unit++;
  } while (value >= 1000 && unit < units.length - 1);
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unit]}`;
}
