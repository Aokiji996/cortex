/**
 * What a host tells every component, so a component never needs to know which style it is in.
 *
 * The deck app and the docs site each provide one Host through HostContext; components read it
 * through useHost and useLive. Safe to import during the docs site's server render.
 *
 * Conventions both hosts and every component keep:
 * - Every interactive component (a slider, a video, a comparison's control bar, a 3D viewer, a
 *   chart) carries `data-prevent-swipe` on its root element: the deck's keyboard guard ignores
 *   keys inside it and Reveal.js skips touch swipes there.
 * - The dark look is `data-theme="dark"` on the document root in both styles (the deck sets it
 *   from the talk's `deck: { theme: dark }`, the docs site's switch sets the same attribute);
 *   `theme` follows that attribute, and every component root repeats it.
 * - Exporting is decided by the host alone (in the deck: the `export` query parameter, Reveal's
 *   `print-pdf`, the speaker view's `receiver`); components read only `exporting`, never the URL.
 * - Every figure's root carries `data-component` (the directive name; `image`, `diagram` for the
 *   two placed without one) and `data-line` (the call's line in the talk), so a hidden browser
 *   finds a call on its slide and names its line. An equation is not a figure and carries
 *   neither.
 */
import { createContext, useContext, useEffect, useState } from 'react';
import { isWebAddress } from '../address';

/** The facts a host gives every component. */
export interface Host {
  /** Which style is rendering. Components must not branch on it for behaviour. */
  target: 'deck' | 'docs';
  /**
   * True during an export run and inside the speaker view's copies of the deck: every live
   * component shows its still picture instead.
   */
  exporting: boolean;
  /** The current theme: the deck theme, or the site's switch. */
  theme: 'light' | 'dark';
  /** The current zoom of the component's surroundings: the deck's slide scale, 1 on a page. */
  scale(): number;
  /**
   * Turns a served path (see servedPath in cache.ts: `talks/<talk>/…` or `cache/<talk>/…`)
   * into the address this host loads it from.
   */
  assetUrl(servedPath: string): string;
  /**
   * Asks for the component in `el` to be live, within the host's live budget.
   *
   * @param el - The component's root element.
   * @param onChange - Called with true when the component may run live, false when it must
   *   tear down and show its still picture.
   * @returns A function that withdraws the request; called when the component unmounts.
   */
  requestLive(el: HTMLElement, onChange: (live: boolean) => void): () => void;
  /**
   * Writes a text file at a served path under `talks/`, beside the talk. Present only in a
   * preview whose server can write; components offer saving (a 3D viewer's "Save this view")
   * only when it is present.
   *
   * @param servedPath - Where the file goes, `talks/<talk>/<rel>`.
   * @param text - The file's whole content.
   * @returns Resolves once the file is written; rejects with the server's message.
   */
  saveFile?(servedPath: string, text: string): Promise<void>;
  /**
   * True where the host draws every figure's caption itself, as text of its own page (the hub,
   * where a caption is selected and commented on like any sentence): a figure then draws no
   * caption and is named by it instead.
   */
  drawsCaptions?: boolean;
}

/**
 * The host in effect; undefined outside a host. A component never renders outside one: useHost
 * throws there, so a deck or page that forgets its provider fails loudly instead of showing
 * still pictures.
 */
export const HostContext = createContext<Host | undefined>(undefined);

/**
 * Returns the host in effect.
 *
 * @throws Error when no host provides one: "no host provides one: wrap the component in
 *   HostContext.Provider".
 */
export function useHost(): Host {
  const host = useContext(HostContext);
  if (!host) throw new Error('no host provides one: wrap the component in HostContext.Provider');
  return host;
}

/**
 * Returns the address a component loads a file of its call from, the same in both styles: a web
 * address (isWebAddress: a scheme, or `//…`) as written, as a browser reads it; a served path
 * through the host's assetUrl.
 *
 * @param host - The host in effect.
 * @param path - A call's file: a served path, or a web address the reading rules left as written.
 */
export function fileAddress(host: Pick<Host, 'assetUrl'>, path: string): string {
  return isWebAddress(path) ? path : host.assetUrl(path);
}

/**
 * Returns whether the component whose root element `ref` holds may run live now.
 *
 * False on the server, while exporting, until the host grants the request, and while the
 * component does not want to be live (a 3D viewer nobody enabled): then no request is made, so
 * the component takes no place in the host's live budget.
 *
 * @param ref - The component's root element.
 * @param wanted - Whether the component asks to be live; true when absent.
 */
export function useLive(ref: { current: HTMLElement | null }, wanted = true): boolean {
  const host = useHost();
  const [granted, setGranted] = useState(false);
  // The request is made in an effect, so a server render never makes one. It depends on
  // requestLive alone, so a host that changes only its theme does not restart a live viewer.
  useEffect(() => {
    const el = ref.current;
    if (!el || !wanted) return;
    const withdraw = host.requestLive(el, setGranted);
    return () => {
      withdraw();
      setGranted(false);
    };
  }, [host.requestLive, ref, wanted]);
  // A grant that arrives while exporting is remembered but not acted on.
  return wanted && granted && !host.exporting;
}
