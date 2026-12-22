// Alt+E and Alt+A (15): on selected words or a drawn region, Explain and Approve, as the menu's
// buttons; inside the box of a new comment, Alt+E makes it an Explain of its passage and Alt+A
// approves that passage (with the words written, if any). A press held down acts once, and an
// Approve already added on the same passage is not added again. The review shown names what the keys
// act on (`useCommentKeys`); the press reaches it through src/keyreg.ts, from inside a box too.
import { useEffect, useRef } from 'preact/hooks';
import { addKeys, type KeyPress } from './keyreg.ts';

/** What the review shown does on Alt+E and Alt+A: each answers true when it took the press. */
export interface CommentKeys { explain(): boolean; approve(): boolean }

let current: CommentKeys | null = null;

/** Which of the two keys a press is: by the key, or by its place on the keyboard where Alt changed the letter. */
export function commentKey(p: Pick<KeyPress, 'key' | 'alt'> & { code?: string }): 'explain' | 'approve' | null {
  if (!p.alt) return null;
  const k = p.key.toLowerCase();
  if (k === 'e' || p.code === 'KeyE') return 'explain';
  if (k === 'a' || p.code === 'KeyA') return 'approve';
  return null;
}

/** The press, as the features' keys are asked (src/keyreg.ts). */
export function onCommentKey(p: KeyPress): boolean {
  const which = commentKey({ key: p.key, alt: p.alt, ...(p.event ? { code: p.event.code } : {}) });
  if (!which || !current) return false;
  if (p.repeat) return true;                             // held down: once
  return which === 'explain' ? current.explain() : current.approve();
}

let added = false;
/** The review shown takes Alt+E and Alt+A while it is drawn; the handler of its last drawing is the one asked. */
export function useCommentKeys(keys: CommentKeys): void {
  const now = useRef(keys);
  now.current = keys;
  useEffect(() => {
    if (!added) { addKeys(onCommentKey); added = true; }
    const mine: CommentKeys = { explain: () => now.current.explain(), approve: () => now.current.approve() };
    current = mine;
    return () => { if (current === mine) current = null; };
  }, []);
}
