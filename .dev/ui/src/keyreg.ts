// The keys' seam: where a press goes before the page's own keys (src/ui/keys.tsx).
//
// | Who | Registers with | Is asked |
// |---|---|---|
// | A feature's keys (`Alt+A`, `Alt+E`, `i`) | `addKeys(handler)` | first: for a press the page's guards let act (src/keys.ts `gate`), and for an Alt press even while a box has the focus |
// | The page's own keys | src/ui/keys.tsx | last |
//
// A handler answers true when it took the press: its default is then prevented and no one after it
// is asked. The guards of src/keys.ts hold for the features and the page's keys alike.
import { gate, type Where } from './keys.ts';

/** A press as the handlers read it: the key as the page reads it (src/keys.ts `pageKey`), Alt, a repeat, and the event. */
export interface KeyPress { key: string; alt: boolean; shift: boolean; repeat: boolean; event?: KeyboardEvent }
export type KeyHandler = (p: KeyPress) => boolean;

const features: KeyHandler[] = [];

/** A feature's keys: asked before the page's own keys. Answers how to take them away. */
export function addKeys(h: KeyHandler): () => void {
  features.push(h);
  return () => { const i = features.indexOf(h); if (i >= 0) features.splice(i, 1); };
}

/** Where a press went: a feature, the page's own keys (`own`, with what the guards made of it), or nowhere. */
export type Went = 'feature' | 'own' | 'toggle-list' | 'close-list' | 'none';

/** Passes a press along: the features, then `own` (the page's own keys, for a press the guards let act).
 *  `w` is where the press lands (src/keys.ts `Where`; `mod` is Ctrl, Alt or Meta). `ctrlOrMeta`: Ctrl or Meta held. */
export function passKey(p: KeyPress, w: Where, ctrlOrMeta: boolean, own: (p: KeyPress) => boolean,
  asked: readonly KeyHandler[] = features): Went {
  if (p.alt && !ctrlOrMeta) {                            // an Alt press reaches the features from inside a box too
    if (w.pop || w.card || !p.key) return 'none';
    for (const h of asked) if (h(p)) return 'feature';
    return 'none';
  }
  const g = gate(w);
  if (g === 'skip') return 'none';
  if (g === 'close-list' || g === 'toggle-list') return g;
  for (const h of asked) if (h(p)) return 'feature';
  return own(p) ? 'own' : 'none';
}
