// The away switch in the top bar, with Notify's state (8, 143). `Away ○` while it is off: nothing is
// sent. A press on the switch turns it on: "Away ● telling you by QQ", and the hub tells master
// what needs master until it is turned off. The words beside the switch open the panel: since when
// the switch stands, whether QQ is ready (a missing setting by its name, never a value), what the
// last message came to, and every message that did not leave ("The hub tries again by itself",
// with the hub's reason) or may not have arrived, or that QQ holds for review ("never sent
// again"). The page sends no message and has no Send again. The switch is the hub's: every tab
// follows it (`away.changed`, `notify.changed`). A hub without the switch draws nothing here.
// In a window 560 px wide and under the bar has no room for it: it stands as the first row of the
// settings (`AwayRow`), and its panel opens from there.
// The gear's Notify is another thing: this browser's own notifications.
import { useEffect, useState } from 'preact/hooks';
import { awayLine, awaySays, channelName, channelSays, messageRow, type Notify } from '../away.ts';
import type { State, Store } from '../store.ts';
import { Icon } from './icons.tsx';
import { href, Words } from './parts.tsx';

/** `s` holds the tab's lists; the switch and Notify's state are the hub's, the same in every tab. */
export function AwayBar({ s, store }: { s: State; store: Store }) {
  const t = s.notifyState;
  if (!t) return null;
  const line = awayLine(t), open = s.pop === 'away', on = t.away, busy = !!s.busy.away, refused = s.refused.away;
  return <div class="pop-wrap away" id="away" data-tone={line.tone} data-away={on ? 'on' : 'off'}>
    <span class="away-lbl" id="awayLbl">Away</span>
    <button type="button" class="switch" id="awaySwitch" role="switch" aria-checked={on} aria-labelledby="awayLbl" aria-describedby="awayState" aria-busy={busy || undefined}
      title={on ? 'Turn Away off: nothing is sent any more' : 'Turn Away on: the hub tells you what needs you while you are away'} onClick={() => void store.setAway(!on)} />
    <button type="button" class="away-state" id="awayState" aria-expanded={open} aria-controls="awayPop" title="What the hub tells you while you are away" onClick={() => store.setPop(open ? '' : 'away')}>
      {line.tone === 'warn' && <Icon n="alert" />}<span>{line.words}</span></button>
    {open && <AwayPanel t={t} refused={refused} store={store} />}
  </div>;
}

/** Whether the window is too narrow for the bar to hold the switch: the width the bar's rule of src/styles/away.css names. */
function useNarrow(): boolean {
  const q = '(max-width:560px)';
  const [narrow, set] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q), on = () => set(m.matches);
    m.addEventListener('change', on);
    on();
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** The away switch as a row of the settings (the gear): where it stands in a window too narrow for the bar to hold it
 *  (560 px and under, src/styles/away.css). The same switch; its words open the same panel. */
export function AwayRow({ s, store }: { s: State; store: Store }) {
  const t = s.notifyState, narrow = useNarrow();
  if (!t || !narrow) return null;
  const line = awayLine(t), on = t.away, busy = !!s.busy.away;
  return <>
    <div class="pop-row away-row" data-tone={line.tone} data-away={on ? 'on' : 'off'}>
      <Icon n="hub" />
      <span class="lbl" id="awayRowLbl"><b>Away</b>
        <button type="button" class="btn-link away-row-state" title="What the hub tells you while you are away" onClick={() => store.setPop('away')}>{line.words}</button></span>
      <button type="button" class="switch" role="switch" aria-checked={on} aria-labelledby="awayRowLbl" aria-busy={busy || undefined}
        title={on ? 'Turn Away off: nothing is sent any more' : 'Turn Away on: the hub tells you what needs you while you are away'} onClick={() => void store.setAway(!on)} />
    </div>
    <div class="pop-sep away-row" />
  </>;
}

/** The time now, read again every half minute, so "at 14:07" turns into a day when the day turns. */
function useNow(ms = 30_000): number {
  const [now, set] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => set(Date.now()), ms); return () => window.clearInterval(t); }, [ms]);
  return now;
}

function AwayPanel({ t, refused, store }: { t: Notify; refused: string | undefined; store: Store }) {
  const now = useNow(), on = t.away, by = channelName(t.channel), ch = channelSays(t, now);
  const failed = t.failed.map((m) => messageRow(m, false, on, now, t.channel)), unsure = t.unsure.map((m) => messageRow(m, true, on, now, t.channel));
  const rows = (list: typeof failed) => list.map((r) => <div class="away-msg" key={r.key} data-state={r.state} data-project={r.project}>
    {r.project ? <a class="away-where" href={href({ view: 'project', project: r.project })} onClick={() => store.setPop('')}>{r.project}</a> : <span class="away-where">a message</span>}
    <span class="away-what">{r.what}</span>
    <span class="cap muted away-tried">{r.tried} {r.next}</span>
    {r.reason && <span class="cap away-bad away-reason">Reason: <Words text={r.reason} /></span>}
  </div>);
  return <div class="pop away-pop" id="awayPop" role="dialog" aria-label="Away: what the hub tells you">
    <p class="away-says">{awaySays(t, now)}</p>
    {refused && <p class="refused" role="alert">{refused}</p>}
    <div class="away-part" data-part="channel" data-ready={t.ready ? '' : undefined} data-last={t.last === undefined ? undefined : t.last?.result ?? 'none'}>
      <b>{by}</b>
      <span class={ch.bad ? 'cap away-bad' : 'cap muted'}>{ch.words}</span>
    </div>
    {failed.length > 0 && <div class="away-part" data-part="failed">
      <b>Not sent · {failed.length}</b>
      {rows(failed)}
    </div>}
    {unsure.length > 0 && <div class="away-part" data-part="unsure">
      <b>May not have arrived · {unsure.length}</b>
      {rows(unsure)}
    </div>}
    <p class="cap muted away-foot">Things done is never sent: it stands in the inbox until you press I know.</p>
  </div>;
}
