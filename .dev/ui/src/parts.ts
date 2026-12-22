// The parts of the page loaded on first use (pdf.js, the diagram types) carry hashed names, and a
// new build replaces them. A tab left open across two builds asks for a part the folder no longer
// holds. Such a failure is said here; the store then asks whether the page's index names another
// script than the one this tab runs, and if so the shell says "The page was updated: reload".
// build.mjs also keeps the last build's parts beside the new ones, so one build later still works.

/** The event a viewer sends when a part of the page could not be loaded. */
export const PART_LOST = 'hub:part-lost';

/** Whether an error is a module of the page that could not be fetched (Chrome, Firefox, Safari say it so). */
export function isLostPart(e: unknown): boolean {
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(m);
}

/** Says a lost part to the store; true when the error is one. */
export function lostPart(e: unknown): boolean {
  if (!isLostPart(e)) return false;
  window.dispatchEvent(new Event(PART_LOST));
  return true;
}

/** The script this tab runs, as index.html names it (`app-<hash>.js`). */
export function runningScript(doc: Document = document): string {
  const src = doc.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src') ?? '';
  return src.replace(/^.*\//, '');
}

/** Whether an index.html names another script than `mine`. Unknown (false) when either names none. */
export function builtAnew(index: string, mine: string): boolean {
  const named = /<script[^>]*type="module"[^>]*src="(?:[^"]*\/)?([^"/]+)"/.exec(index)?.[1] ?? '';
  return !!named && !!mine && named !== mine;
}

/** The script an index.html names; '' when it names none. */
export const scriptOf = (index: string): string => /<script[^>]*type="module"[^>]*src="(?:[^"]*\/)?([^"/]+)"/.exec(index)?.[1] ?? '';

/** Whether the page is at rest (68), so a reload loses nothing master is doing: no box holding words or the focus, no
 *  comment or note being written, nothing on its way to the hub. */
export function atRest(busy: Record<string, boolean>, sending: Record<string, true>, writing: boolean, doc: Document = document): boolean {
  if (writing || Object.values(busy).some(Boolean) || Object.keys(sending).length) return false;
  const el = doc.activeElement;
  if (el && el.closest('input, textarea, select, [contenteditable]')) return false;
  return ![...doc.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type="text"], input:not([type])')].some((x) => x.value.trim() !== '');
}
