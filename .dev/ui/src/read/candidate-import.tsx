// "Import into…": the collection of Zotero the ticked candidates go into, chosen in a dialog from the library's
// collections (their tree, or a search over their paths). Start import makes an `import` task of the papers service,
// which holds the rows; its agent shows in the Console what it would make, and writes at master's word there.
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { State, Store } from '../store.ts';
import { plural } from '../text.ts';
import { problem } from './api.ts';
import { ReadProblem, ReadStatus, readApi, useLoad, usePapersEvents } from './common.tsx';
import type { Collection, Job, LibraryKnown, ProjectCandidate } from './types.ts';
import { selectionReason } from './work-data.ts';

export function CandidateImport({ store, conn, project, rows, library, close, started }: {
  store: Store; conn: State['conn']; project: string; rows: ProjectCandidate[]; library: LibraryKnown;
  close(): void; started(job: Job, rows: ProjectCandidate[]): void;
}) {
  const collections = useLoad<Collection[]>(conn, 'collections', () => readApi(store).collections());
  usePapersEvents(store, true, (type) => { if (type === 'papers.changed') collections.reload(); });
  const [search, setSearch] = useState(''), [key, choose] = useState('');
  const [busy, work] = useState(false), [error, fail] = useState('');
  const dialog = useRef<HTMLDialogElement>(null), searchBox = useRef<HTMLInputElement>(null), pending = useRef(false);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    searchBox.current?.focus();
    return () => { if (modal?.open) modal.close(); };
  }, []);
  const branches = useMemo(() => {
    const out = new Map<string, Collection[]>();
    for (const c of collections.value ?? []) out.set(c.parent, [...(out.get(c.parent) ?? []), c]);
    return out;
  }, [collections.value]);
  const needle = search.trim().toLocaleLowerCase();
  const results = needle ? collections.value?.filter((c) => c.path.toLocaleLowerCase().includes(needle)) : undefined;
  const detail = selectionReason('import', rows, library);
  const reason = detail || (!key || !collections.value?.some((c) => c.key === key) ? 'Choose a collection first.' : '');
  const submit = async () => {
    if (reason || pending.current) return;
    pending.current = true;
    work(true); fail('');
    try {
      const job = await readApi(store).importCandidates(project, rows.map((row) => row.id), key);
      dialog.current?.close();
      started(job, rows);
    } catch (e) { fail(problem(e)); }
    finally { pending.current = false; work(false); }
  };
  const choice = (collection: Collection, path = false) => <label class="work-choice" title={collection.path}>
    <input type="radio" name="collection" value={collection.key} checked={key === collection.key} onChange={() => choose(collection.key)} />
    <span>{path ? collection.path : collection.name}</span>
  </label>;
  const tree = (parent: string) => {
    const items = branches.get(parent);
    return items?.length ? <ul>{items.map((c) => <li key={c.key}>{choice(c)}{tree(c.key)}</li>)}</ul> : null;
  };
  return <dialog ref={dialog} class="work-dialog" aria-labelledby="candidate-import-title" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => {
    e.preventDefault(); if (!pending.current) close();
  }}>
    <form onSubmit={(e) => { e.preventDefault(); if (reason) store.notify('ok', reason); else void submit(); }}>
      <h2 id="candidate-import-title">Import into a collection</h2>
      <p>{plural(rows.length, 'candidate')} · The task shows a preview in the Console.</p>
      {detail && <ReadStatus>{detail}</ReadStatus>}
      {collections.error && <ReadProblem>{collections.error}</ReadProblem>}
      <label class="work-field">Search collections<input ref={searchBox} type="search" class="input" value={search}
        onInput={(e) => setSearch(e.currentTarget.value)} /></label>
      <fieldset class="work-collections" disabled={!!detail || busy}><legend>Collections</legend>
        {needle ? (results?.length ? <ul>{results.map((c) => <li key={c.key}>{choice(c, true)}</li>)}</ul> : <ReadStatus>No matching collections.</ReadStatus>)
          : collections.value?.length ? tree('') : <ReadStatus>{collections.value ? 'No collections in the library.' : 'Waiting for the library collections…'}</ReadStatus>}
      </fieldset>
      {error && <ReadProblem>{error}</ReadProblem>}
      <div class="work-actions">
        <button type="submit" class="btn btn-primary" disabled={busy} aria-disabled={!!reason || busy} title={reason || undefined}>Start import</button>
        <button type="button" class="btn btn-secondary" disabled={busy} onClick={close}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
