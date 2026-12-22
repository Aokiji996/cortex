/**
 * The frame every figure sits in: its drawing area, its caption, its tools and fullscreen.
 *
 * The figure's root carries `data-component`, the host's theme (`data-theme`), the call's line
 * (`data-line`) and, for an interactive component, the deck guards (`data-prevent-swipe`); its
 * drawing area carries `data-pp-content` and the lifecycle's marks, and is all a still picture
 * shows — never the caption or the tools.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { useHost } from '../host/context';
import styles from './Figure.module.css';
import { deckGuards } from './guards';

/**
 * Set on a figure's drawing area while what it draws is still on its way, its value naming the
 * file (an SVG being fetched): a print view waits until no drawing area carries it.
 */
export const FIGURE_PENDING = 'data-pp-pending';

/** Props of Figure. */
export interface FigureProps {
  /** The directive name (`splat`), or `image`, `diagram`: `data-component` on the root. */
  component: string;
  /**
   * Set for an interactive component: the root carries deckGuards(guardKeys) — the touch guard
   * and the keys it keeps from the deck (the arrows, plus these).
   */
  guardKeys?: readonly string[];
  caption?: string;
  /** The drawing area's height in layout pixels, when the content has none of its own. */
  height?: number;
  /**
   * Inline markup (`<span role="figure">`, every part a span), for an image the reading rules
   * place inside a paragraph, where a `<figure>` would break the page.
   */
  inline?: boolean;
  /** The call's line in the talk file, as `data-line` on the root. */
  line?: string;
  /** Attributes of the drawing area: the lifecycle's marks. */
  contentProps?: HTMLAttributes<HTMLElement> & Record<string, unknown>;
  /** The drawing area, for useLiveComponent. */
  contentRef?: Ref<HTMLElement | null>;
  /** Tools before "Fullscreen" (a viewer's "Reset view", "Save this view", "Disable"): ToolButtons. */
  actions?: ReactNode;
  /** What draws: the picture, the canvas, the frame. */
  children: ReactNode;
  /** Below the drawing area and above the caption: a comparison's control bar. */
  below?: ReactNode;
}

/**
 * An element of the host's own tools for one figure (the hub's "source" switch of a call), which
 * the figure places among its tools, before "Fullscreen". The host makes the element and its
 * buttons and keeps them; the figure only gives them their place, and never while exporting.
 */
export const FigureTools = createContext<HTMLElement | undefined>(undefined);

/** The tools' pictures: 16 by 16, drawn as lines in the button's colour. */
const ICONS = {
  full: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  exit: 'M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5',
  reset: 'M3.2 9.2a5 5 0 1 0 1.1-4.6L2.5 6.4M2.5 2.9v3.5H6',
  save: 'M3 2.5h7.5L13 5v8.5H3zM5.5 2.5V6h4.5V2.5M5.5 13.5V9.5h5v4',
  off: 'M8 2v5.5M4.7 4.4a5 5 0 1 0 6.6 0',
} as const;

/** Props of ToolButton. */
export interface ToolButtonProps {
  /** What the button does, in words: its `aria-label` and its `title`, never text beside the picture. */
  label: string;
  icon: keyof typeof ICONS;
  disabled?: boolean;
  onClick(): void;
}

/** One of a figure's tools: a small button showing a picture alone, named by `label`. */
export function ToolButton({ label, icon, disabled, onClick }: ToolButtonProps) {
  return (
    <button type="button" className={styles.tool} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={ICONS[icon]} />
      </svg>
    </button>
  );
}

/**
 * Renders `<figure data-component data-theme data-line>` (or the inline form) holding the drawing area
 * (`data-pp-content`), `below`, the caption, and the tools: a small bar in the figure's top right
 * corner (`data-pp-tools`) that shows while the pointer is over the figure or the keyboard is on
 * one of its buttons, and always, dimmed, where nothing hovers (a touch screen). It holds
 * `actions`, the host's own tools (FigureTools) and a button named "Fullscreen" that makes the
 * whole figure the fullscreen element; in fullscreen the drawing area is fitted to the screen
 * without cropping or stretching (object-fit: contain for pictures and video, a resize for
 * canvases), and the button, then named "Exit fullscreen", exits. While the host exports, no
 * tool is rendered. Where the host draws the captions itself (`host.drawsCaptions`), none is
 * drawn here and the figure is named by it (`aria-label`).
 */
export function Figure(props: FigureProps) {
  const { component, guardKeys, caption, height, inline, line, contentProps, contentRef, actions, children, below } = props;
  const { theme, exporting, drawsCaptions } = useHost();
  const hostTools = useContext(FigureTools);
  // The host's element is put into its place when that place is made, and taken out with it.
  const placeHostTools = useCallback(
    (el: HTMLElement | null) => {
      if (el && hostTools) el.append(hostTools);
      else hostTools?.remove();
    },
    [hostTools],
  );
  const root = useRef<HTMLElement | null>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const follow = () => setFull(!!root.current && document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', follow);
    return () => document.removeEventListener('fullscreenchange', follow);
  }, []);
  const toggle = () => {
    const el = root.current;
    if (!el) return;
    if (document.fullscreenElement === el) void document.exitFullscreen();
    else void el.requestFullscreen();
  };

  // Inside a paragraph only phrasing content is allowed, so every part is a span there.
  const Root = inline ? 'span' : 'figure';
  const Part = inline ? 'span' : 'div';
  const Caption = inline ? 'span' : 'figcaption';
  return (
    <Root
      ref={root}
      className={styles.root}
      role={inline ? 'figure' : undefined}
      data-component={component}
      data-theme={theme}
      data-line={line}
      aria-label={drawsCaptions && caption ? caption : undefined}
      {...(guardKeys ? deckGuards(guardKeys) : {})}
    >
      <Part
        // In fullscreen the area takes the screen, so the fixed height gives way.
        style={height !== undefined && !full ? { height } : undefined}
        {...contentProps}
        ref={contentRef}
        className={styles.content}
        data-pp-content=""
      >
        {children}
      </Part>
      {below}
      {caption && !drawsCaptions && <Caption className={styles.caption}>{caption}</Caption>}
      {/* An export is still pictures, which nobody can press: no tools at all. */}
      {!exporting && (
        <Part className={styles.tools} data-pp-tools="">
          {actions}
          {hostTools && <Part className={styles.hostTools} ref={placeHostTools} />}
          <ToolButton label={full ? 'Exit fullscreen' : 'Fullscreen'} icon={full ? 'exit' : 'full'} onClick={toggle} />
        </Part>
      )}
    </Root>
  );
}
