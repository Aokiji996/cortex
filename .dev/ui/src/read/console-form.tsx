// The Console's "Start a task": one card per kind of task the Console starts, its form drawn from the kind's fields as
// the papers service names them (a line, a long text, papers picked from the Library, one of a few choices, a switch,
// the anchors of the upkeep folder), Start and Clear. A task runs once; one that should come again is started again. What
// master typed is kept in the tab (a draft per kind, and which card is open), so a look at another view loses nothing;
// Clear and a started task let it go.
import { useMemo, useRef, useState } from 'preact/hooks';
import type { Store } from '../store.ts';
import { problem } from './api.ts';
import { ReadProblem, ReadStatus, readApi } from './common.tsx';
import { paperSearch } from './data.ts';
import { focusHandoff } from './focus.ts';
import { readStorageFailure } from './tab-storage.ts';
import type { Job, JobField, JobKind, Paper } from './types.ts';
import { cardInput, fieldValue, readCardDraft, type CardDraft, type CardValue } from './work-data.ts';
import { TickBox } from './work-ui.tsx';

function PaperPicker({ field, items, chosen, change }: { field: JobField; items?: readonly Paper[]; chosen: string[]; change(value: string[]): void }) {
  const [query, search] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);
  const keys = new Set(chosen);
  const papers = useMemo(() => items?.filter((paper) => paperSearch(paper, query)) ?? [], [items, query]);
  const titles = useMemo(() => new Map(items?.map((p) => [p.key, p.title])), [items]);
  const known = useRef(new Map<string, string>());
  for (const key of chosen) if (titles.has(key)) known.current.set(key, titles.get(key)!);
  return <fieldset data-field={field.name}>
    <legend>{field.label}{field.required && ' (required)'}</legend>
    <label class="work-field">Search the Library<input ref={searchBox} class="input" type="search" value={query} onInput={(e) => search(e.currentTarget.value)} /></label>
    {!!chosen.length && <div class="work-chips">{chosen.map((key) => <button key={key} type="button" class="pill"
      aria-label={`Remove ${known.current.get(key) ?? key}`} onClick={(e) => {
        const handoff = focusHandoff(e.currentTarget, () => searchBox.current, (node) => (node instanceof HTMLButtonElement ? node : null));
        change(chosen.filter((k) => k !== key));
        requestAnimationFrame(() => handoff());
      }}>{known.current.get(key) ?? key}{items && !titles.has(key) && ' · no longer in Zotero'} ×</button>)}</div>}
    {papers.length ? <ul class="work-paper-options" aria-label="Library papers">
      {papers.map((paper) => <li key={paper.key}><label class="work-choice">
        <input type="checkbox" checked={keys.has(paper.key)} onChange={(e) => change(e.currentTarget.checked ? [...chosen, paper.key] : chosen.filter((k) => k !== paper.key))} />
        <span>{paper.title}</span>
      </label></li>)}
    </ul> : <ReadStatus>{items ? 'No matching papers.' : 'The papers of the Library are not read yet.'}</ReadStatus>}
  </fieldset>;
}

function AnchorPicker({ field, label, picked, change }: { field: JobField; label: string; picked: string[]; change(value: string[]): void }) {
  const order = useRef<string[]>([]), legend = useRef<HTMLLegendElement>(null);
  const anchors = new Map(field.options.flatMap((option) => (typeof option === 'string' ? [] : [[option.name, option] as const])));
  const names = [...anchors.keys()];
  for (const name of picked) {                           // an anchor that left the folder stays where it stood, to be unticked
    if (anchors.has(name)) continue;
    const at = order.current.indexOf(name);
    const next = at < 0 ? undefined : order.current.slice(at + 1).find((other) => names.includes(other));
    if (next === undefined) names.push(name);
    else names.splice(names.indexOf(next), 0, name);
  }
  order.current = names;
  const fieldControl = (node: Element) => node.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled)');
  return <fieldset data-field={field.name}><legend ref={legend} tabIndex={-1}>{label}</legend>
    {!anchors.size && <ReadStatus>No anchor in the papers folder's anchors/ yet.</ReadStatus>}
    {names.map((name) => {
      const anchor = anchors.get(name);
      return <div class="work-anchor" key={name}>
        <TickBox label={name} checked={picked.includes(name)} onTick={(checked, _range, control) => {
          if (!anchor) {
            const row = control.closest<HTMLElement>('.work-anchor');
            const handoff = focusHandoff(row, undefined, (node) => (node.classList.contains('work-anchor') ? fieldControl(node) : null));
            const toField = focusHandoff(row?.parentElement, () => legend.current, fieldControl);
            requestAnimationFrame(() => { if (!handoff()) toField(); });
          }
          change(checked && anchor ? [...picked, name] : picked.filter((value) => value !== name));
        }} />
        <div><b>{name}</b>{anchor ? anchor.description && <small>{anchor.description}</small> : ' · no longer in the anchors folder'}</div>
      </div>;
    })}
  </fieldset>;
}

