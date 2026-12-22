// The Console keeps its drafts and master's decisions in the tab (sessionStorage). When the tab's storage is full the
// page says so once; the forms still work, their words are only not kept.
import type { Store } from '../store.ts';

let warned = false;

/** Says once that the tab's storage is full; any other failure of the storage is passed over. */
export function readStorageFailure(store: Store, error: unknown): void {
  if (warned || !(error instanceof DOMException) || error.name !== 'QuotaExceededError') return;
  warned = true;
  queueMicrotask(() => store.notify('err', "This tab's storage is full: drafts and typed words are not kept."));
}
