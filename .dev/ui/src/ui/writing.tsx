// The row under the top bar while this tab keeps words of a comment on a file it does not show (47):
// "Your words on plan.md · Show". Show opens the file, where the composer holds them again.
import { writingElsewhere } from '../composing.ts';
import { fileName, shortName } from '../names.ts';
import type { State, Store } from '../store.ts';
import { Words } from './parts.tsx';

export function WritingRow({ s, store }: { s: State; store: Store }) {
  const r = s.route, here = r.view === 'item' ? `${r.project}\u001f${r.item}` : '';
  void s.draftsAt;
  const w = writingElsewhere(here)[0];
  if (!w) return null;
  const name = fileName(w.item);
  return <div class="writing-row cap" role="status" data-writing={w.item}>
    <span>Your words on <b title={`${w.project} / ${shortName(w.item)}`}><Words text={name} /></b></span>
    <button type="button" class="btn-link" onClick={() => store.go({ view: 'item', project: w.project, item: w.item })}>Show</button>
  </div>;
}
