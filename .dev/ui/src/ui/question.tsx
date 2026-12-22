// An agent's question with its options and master's own words. Master chooses one option or
// several (with the least and the most the question takes), may add words or answer in words
// alone, sees in one line what will be sent, and sends it with Answer. What master composes is
// kept in this browser until it is sent. Every text of the agent is set as text, never as markup;
// formulas between dollar signs in its four texts are drawn (MathText). With the focus in the card
// and outside its box, an option's letter or number chooses or unchooses it; no page key acts there.
import { useEffect, useState } from 'preact/hooks';
import { answerLine, asks, howMany, keptAnswer, noteHint, toggled, unready, type Given } from '../answer.ts';
import { answerKey, drafts } from '../drafts.ts';
import { clientName, questionKey } from '../inbox.ts';
import { compositionKey, pageKey } from '../keys.ts';
import type { State, Store } from '../store.ts';
import { ago } from '../text.ts';
import type { Question } from '../types.ts';
import { Icon } from './icons.tsx';
import { MathText } from './mathtext.tsx';

const NONE: Given = { options: [], text: '' };

export function QuestionCard({ q, s, store }: { q: Question; s: State; store: Store }) {
  const key = answerKey(q.id), busy = !!s.busy[questionKey(q.id)], refused = s.refused[questionKey(q.id)];
  const [pick, setPick] = useState<Given>(() => keptAnswer(q, drafts.read(key)) ?? NONE);
  // another tab of this browser changed the kept answer: take it
  useEffect(() => { if (s.draftsAt) setPick(keptAnswer(q, drafts.read(key)) ?? NONE); }, [s.draftsAt]);
  const change = (next: Given) => {
    if (busy) return;
    setPick(next);
    drafts.write(key, next.options.length || next.text.trim() ? next : null);
  };
  const how = asks(q), why = unready(q, pick), line = answerLine(q, pick, false);
  const give = () => { if (!why && !busy) void store.answer(q.id, pick); };
  // the card's own keys, with the focus in it and outside its box: an option's letter or its number chooses or unchooses it
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || (e.target as Element | null)?.closest?.('textarea, input')) return;
    const k = pageKey(e), n = /^[1-9]$/.test(k) ? Number(k) - 1 : -1;
    const o = n >= 0 ? q.options[n] : k.length === 1 ? q.options.find((x) => x.key.toLowerCase() === k.toLowerCase()) : undefined;
    if (!o) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) change({ ...pick, options: toggled(q, pick.options, o.key) });
  };
  return <article class="qcard" data-id={q.id} data-choose={how.several ? 'several' : 'one'} aria-label="Question" tabIndex={-1} onKeyDown={onKey}>
    <header class="qcard-head">
      <span class="kind kind-choose"><Icon n="choose" />Question</span>
      <span class="who"><b class="pj">{q.project}</b>{q.worktree ? ` / ${q.worktree}` : ''} · {clientName(q.by)}</span>
      <span class="spacer" />
      <span class="cap muted">{ago(q.at)}</span>
    </header>
    <MathText tag="div" cls="qcard-text" text={q.question} />
    {q.context ? <MathText tag="div" cls="qcard-context" text={q.context} /> : null}
    {q.options.length > 0 && <div class="opts" role={how.several ? 'group' : 'radiogroup'} aria-label="Options">
      <div class="cap opts-how">{howMany(q)}{how.several && <span class="opts-n"> · {pick.options.length} chosen</span>}</div>
      {q.options.map((o) => <button type="button" class="opt" key={o.key} role={how.several ? 'checkbox' : 'radio'} aria-checked={pick.options.includes(o.key)} disabled={busy}
        onClick={() => change({ ...pick, options: toggled(q, pick.options, o.key) })}>
        <span class="opt-mark" aria-hidden="true">{pick.options.includes(o.key) ? <Icon n="check" /> : null}</span>
        <span class="ltr">{o.key}</span>
        <span><MathText tag="b" text={o.label} />{o.detail ? <MathText tag="small" text={o.detail} /> : null}</span>
      </button>)}
    </div>}
    <textarea class="input qcard-note" rows={2} aria-label={pick.options.length ? 'Your note to the choice' : 'Your answer in your own words'} placeholder={noteHint(q, pick.options)}
      value={pick.text} disabled={busy}
      onInput={(e) => change({ ...pick, text: (e.target as HTMLTextAreaElement).value })}
      onKeyDown={(e) => { if (!compositionKey(e) && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); give(); } }} />
    {line && <div class="qcard-answer">{line}</div>}
    <div class="qcard-foot">
      <button type="button" class="btn btn-primary btn-sm" disabled={!!why || busy} title={why || 'Send this answer to the agent'} onClick={give}>Answer</button>
      {why && <span class="cap muted qcard-why" role="status">{why}</span>}
    </div>
    {refused && <div class="refused" role="alert">{refused}</div>}
  </article>;
}
