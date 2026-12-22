/**
 * The name the site's file link (FileLink.tsx) is called by in a page and held under in the
 * site's component map. A plain module, so the Node-side link step (markdown-links.ts) and the
 * browser-side map share it.
 */
export const FILE_LINK_COMPONENT = 'PresentFileLink';

/**
 * The attribute the link step puts on a pasted `<a>` that leads to a served file, so the site's
 * `a` renders it as a plain link too (FileLink), not as Docusaurus's.
 */
export const FILE_LINK_ATTRIBUTE = 'data-present-file';
