// A "things done" notice of the inbox and of a worktree's page, with its one button, I know
// (`Store.iKnow`): "vggt_any / add-head · things done", with its holder's one or two lines under it
// and who says them. It stands until master presses I know; Notify never sends it by QQ.
import { doneWords, noticeKey } from '../inbox.ts';
import type { State, Store } from '../store.ts';
import { ago } from '../text.ts';
import type { Notice } from '../types.ts';
import { Icon } from './icons.tsx';
import { Words } from './parts.tsx';

export function NoticeCard({ n, at, s, store }: { n: Notice; at: string; s: State; store: Store }) {
  const w = doneWords(n), key = `known:${n.id}`, busy = !!s.busy[key], refused = s.refused[key], when = at || n.at || '';
  return <div class="row done-notice" data-type="notice" data-key={noticeKey(n.id)} data-id={n.id} data-project={n.project} data-words={w.text ? '' : undefined}>
    <span class="kind-icon" data-kind="done"><Icon n="check" /></span>
    <div class="row-main">
      <span class="nm"><Words text={w.head} /></span>
      {w.text && <span class="done-text"><Words text={w.text} /></span>}
      <span class="sub">{[w.by, when ? ago(when) : ''].filter(Boolean).join(' · ')}</span>
      {refused && <span class="refused" role="alert">{refused}</span>}
    </div>
    <div class="row-acts">
      <button type="button" class="btn btn-secondary btn-sm" data-act="known" disabled={busy} title="You know it: the notice leaves the inbox" onClick={() => void store.iKnow(n.id)}>I know</button>
    </div>
  </div>;
}
