// The addresses a task's agent may hand the page (a preview row's link, a report's links): only a web address, a note in
// Obsidian (`obsidian://open?vault=…&file=…` and nothing else of that scheme), an item or a PDF in Zotero, or a place
// of the page (`#/…`) become a link; anything else is shown as text. No DOM: unit-tested (test/read/unit/read-work.test.ts).
export const workerHref = /^(?:https?:\/\/|obsidian:\/\/open\?|zotero:\/\/(?:select|open-pdf)\/|#\/)/i;
const control = /[\u0000-\u001f\u007f-\u009f]/u;
const encodedControl = /%(?:0[0-9a-f]|1[0-9a-f]|7f|c2%[89][0-9a-f])/i;

function localPath(path: string): boolean {
  return !control.test(path) && !/^[a-z][a-z\d+.-]*:/i.test(path) &&
    !path.split('/').some((part) => !part || part === '.' || part === '..' || part.includes('\\'));
}

function decodedPathIsLocal(path: string): boolean {
  for (let layer = 0; layer < 3 && localPath(path); layer++) {
    if (!path.includes('%')) return true;
    // decoded leniently, so a literal percent elsewhere cannot hide encoded separators
    const decoded = new URLSearchParams('file=' + path.replaceAll('+', '%2B').replaceAll('&', '%26')).get('file')!;
    if (decoded === path) return true;
    path = decoded;
  }
  return false;
}

/** The vault path a wiki link names (`[[05-math/Geometry]]`), without `.md`; undefined for one that leaves the vault. */
export function readWikiPath(target: string): string | undefined {
  const path = target.trim().replace(/\.md$/i, '');
  return decodedPathIsLocal(path) ? path : undefined;
}

export type WorkerLink = { href: string; title: string; external: boolean; address?: never } | { address: string; href?: never };

/** An address an agent gave, as a link the page may draw (`href`, its title, whether it leaves for the web), or as text
 *  (`address`; '' when the label already says it). */
export function workerLink(address = '', label = ''): WorkerLink {
  const href = address.trim();
  const text = { address: /^mailto:/i.test(href) && [href, href.slice(7)].includes(label.trim()) ? '' : href };
  if (!workerHref.test(href) || control.test(href) || encodedControl.test(href)) return text;
  if (href.startsWith('#/')) return { href, external: false, title: href };
  if (/[\s\\"<>]/u.test(href)) return text;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(href);
  if (authority) {
    if (authority[1]!.includes('@')) return text;
    try { if (new URL(href).host) return { href, external: true, title: href }; } catch { /* an address that does not read is shown as text */ }
    return text;
  }
  const obsidian = /^obsidian:\/\/open\?([^#]+)$/i.exec(href);
  if (obsidian) {
    const query = new URLSearchParams(obsidian[1]), vault = query.get('vault'), file = query.get('file');
    if (query.size === 2 && vault && !control.test(vault) && file && decodedPathIsLocal(file)) {
      return { href, external: false, title: `Opens in Obsidian: ${file}` };
    }
    return text;
  }
  const zotero = /^zotero:\/\/([a-z-]+)\/(.*)$/i.exec(href);
  const action = zotero?.[1]?.toLowerCase(), path = zotero?.[2];
  const item = path && (action === 'select' ? /^(?:library|groups\/\d+)\/items\/([a-zA-Z\d]{8})$/.exec(path)
    : action === 'open-pdf' ? /^library\/items\/([a-zA-Z\d]{8})(?:\?page=\d+)?$/.exec(path) : null);
  return item ? { href, external: false, title: `Opens in Zotero: ${item[1]}` } : text;
}
