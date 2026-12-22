/**
 * The site's host: what every component on a page is told.
 *
 * Safe during the site's server render: nothing touches the browser until an effect runs.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { createLiveBudget, HostContext, type Host } from '@present/components';

/** Props of the docs host. */
export interface DocsHostProps {
  /** The site's light/dark switch, as Docusaurus reports it. */
  theme: 'light' | 'dark';
  /** The address the pages' files (`talks/`, `cache/`) are served under, ending in `/`. */
  assetBase: string;
  /** At most this many components live at once; the library's live budget default (8) when absent. */
  maxLive?: number;
  children?: ReactNode;
}

/**
 * Provides the docs host (the library's Host, through HostContext) to every component below it.
 *
 * The host's facts: target `docs`; never exporting (a page has no print export); scale 1;
 * the theme prop; assetUrl is docsAssetUrl with assetBase, the same function while assetBase is
 * the same, so a theme switch never starts a 3D scene again; requestLive is the library's page live
 * budget (createLiveBudget, at most maxLive live — the budget's default 8 when absent — near the
 * screen only), one per host instance, and keeps its identity for the host's lifetime, so a theme
 * switch never makes a component ask again. It has no saveFile: a page never writes a file, so
 * its viewers offer no "Save this view".
 */
export function DocsHost(props: DocsHostProps): ReactNode {
  const { theme, assetBase, maxLive, children } = props;
  // One function for the host's lifetime, so a theme switch never makes a component ask again.
  // The budget itself is made on the first request: it then touches the browser, and the
  // server render makes none.
  const [requestLive] = useState<Host['requestLive']>(() => {
    let budget: Host['requestLive'] | undefined;
    return (el, onChange) => {
      budget ??= createLiveBudget(maxLive === undefined ? {} : { max: maxLive });
      return budget(el, onChange);
    };
  });
  // Made apart from the theme: a 3D viewer starts again, at its first view, when assetUrl changes.
  const assetUrl = useMemo<Host['assetUrl']>(
    () => (servedPath) => docsAssetUrl(assetBase, servedPath),
    [assetBase],
  );
  const host = useMemo<Host>(
    () => ({
      target: 'docs',
      exporting: false,
      theme,
      scale: () => 1,
      assetUrl,
      requestLive,
    }),
    [theme, assetUrl, requestLive],
  );
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

/**
 * Returns the address a served path is loaded from on the page.
 *
 * @param assetBase - The address the pages' files are served under, ending in `/`.
 * @param servedPath - The library's address of a file: `talks/<name>/…` or `cache/<name>/…`.
 * @throws Error naming servedPath, and saying a served path starts with `talks/` or `cache/`,
 *   when it starts with neither (an empty or absolute path included) or holds a `..` segment.
 */
export function docsAssetUrl(assetBase: string, servedPath: string): string {
  const segments = servedPath.split('/');
  const served = (segments[0] === 'talks' || segments[0] === 'cache') && segments.length > 1;
  if (!served || segments.includes('..')) {
    throw new Error(
      `${JSON.stringify(servedPath)} is not a served path: a served path starts with talks/ or cache/ and holds no "..".`,
    );
  }
  return assetBase + segments.map(encodeURIComponent).join('/');
}
