// "Send the feedback" in the top bar (2, D6): what waits to be sent (master's unsent comments and
// rejects, kept in this browser, and the approvals the hub holds until the Send) in the project
// shown, or, on the inbox, Projects, a question or the vault, in every project; and the press that sends
// it (src/store-decide.ts `sendProject`). `s` does the same on any page. The list holds only what
// could not go because its item left review.
import { useLayoutEffect, useRef } from 'preact/hooks';
import { drafts, itemDraftKey } from '../drafts.ts';
import { heldBackWords, sendScope, waitingWords, type HeldBack } from '../send.ts';
import type { State, Store } from '../store.ts';
import { plural } from '../text.ts';
import { shortName } from '../names.ts';
import { KIND_WORDS, quoteOf } from './comments.tsx';
import { Icon } from './icons.tsx';
import { Words } from './parts.tsx';

/** `draftsAt` makes it read this browser's unsent comments again when they change. */
export function SendBar({ s, store }: { s: State; store: Store }) {
  void s.draftsAt;
  const { here, shown, others, heldBack } = sendScope(s.projects, s.route, drafts.all());
  const total = shown.reduce((n, x) => ({ comments: n.comments + x.w.comments, rejects: n.rejects + x.w.rejects, approvals: n.approvals + x.w.approvals, count: n.count + x.w.count }),
    { comments: 0, rejects: 0, approvals: 0, count: 0 });
  const busy = shown.some((x) => s.sendBusy[x.id]);
  const asIs = s.sendAsIs !== '' && shown.some((x) => x.id === s.sendAsIs);
  const elsewhere = others.reduce((n, x) => n + x.w.count, 0);
  const place = here || (shown.length === 1 ? shown[0]!.id : plural(shown.length, 'project'));
  const more = here && elsewhere ? ` · ${elsewhere} more in ${plural(others.length, 'other project')}` : '';
  const empty = here ? `Nothing waits to be sent in ${here}` : 'Nothing waits to be sent here';
  const words = total.count ? `${waitingWords(total)} waiting in ${place}` : '';
  const send = () => void store.sendFeedback(shown.map((x) => x.id), asIs);
  return <div class="send" data-count={total.count}>
    {total.count > 0 && <span class="send-count cap" role="status" title={words + more}>
      <span class="send-what">{waitingWords(total)}</span> <span class="w">waiting in <b class="pn">{place}</b></span>
      {more && <span class="more">{more}</span>}
    </span>}
    <HeldBackList entries={heldBack} open={s.pop === 'heldBack'} store={store} />
    <button type="button" class="btn btn-primary btn-sm send-btn" data-act="send" aria-label={asIs ? 'Send as it stands' : 'Send the feedback'} disabled={!total.count || busy} aria-busy={busy || undefined} data-n={total.count || undefined} data-as-is={asIs ? '' : undefined}
      title={total.count ? `Send what waits in ${shown.map((x) => x.id).join(', ')} to its agents, in one go  (s)` : empty} onClick={send}>
      <span>{asIs ? 'Send as it stands' : <>Send<span class="send-detail"> the feedback</span></>}</span><Icon n="arrow" />
    </button>
  </div>;
}

function HeldBackList({ entries, open, store }: { entries: HeldBack[]; open: boolean; store: Store }) {
  const chip = useRef<HTMLButtonElement>(null);
  const count = entries.reduce((n, x) => n + x.entry.list.length, 0);
  useLayoutEffect(() => {                  // the last item was dropped, came back, or went in another tab
    if (open && !count) store.setPop('');
  }, [open, count, store]);
  if (!count) return null;
  const drop = (project: string, item: string) => {
    store.dropHeldBack(project, item);
    requestAnimationFrame(() => (chip.current ?? document.querySelector<HTMLButtonElement>('.toast .toast-act'))?.focus());
  };
  return <div class="pop-wrap">
    <button type="button" ref={chip} class="pill held-chip" aria-expanded={open} aria-controls="heldPop"
      aria-label={`${count} held back`} title={heldBackWords(entries)} onClick={() => store.setPop(open ? '' : 'heldBack')}>
      <Icon n="alert" /><span>{count}<span class="held-detail"> held back</span></span>
    </button>
    {open && <div class="pop held-pop" id="heldPop" role="dialog" aria-label="Held back"
      onKeyDown={(e) => { if (e.key === 'Escape') chip.current?.focus(); }}>
      {entries.map(({ project, item, entry }) => <section key={itemDraftKey(project, item)} class="held-item">
        <div class="pop-row">
          <div class="lbl"><span class="cap muted"><Words text={project} /> · no longer in review</span><b><Words text={shortName(item)} /></b></div>
          <button type="button" class="btn btn-secondary btn-sm" onClick={() => drop(project, item)}><Icon n="trash" />Drop</button>
        </div>
        {entry.list.map((d) => {
          const quote = quoteOf(d.anchor);
          return <div class="held-comment" key={d.id}>
            {quote && <blockquote class="cmt-quote" data-open=""><Words text={quote} /></blockquote>}
            {d.kind && <span class="cmt-kind" data-kind={d.kind}>{KIND_WORDS[d.kind]}</span>}
            <span class="cmt-text"><Words text={d.reject ? 'rejected' : d.text} /></span>
          </div>;
        })}
      </section>)}
    </div>}
  </div>;
}
