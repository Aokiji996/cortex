// Where the focus goes when what held it leaves the page (a chip removed, a confirmation closed, a row dropped): the
// neighbours are looked up before the change, and the answer is called once the new rows stand.
type Target = HTMLElement | null | undefined;
type Control = (sibling: Element) => Target;

/** Looks up the neighbours of `removed` before the view changes. The answer, called once the new DOM is in place,
 *  focuses the first of `preferred`, the next sibling's control, the previous one's and `fallback` that can take the
 *  focus; it does nothing when the focus went somewhere else meanwhile. `control`: a sibling's part to focus. */
export function focusHandoff(removed: Target, fallback?: () => Target, control?: Control) {
  const started = document.activeElement;
  const sibling = (direction: 'nextElementSibling' | 'previousElementSibling') => {
    if (!control) return;
    for (let node = removed?.[direction]; node; node = node[direction]) {
      const target = control(node);
      if (target) return target;
    }
  };
  const next = sibling('nextElementSibling'), previous = sibling('previousElementSibling');
  return (preferred?: Target, preventScroll = true): boolean => {
    const active = document.activeElement;
    if (active !== document.body && active !== started && !removed?.contains(active)) return false;
    const focus = (target: Target) => {
      if (!target?.isConnected || target.matches(':disabled') || target.closest('[hidden], [inert]') ||
          !target.getClientRects().length || getComputedStyle(target).visibility !== 'visible') return false;
      target.focus({ preventScroll });
      return document.activeElement === target;
    };
    return focus(preferred) || focus(next) || focus(previous) || focus(fallback?.());
  };
}
