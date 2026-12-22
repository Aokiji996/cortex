/**
 * A figure enlarged over the page: what the picture, the SVG and the chart open into, and what a
 * comparison can open into later. One piece, so every enlarged view looks and closes alike.
 *
 * It is the browser's own modal `<dialog>` (showModal): the page behind is inert, so the focus and
 * a screen reader stay inside, and Escape closes it. It is drawn into an element of its own at the
 * end of `<body>`, carries the host's theme (`data-theme`), and works under a strict
 * Content-Security-Policy: no inline script, its look from the stylesheet. Rendered only while
 * open, so a server render never meets it.
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import styles from './Enlarged.module.css';
import { ToolButton } from './Figure';
import { onPhone } from './phone';

/** Set on the element that takes the focus when the view opens (the zoomed picture, the plot). */
export const ENLARGED_FOCUS = 'data-pp-enlarged-focus';
/** Set on the parts of the view that are its ground: a click there closes it, as a click on the dark around it does. */
export const ENLARGED_GROUND = 'data-pp-ground';

/** Set on what scrolls inside the view. */
export const ENLARGED_SCROLLS = 'data-pp-scrolls';

/** Props of Enlarged. */
export interface EnlargedProps {
  /** What is shown, in words: the dialog's name and the line at its top (the caption, else the file). */
  label: string;
  theme: 'light' | 'dark';
  /** Called once it closes (Escape, Close, a click on its ground); the owner then stops rendering it. */
  onClose(): void;
  /** Where the focus goes when it closes; the element that had the focus when it opened, when none. */
  returnFocus?: RefObject<HTMLElement | null>;
  /** The view's own tools, in its head before Close (a chart's zoom buttons): ToolButtons. */
  tools?: ReactNode;
  children: ReactNode;
}

/**
 * Renders the dialog over the page while mounted: its head (the label, `tools`, Close) and the
 * content as large as the window allows. On opening: the page behind stops scrolling (the root's
 * overflow hidden, the wheel kept inside), the focus goes to the element marked ENLARGED_FOCUS, else
 * to the first button. Inside: no key reaches the page's own key handlers, Tab and Shift+Tab go
 * round its buttons and its content. On closing: the page scrolls again and the focus goes back.
 */
export function Enlarged({ label, theme, onClose, returnFocus, tools, children }: EnlargedProps) {
  const [place] = useState(() => document.createElement('div'));
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    place.dataset.ppEnlarged = '';
    document.body.append(place);
    const el = dialog.current!;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    // The wheel over the view never scrolls the page behind it; what zooms with it takes it first.
    // In a phone's window it is a swipe, which scrolls what scrolls inside the view (a comparison's items).
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || !onPhone() || !(e.target as Element).closest(`[${ENLARGED_SCROLLS}]`)) e.preventDefault();
    };
    const closed = () => close.current();
    // Keys are caught on the element the view is drawn into, after React's own handling there:
    // what is drawn inside from elsewhere (a comparison moved in) is covered too.
    const key = (e: KeyboardEvent) => {
      // The page's own keys (a review's n, p, +, -) are not for what lies behind the view.
      e.stopPropagation();
      if (e.key !== 'Tab' || e.defaultPrevented) return;
      const all = [...el.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')].filter((b) => b.offsetParent !== null);
      if (!all.length) return;
      const i = all.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : i === all.length - 1 ? 0 : i + 1;
      e.preventDefault();
      all[next]!.focus();
    };
    place.addEventListener('keydown', key);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('close', closed);
    if (!el.open) el.showModal();
    (el.querySelector<HTMLElement>(`[${ENLARGED_FOCUS}]`) ?? el.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    return () => {
      place.removeEventListener('keydown', key);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('close', closed);
      if (el.open) el.close();
      place.remove();
      root.style.overflow = overflow;
      const back = returnFocus?.current ?? opener;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, [place]);

  const click = (e: MouseEvent<HTMLDialogElement>) => {
    const target = e.target as HTMLElement;
    if (target === e.currentTarget || target.hasAttribute(ENLARGED_GROUND)) dialog.current?.close();
  };

  return createPortal(
    <dialog ref={dialog} className={styles.dialog} data-theme={theme} aria-label={label} onClick={click}>
      <div className={styles.head}>
        <span className={styles.title} title={label}>
          {label}
        </span>
        <span className={styles.tools}>
          {tools}
          <ToolButton label="Close (Esc)" icon="close" onClick={() => dialog.current?.close()} />
        </span>
      </div>
      <div className={styles.body} {...{ [ENLARGED_GROUND]: '' }}>
        {children}
      </div>
    </dialog>,
    place,
  );
}

/**
 * What makes an element of the page open its enlarged view: a click, unless it ends a drag or a
 * selection of text (the words of a caption selected for a comment), or has a modifier key; and,
 * for an element that is no button (`role="button"`), Enter and Space.
 *
 * @param open - Opens the view.
 * @returns Props to spread on the element.
 */
export function useOpener(open: () => void) {
  const down = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (e: { clientX: number; clientY: number }) => {
      down.current = { x: e.clientX, y: e.clientY };
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      const from = down.current;
      down.current = null;
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      // detail 0: Enter or Space on a button, never a selection.
      if (e.detail !== 0) {
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4) return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && selection.toString().trim()) return;
      }
      e.preventDefault();
      open();
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.currentTarget.tagName === 'BUTTON' || (e.key !== 'Enter' && e.key !== ' ')) return;
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      open();
    },
  };
}
