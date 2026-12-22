/**
 * The two deck-side guards every interactive component carries, harmless on a page.
 *
 * Reveal.js listens for keys on the document and changes the slide even when a component used
 * the key, and turns a touch drag into a slide change unless an ancestor is marked.
 */
import type { KeyboardEvent } from 'react';

/** The keys interactive components keep to themselves. */
export const GUARDED_KEYS: readonly string[] = [
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
];

/**
 * Returns the root props that keep a component's keys and touch drags inside it.
 *
 * @param extraKeys - Keys the component also uses (` ` on a control bar).
 * @returns `data-prevent-swipe` and an onKeyDown that stops the propagation of GUARDED_KEYS and
 *   extraKeys, leaving every other key to the deck.
 */
export function deckGuards(extraKeys: readonly string[] = []): {
  'data-prevent-swipe': '';
  onKeyDown: (event: KeyboardEvent) => void;
} {
  const kept = new Set([...GUARDED_KEYS, ...extraKeys]);
  return {
    'data-prevent-swipe': '',
    // stopPropagation only, never preventDefault: the component's own handling still runs.
    onKeyDown: (event) => {
      if (kept.has(event.key)) event.stopPropagation();
    },
  };
}
