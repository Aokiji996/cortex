// The key i (56): on a PDF compared with the version approved, it opens or closes the panel "PDF
// comparison", the list of every changed page with a link to it. The PDF shown offers its panel
// while it is drawn; the press reaches it through src/keyreg.ts, with the page's guards (no box, no
// comment being written). A press held down acts once.
import { useEffect, useRef } from 'preact/hooks';
import { addKeys, type KeyPress } from './keyreg.ts';

let panel: (() => void) | null = null;

/** The press, as the features' keys are asked: i opens or closes the panel of the PDF shown. */
export function onPdfKey(p: KeyPress): boolean {
  if (p.alt || p.key !== 'i' || !panel) return false;
  if (!p.repeat) panel();
  return true;
}

let added = false;
/** A PDF viewer offers its panel while it is drawn; the toggle of its last drawing is the one pressed. */
export function usePdfPanelKey(toggle: () => void): void {
  const now = useRef(toggle);
  now.current = toggle;
  useEffect(() => {
    if (!added) { addKeys(onPdfKey); added = true; }
    const mine = () => now.current();
    panel = mine;
    return () => { if (panel === mine) panel = null; };
  }, []);
}