function CardField({ field, value, change, papers }: { field: JobField; value?: CardValue; change(value: CardValue): void; papers?: readonly Paper[] }) {
  const normalized = fieldValue(field, value);
  const label = field.label + (field.required ? ' (required)' : '');
  switch (field.type) {
    case 'text': return <label class="work-field">{label}<input class="input" data-field={field.name} aria-required={field.required} value={String(normalized)}
      onInput={(e) => change(e.currentTarget.value)} /></label>;
    case 'long_text': return <label class="work-field">{label}<textarea class="input work-growing" data-field={field.name} aria-required={field.required}
      value={String(normalized)} rows={3} onInput={(e) => change(e.currentTarget.value)} /></label>;
    case 'choice': {
      const options = field.options.filter((o): o is string => typeof o === 'string');
      return <label class="work-field">{label}<select class="input" data-field={field.name} aria-required={field.required} value={String(normalized)}
        onChange={(e) => change(e.currentTarget.value)}>
        {!options.includes('') && <option value="">Choose…</option>}
        {options.map((option) => <option key={option} value={option}>{option || 'None'}</option>)}
      </select></label>;
    }
    case 'bool': return <label class="work-choice"><input type="checkbox" role="switch" data-field={field.name} aria-required={field.required} checked={normalized === true}
      onChange={(e) => change(e.currentTarget.checked)} /><span>{label}</span></label>;
    case 'anchors': return <AnchorPicker field={field} label={label} picked={normalized as string[]} change={change} />;
    case 'papers': return <PaperPicker field={field} items={papers} chosen={normalized as string[]} change={change} />;
    default: return <ReadProblem>This page does not know the field type {field.type}</ReadProblem>;
  }
}

/** Where the tab keeps which card of a project is open, and a kind's draft. */
export const consoleCardKey = (project: string): string => `cortex-ui-console-card:${project}`;
export const consoleDraftKey = (project: string, kind: string): string => `cortex-ui-console-draft:${project}:${kind}`;
const emptyDraft = (): CardDraft => ({ values: {} });

export function ConsoleCard({ kind, papers, store, project, open, toggle, started }: {
  kind: JobKind; papers?: readonly Paper[]; store: Store; project: string; open: boolean; toggle(): void; started(job: Job): void;
}) {
  const draftKey = consoleDraftKey(project, kind.kind);
  const [draft, save] = useState(() => {
    try {
      const raw = sessionStorage.getItem(draftKey);
      if (raw !== null) {
        const saved = readCardDraft(raw, kind.fields);
        if (saved) return saved;
        sessionStorage.removeItem(draftKey);
      }
    } catch { /* the form still holds what is typed */ }
    return emptyDraft();
  });
  const { values } = draft;
  const update = (part: Partial<CardDraft>) => {
    const next = { ...draft, ...part };
    save(next);
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(next));
      if (open) sessionStorage.setItem(consoleCardKey(project), kind.kind);
    } catch (e) { readStorageFailure(store, e); }
  };
  const [busy, work] = useState(false), [error, fail] = useState(''), [revision, reset] = useState(0);
  const pending = useRef(false);
  const keys = useMemo(() => papers && new Set(papers.map((paper) => paper.key)), [papers]);
  const { input, reason } = cardInput(kind.fields, values, keys);
  const blocked = reason || (busy ? 'The task is being started.' : '');
  const clear = () => {
    save(emptyDraft()); reset((n) => n + 1); fail('');
    try {
      sessionStorage.removeItem(draftKey);
      const cardKey = consoleCardKey(project);
      if (sessionStorage.getItem(cardKey) === kind.kind) sessionStorage.removeItem(cardKey);
    } catch { /* the form is cleared all the same */ }
  };
  const start = async () => {
    if (blocked || pending.current) return;
    pending.current = true;
    work(true); fail('');
    try {
      const job = await readApi(store).startJob(project, kind.kind, { ...input });
      clear();
      started(job);
    } catch (e) { fail(problem(e)); }
    finally { pending.current = false; work(false); }
  };
  return <details class="work-card" open={open} data-kind={kind.kind}>
    <summary onClick={(e) => {
      e.preventDefault();
      const head = e.currentTarget;
      const handoff = focusHandoff(head.parentElement, () => head);
      toggle();
      requestAnimationFrame(() => handoff());
    }}><b>{kind.title}</b><span title={kind.words}>{kind.words}</span></summary>
    <form aria-label={`Start ${kind.title}`} onSubmit={(e) => { e.preventDefault(); if (blocked) store.notify('ok', blocked); else void start(); }}>
      <fieldset class="work-card-fields" disabled={busy}>
        {kind.fields.map((field) => <CardField key={field.name + '/' + revision} field={field} papers={papers} value={values[field.name]}
          change={(value) => update({ values: { ...values, [field.name]: value } })} />)}
      </fieldset>
      <div class="work-actions">
        <button type="submit" class="btn btn-primary" aria-disabled={blocked ? 'true' : undefined} title={blocked || undefined}>Start</button>
        <button type="button" class="btn btn-ghost" disabled={busy} onClick={clear}>Clear</button>
        {blocked && <small class="muted" data-blocked="">{blocked}</small>}
      </div>
      {error && <ReadProblem>{error}</ReadProblem>}
    </form>
  </details>;
}
